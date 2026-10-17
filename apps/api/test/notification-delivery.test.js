process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const User = require('../src/modules/users/user.model');
const followRepository = require('../src/modules/community/community-follow.repository');
const notificationRepository = require('../src/modules/notifications/notification.repository');
const deliveryRepository = require('../src/modules/notifications/notification-delivery.repository');
const installationRepository = require('../src/modules/push-installations/push-installation.repository');
const communityService = require('../src/modules/community/community.service');
const NotificationDelivery = require('../src/modules/notifications/notification-delivery.model');
const CommunityFollow = require('../src/modules/community/community-follow.model');
const Notification = require('../src/modules/notifications/notification.model');

const FOLLOWER = '507f1f77bcf86cd799439001';
const RECIPIENT = '507f1f77bcf86cd799439003';

test('all three producer inserts pass the remaining timeout to the Mongo driver', async (t) => {
  const session = {};
  const observed = [];
  for (const model of [CommunityFollow, Notification, NotificationDelivery]) {
    t.mock.method(model.collection, 'insertOne', async (row, options) => {
      assert.equal(options.session, session);
      assert.equal(options.timeoutMS, 777);
      observed.push({ name: model.modelName, row });
    });
  }
  const remaining = () => 777;
  const follow = await followRepository.createFollow({
    followerId: FOLLOWER, followedUserId: RECIPIENT,
  }, session, remaining);
  const now = new Date();
  const inbox = await notificationRepository.createEvent({
    recipientId: RECIPIENT, type: 'communityFollow', eventKey: `communityFollow:${follow._id}`,
    content: { title: 'New follower', body: 'Someone started following you.' },
    action: { kind: 'none' }, createdAt: now,
  }, session, remaining);
  await deliveryRepository.createDelivery({
    notificationId: inbox._id, sourceFollowId: follow._id,
    followerId: FOLLOWER,
    recipientId: RECIPIENT, recipientGeneration: 0,
    pushEligibleAtCreation: false, targets: [], status: 'done',
    nextAttemptAt: null, code: 'NO_TARGETS', expiresAt: inbox.expiresAt,
    createdAt: now,
  }, session, remaining);
  assert.deepEqual(observed.map((item) => item.name), [
    'CommunityFollow', 'Notification', 'NotificationDelivery',
  ]);
  assert.ok(observed[0].row.createdAt instanceof Date);
  assert.ok(observed[1].row.expiresAt instanceof Date);
  assert.ok(observed[2].row.updatedAt instanceof Date);
  assert.equal(String(observed[2].row.followerId), FOLLOWER);
});

function harness(t, { push = false, targets = [], failAt = null, recipientActive = true, advanceClock = () => {} } = {}) {
  const committed = { follows: [], inbox: [], outbox: [] };
  let staged = { follows: [], inbox: [], outbox: [] };
  let aborted = 0;
  let writesAttempted = 0;
  const observed = { reads: [], writes: [], commits: [], aborts: [] };
  const session = {
    active: false,
    startTransaction() { this.active = true; staged = { follows: [], inbox: [], outbox: [] }; },
    inTransaction() { return this.active; },
    async commitTransaction(options) {
      observed.commits.push(options.timeoutMS);
      assert.ok(options.timeoutMS > 0 && options.timeoutMS <= 1500);
      if (failAt === 'commit') throw new Error('commit failed');
      if (failAt === 'commit-late-none') {
        advanceClock();
        throw new Error('commit timed out without a confirmed result');
      }
      if (failAt !== 'unknown-none') {
        for (const key of Object.keys(committed)) committed[key].push(...staged[key]);
      }
      if (failAt === 'unknown-inconsistent' && committed.outbox[0]) {
        committed.outbox[0].recipientId = new mongoose.Types.ObjectId();
      }
      this.active = false;
      if (failAt === 'commit-late') {
        advanceClock();
        throw new Error('commit reply arrived after deadline');
      }
      if (['unknown-commit', 'unknown-none', 'unknown-inconsistent'].includes(failAt)) {
        const error = new Error('unknown commit');
        error.hasErrorLabel = (label) => label === 'UnknownTransactionCommitResult';
        throw error;
      }
    },
    async abortTransaction(options) {
      observed.aborts.push(options.timeoutMS);
      if (failAt === 'abort-fail') throw new Error('abort unconfirmed');
      aborted += 1; this.active = false; staged = { follows: [], inbox: [], outbox: [] };
    },
    async endSession() {},
  };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(User, 'findOne', () => ({
    session(received) { assert.equal(received, session); return this; },
    async setOptions(options) {
      assert.ok(options.timeoutMS > 0 && options.timeoutMS <= 1500);
      assert.equal(options.maxTimeMS, options.timeoutMS);
      observed.reads.push(options.timeoutMS);
      if (failAt === 'read-late') advanceClock();
      return recipientActive ? {
        _id: new mongoose.Types.ObjectId(RECIPIENT), status: 'active', sessionGeneration: 2,
        preferences: { notifications: { push } },
      } : null;
    },
  }));
  t.mock.method(followRepository, 'findPair', async (followerId, followedUserId, received) => {
    assert.equal(followerId, FOLLOWER);
    assert.equal(followedUserId, RECIPIENT);
    assert.ok(received === session || received === null);
    return committed.follows.find((row) => String(row.followerId) === followerId && String(row.followedUserId) === followedUserId) || null;
  });
  t.mock.method(followRepository, 'createFollow', async (data, received, remaining) => {
    assert.equal(received, session);
    observed.writes.push(remaining());
    writesAttempted += 1;
    if (failAt === 'transient-once' && writesAttempted === 1) {
      advanceClock();
      const error = new Error('transient transaction');
      error.hasErrorLabel = (label) => label === 'TransientTransactionError';
      throw error;
    }
    if (failAt === 'duplicate-pair' || failAt === 'duplicate-other') {
      if (failAt === 'duplicate-pair') committed.follows.push({
        _id: new mongoose.Types.ObjectId(), followerId: FOLLOWER, followedUserId: RECIPIENT,
      });
      const error = new Error('duplicate');
      error.code = 11000;
      error.keyPattern = failAt === 'duplicate-pair'
        ? { followerId: 1, followedUserId: 1 } : { recipientId: 1, eventKey: 1 };
      throw error;
    }
    if (failAt === 'follow') throw new Error('follow write failed');
    const saved = failAt === 'wrong-recipient'
      ? { ...data, followedUserId: new mongoose.Types.ObjectId() } : data;
    staged.follows.push(saved);
    if (failAt === 'write-late') advanceClock();
    return saved;
  });
  t.mock.method(followRepository, 'deleteFollow', async () => {
    committed.follows.length = 0;
  });
  t.mock.method(installationRepository, 'censusFollowTargets', async ({ session: received }) => {
    assert.equal(received, session);
    return targets;
  });
  t.mock.method(notificationRepository, 'createEvent', async (data, received, remaining) => {
    assert.equal(received, session);
    observed.writes.push(remaining());
    if (failAt === 'inbox') throw new Error('inbox write failed');
    const row = { ...data, _id: new mongoose.Types.ObjectId(), expiresAt: new Date(data.createdAt.getTime() + 90 * 86400000) };
    staged.inbox.push(row);
    return row;
  });
  t.mock.method(deliveryRepository, 'createDelivery', async (data, received, remaining) => {
    assert.equal(received, session);
    observed.writes.push(remaining());
    if (failAt === 'outbox') throw new Error('outbox write failed');
    staged.outbox.push(data);
    if (failAt === 'deadline-before-commit') advanceClock();
    return data;
  });
  t.mock.method(followRepository, 'findById', async (id) =>
    committed.follows.find((row) => String(row._id) === String(id)) || null);
  t.mock.method(notificationRepository, 'findByEventKey', async (recipientId, eventKey) =>
    committed.inbox.find((row) => String(row.recipientId) === String(recipientId) && row.eventKey === eventKey) || null);
  t.mock.method(deliveryRepository, 'findByNotificationId', async (notificationId) =>
    committed.outbox.find((row) => String(row.notificationId) === String(notificationId)) || null);
  return { committed, session, observed, get aborted() { return aborted; } };
}

test('first follow commits one recipient-owned inbox and outbox; duplicate, unfollow and refollow preserve event identity', async (t) => {
  const h = harness(t);
  await communityService.followUser(FOLLOWER, RECIPIENT);
  await communityService.followUser(FOLLOWER, RECIPIENT);
  assert.deepEqual(Object.fromEntries(Object.entries(h.committed).map(([key, value]) => [key, value.length])), {
    follows: 1, inbox: 1, outbox: 1,
  });
  const first = h.committed.inbox[0];
  assert.equal(first.eventKey, `communityFollow:${h.committed.follows[0]._id}`);
  assert.equal(first.type, 'communityFollow');
  assert.deepEqual(first.content, { title: 'New follower', body: 'Someone started following you.' });
  assert.deepEqual(first.action, { kind: 'none' });
  assert.equal(String(first.recipientId), RECIPIENT);
  assert.equal(String(h.committed.outbox[0].recipientId), RECIPIENT);
  assert.equal(String(h.committed.outbox[0].followerId), FOLLOWER);
  assert.equal(h.committed.outbox[0].status, 'done');
  assert.equal(h.committed.outbox[0].code, 'NO_TARGETS');
  await communityService.unfollowUser(FOLLOWER, RECIPIENT);
  assert.equal(h.committed.inbox.length, 1);
  await communityService.followUser(FOLLOWER, RECIPIENT);
  assert.equal(h.committed.inbox.length, 2);
  assert.notEqual(h.committed.inbox[0].eventKey, h.committed.inbox[1].eventKey);
});

test('each failed write aborts all three staged writes', async (t) => {
  for (const failAt of ['follow', 'inbox', 'outbox']) {
    await t.test(failAt, async (caseContext) => {
      const h = harness(caseContext, { failAt });
      await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT));
      assert.deepEqual(h.committed, { follows: [], inbox: [], outbox: [] });
      assert.equal(h.aborted, 1);
    });
  }
});

test('a commit error is uncertain even when the offline harness has no committed writes', async (t) => {
  const h = harness(t, { failAt: 'commit' });
  await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT), {
    code: 'COMMUNITY_FOLLOW_COMMIT_UNCONFIRMED',
  });
  assert.deepEqual(h.committed, { follows: [], inbox: [], outbox: [] });
});

test('inactive recipient is rejected before any write; push=false still creates inbox and terminal work', async (t) => {
  const h = harness(t, { recipientActive: false });
  await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT), { code: 'COMMUNITY_FOLLOW_TARGET_NOT_FOUND' });
  assert.deepEqual(h.committed, { follows: [], inbox: [], outbox: [] });
});

test('501 eligible targets create terminal overflow without retaining tokens', async (t) => {
  const targets = Array.from({ length: 501 }, (_, i) => ({
    installationId: `installation-${i}`, token: `ExpoPushToken[${i}]`,
    sessionId: new mongoose.Types.ObjectId(), bindingGeneration: 1, platform: 'android',
  }));
  const h = harness(t, { push: true, targets });
  await communityService.followUser(FOLLOWER, RECIPIENT);
  assert.equal(h.committed.outbox[0].status, 'dead');
  assert.equal(h.committed.outbox[0].code, 'FANOUT_LIMIT_EXCEEDED');
  assert.deepEqual(h.committed.outbox[0].targets, []);
  assert.equal(h.committed.inbox.length, 1);
});

test('transient transaction errors retry with one source ID; exact pair duplicate alone is success', async (t) => {
  await t.test('transient', async (caseContext) => {
    const h = harness(caseContext, { failAt: 'transient-once' });
    await communityService.followUser(FOLLOWER, RECIPIENT);
    assert.equal(h.aborted, 1);
    assert.equal(h.committed.follows.length, 1);
    assert.equal(h.committed.inbox.length, 1);
    assert.equal(h.committed.outbox.length, 1);
  });
  await t.test('exact pair', async (caseContext) => {
    const h = harness(caseContext, { failAt: 'duplicate-pair' });
    assert.deepEqual(await communityService.followUser(FOLLOWER, RECIPIENT), { following: true });
    assert.equal(h.committed.follows.length, 1);
    assert.equal(h.committed.inbox.length, 0);
  });
  await t.test('other index', async (caseContext) => {
    const h = harness(caseContext, { failAt: 'duplicate-other' });
    await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT), { code: 11000 });
    assert.equal(h.committed.follows.length, 0);
  });
});

test('unknown commit returns success only after all three records reconcile to the source', async (t) => {
  const h = harness(t, { failAt: 'unknown-commit' });
  assert.deepEqual(await communityService.followUser(FOLLOWER, RECIPIENT), { following: true });
  assert.equal(h.committed.follows.length, 1);
  assert.equal(h.committed.inbox.length, 1);
  assert.equal(h.committed.outbox.length, 1);
});

test('unknown commit without all three consistent records is an operational failure', async (t) => {
  for (const failAt of ['unknown-none', 'unknown-inconsistent']) {
    await t.test(failAt, async (caseContext) => {
      harness(caseContext, { failAt });
      await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT), {
        code: 'COMMUNITY_FOLLOW_COMMIT_UNCONFIRMED',
      });
    });
  }
});

test('persisted follow recipient cannot be substituted into the inbox or outbox', async (t) => {
  const h = harness(t, { failAt: 'wrong-recipient' });
  await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT), {
    code: 'COMMUNITY_FOLLOW_LINEAGE_INVALID',
  });
  assert.deepEqual(h.committed, { follows: [], inbox: [], outbox: [] });
  assert.equal(h.aborted, 1);
});

test('a transient retry consumes the original five-second producer deadline', async (t) => {
  let clock = 1000;
  t.mock.method(Date, 'now', () => clock);
  const h = harness(t, { failAt: 'transient-once', advanceClock: () => { clock += 5001; } });
  await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT), {
    code: 'COMMUNITY_FOLLOW_PRODUCER_TIMEOUT',
  });
  assert.equal(h.aborted, 1);
  assert.deepEqual(h.committed, { follows: [], inbox: [], outbox: [] });
});

test('a retry receives only the time remaining from the first attempt', async (t) => {
  let clock = 1000;
  t.mock.method(Date, 'now', () => clock);
  const h = harness(t, { failAt: 'transient-once', advanceClock: () => { clock = 5000; } });
  assert.deepEqual(await communityService.followUser(FOLLOWER, RECIPIENT), { following: true });
  assert.deepEqual(h.observed.reads, [1500, 1000]);
  assert.equal(h.observed.commits[0], 1000);
});

test('one deadline aborts late reads, writes, and pre-commit work without partial state', async (t) => {
  for (const failAt of ['read-late', 'write-late', 'deadline-before-commit']) {
    await t.test(failAt, async (caseContext) => {
      let clock = 1000;
      caseContext.mock.method(Date, 'now', () => clock);
      const h = harness(caseContext, { failAt, advanceClock: () => { clock = 6001; } });
      await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT), {
        code: 'COMMUNITY_FOLLOW_PRODUCER_TIMEOUT',
      });
      assert.equal(h.aborted, 1);
      assert.equal(h.observed.commits.length, 0);
      assert.deepEqual(h.committed, { follows: [], inbox: [], outbox: [] });
    });
  }
});

test('late commit reply is reconciled; an unconfirmed abort is never reported as rollback', async (t) => {
  await t.test('late commit', async (caseContext) => {
    let clock = 1000;
    caseContext.mock.method(Date, 'now', () => clock);
    const h = harness(caseContext, { failAt: 'commit-late', advanceClock: () => { clock = 6001; } });
    assert.deepEqual(await communityService.followUser(FOLLOWER, RECIPIENT), { following: true });
    assert.equal(h.committed.inbox.length, 1);
    assert.equal(h.committed.outbox.length, 1);
  });
  await t.test('late commit with no confirmed records', async (caseContext) => {
    let clock = 1000;
    caseContext.mock.method(Date, 'now', () => clock);
    const h = harness(caseContext, { failAt: 'commit-late-none', advanceClock: () => { clock = 6001; } });
    await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT), {
      code: 'COMMUNITY_FOLLOW_COMMIT_UNCONFIRMED',
    });
    assert.deepEqual(h.committed, { follows: [], inbox: [], outbox: [] });
  });
  await t.test('abort failed', async (caseContext) => {
    const h = harness(caseContext, { failAt: 'abort-fail', recipientActive: false });
    await assert.rejects(() => communityService.followUser(FOLLOWER, RECIPIENT), {
      code: 'COMMUNITY_FOLLOW_ABORT_UNCONFIRMED',
    });
    assert.equal(h.aborted, 0);
  });
});

test('overlapping follows let the transient loser observe the committed winner without a second event', async (t) => {
  const committed = { follows: [], inbox: [], outbox: [] };
  let nextSessionId = 0;
  let firstInsertReached;
  let releaseFirst;
  let firstCommitted;
  const firstInsert = new Promise((resolve) => { firstInsertReached = resolve; });
  const firstMayContinue = new Promise((resolve) => { releaseFirst = resolve; });
  const firstCommit = new Promise((resolve) => { firstCommitted = resolve; });
  t.mock.method(mongoose, 'startSession', async () => {
    const id = ++nextSessionId;
    return {
      id, active: false, staged: { follows: [], inbox: [], outbox: [] }, attempts: 0,
      startTransaction() { this.active = true; this.attempts += 1; this.staged = { follows: [], inbox: [], outbox: [] }; },
      inTransaction() { return this.active; },
      async commitTransaction() {
        for (const key of Object.keys(committed)) committed[key].push(...this.staged[key]);
        this.active = false;
        if (id === 1) firstCommitted();
      },
      async abortTransaction() { this.active = false; },
      async endSession() {},
    };
  });
  t.mock.method(User, 'findOne', () => ({
    session() { return this; },
    async setOptions() { return {
      _id: new mongoose.Types.ObjectId(RECIPIENT), status: 'active',
      preferences: { notifications: { push: false } },
    }; },
  }));
  t.mock.method(followRepository, 'findPair', async (_actor, _target, session) => {
    if (session?.id === 2 && session.attempts === 2) await firstCommit;
    return committed.follows[0] || null;
  });
  t.mock.method(followRepository, 'createFollow', async (data, session) => {
    if (session.id === 1) {
      session.staged.follows.push(data);
      firstInsertReached();
      await firstMayContinue;
      return data;
    }
    releaseFirst();
    const error = new Error('write conflict');
    error.hasErrorLabel = (label) => label === 'TransientTransactionError';
    throw error;
  });
  t.mock.method(notificationRepository, 'createEvent', async (data, session) => {
    const row = { ...data, _id: new mongoose.Types.ObjectId(), expiresAt: new Date(data.createdAt.getTime() + 90 * 86400000) };
    session.staged.inbox.push(row);
    return row;
  });
  t.mock.method(deliveryRepository, 'createDelivery', async (data, session) => {
    session.staged.outbox.push(data);
    return data;
  });
  const first = communityService.followUser(FOLLOWER, RECIPIENT);
  await firstInsert;
  const second = communityService.followUser(FOLLOWER, RECIPIENT);
  assert.deepEqual(await Promise.all([first, second]), [{ following: true }, { following: true }]);
  assert.deepEqual(Object.fromEntries(Object.entries(committed).map(([key, rows]) => [key, rows.length])), {
    follows: 1, inbox: 1, outbox: 1,
  });
});

test('delivery model is private, strict, migration-indexed, and bounds target snapshots', async () => {
  assert.equal(NotificationDelivery.schema.options.strict, 'throw');
  assert.equal(NotificationDelivery.schema.options.autoIndex, false);
  assert.deepEqual(NotificationDelivery.schema.indexes(), []);
  assert.throws(() => new NotificationDelivery({ publicUrl: 'https://example.test' }), { name: 'StrictModeError' });
  assert.equal(NotificationDelivery.schema.path('recipientId').options.immutable, true);
  assert.equal(NotificationDelivery.schema.path('sourceFollowId').options.immutable, true);
  assert.equal(NotificationDelivery.schema.path('followerId').options.immutable, true);
  assert.equal(NotificationDelivery.schema.path('followerId').options.select, false);
  const createdAt = new Date('2026-10-12T00:00:00Z');
  const base = {
    notificationId: new mongoose.Types.ObjectId(), sourceFollowId: new mongoose.Types.ObjectId(),
    followerId: new mongoose.Types.ObjectId(),
    recipientId: new mongoose.Types.ObjectId(), recipientGeneration: 0,
    pushEligibleAtCreation: true, createdAt,
    expiresAt: new Date(createdAt.getTime() + 90 * 86400000),
    status: 'pending', nextAttemptAt: createdAt,
  };
  const target = {
    installationId: '11111111-1111-4111-8111-111111111111', token: 'ExpoPushToken[one]',
    sessionId: new mongoose.Types.ObjectId(), bindingGeneration: 1, platform: 'android',
  };
  await new NotificationDelivery({ ...base, targets: [target] }).validate();
  await assert.rejects(() => new NotificationDelivery({
    ...base, followerId: undefined, targets: [target],
  }).validate());
  await assert.rejects(() => new NotificationDelivery({ ...base, targets: [] }).validate());
  await assert.rejects(() => new NotificationDelivery({ ...base, targets: Array(501).fill(target) }).validate());
  await assert.rejects(() => new NotificationDelivery({
    ...base, targets: [target], expiresAt: new Date(base.expiresAt.getTime() + 1),
  }).validate());
});
