process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPump, responseSignals, markFollowCommitted } = require('../src/modules/notifications/notification-delivery.pump');
const { processClaimedJob } = require('../src/modules/notifications/notification-delivery.service');
const repositoryModule = require('../src/modules/notifications/notification-delivery.repository');
const Delivery = require('../src/modules/notifications/notification-delivery.model');

const recipient = '507f1f77bcf86cd799439003';
const follower = '507f1f77bcf86cd799439001';
const followId = '507f1f77bcf86cd799439004';
const notificationId = '507f1f77bcf86cd799439005';
const token = 'ExpoPushToken[abc123]';
const start = Date.parse('2026-10-12T00:00:00Z');

function job(targets = [target()]) {
  return { _id: '507f1f77bcf86cd799439006', leaseToken: 'lease-1',
    recipientId: recipient, followerId: follower, sourceFollowId: followId, notificationId,
    recipientGeneration: 0, pushEligibleAtCreation: true,
    createdAt: new Date(start), targets, status: 'leased' };
}

function target(overrides = {}) {
  const item = { installationId: '8edfb52b-43ed-4ed6-9660-e7e0182ff987',
    token, sessionId: '507f1f77bcf86cd799439007', bindingGeneration: 1,
    platform: 'android', status: 'pendingSend', sendAttempts: 0,
    cleanupPending: false, cleanupAttempts: 0, ...overrides };
  if (item.status === 'waitingReceipt') {
    item.acceptedAt ??= new Date(start + 1000);
    item.nextReceiptAt ??= new Date(start + 901000);
  }
  return item;
}

function harness({ now = start + 1000, push = true, follow = true, binding = true,
  providerResult = [{ token, status: 'accepted', receiptId: 'ticket-a' }],
  providerError = null, saveDuring = true, releaseSucceeds = true } = {}) {
  const writes = [];
  const sends = [];
  const cleanup = [];
  const deps = {
    clock: () => now, deadline: now + 20000, random: () => 1,
    users: { findOne: () => ({ lean: () => ({ setOptions: async () => ({
      _id: recipient, status: 'active', preferences: { notifications: { push } },
      sessionGeneration: 0,
    }) }) }) },
    follows: { findById: async () => follow ? {
      _id: followId, followerId: follower, followedUserId: recipient,
    } : null },
    inboxes: { findDeliveryInbox: async () => ({ _id: notificationId, createdAt: new Date(start),
      content: { title: 'New follower', body: 'Someone started following you.' } }) },
    installations: {
      findExactSnapshotBindings: async (_, targets) => binding
        ? targets.map((item) => item.installationId) : [],
      unregisterExactSnapshot: async (item) => { cleanup.push(item.token); },
    },
    provider: { sendDeliveryBatch: async (_, targets, options) => {
      sends.push({ targets, options });
      if (providerError) throw providerError;
      return typeof providerResult === 'function' ? providerResult(targets) : providerResult;
    } },
    repository: {
      cleanupExactLeased: async (record, item, exact, now, timeoutMS) => {
        await exact.unregisterExactSnapshot(item, record.recipientId, now, timeoutMS);
        return true;
      },
      reserveBatch: async (record, ids) => ({ ...record, targets: record.targets.map((item) => ({
        ...item, status: ids.includes(item.installationId) ? 'sending' : item.status,
        sendAttempts: item.sendAttempts + (ids.includes(item.installationId) ? 1 : 0),
      })) }),
      saveDuringLease: async (_, targets) => { writes.push({ phase: 'tickets', targets: structuredClone(targets) }); return saveDuring; },
      saveLeased: async (_, targets, state) => {
        writes.push({ phase: 'release', targets: structuredClone(targets), state });
        return releaseSucceeds;
      },
    },
  };
  return { deps, writes, sends, cleanup };
}

test('atomic claim uses server time, a random lease and one fenced update', async (t) => {
  let filter; let update; let options;
  t.mock.method(Delivery.collection, 'findOneAndUpdate', async (f, u, o) => {
    filter = f; update = u; options = o; return job();
  });
  await repositoryModule.claimDue({ timeoutMS: 900 });
  assert.equal(options.timeoutMS, 900);
  assert.equal(options.returnDocument, 'after');
  assert.match(JSON.stringify(filter), /\$\$NOW/);
  assert.match(JSON.stringify(update), /leaseToken/);
  assert.match(JSON.stringify(update), /"amount":60/);
  assert.equal(typeof update[0].$set.leaseToken, 'string');
  const [pending, expiredLease] = filter.$and[1].$or;
  assert.equal(pending.status, 'pending');
  assert.equal(pending.$or.length, 3);
  assert.equal(pending.$or[2]['targets.status'], 'waitingReceipt');
  assert.equal(expiredLease.status, 'leased');
  assert.match(JSON.stringify(expiredLease.$expr), /leaseUntil/);
  assert.equal(expiredLease.$or, undefined);
});

test('active lease and terminal rows cannot be reclaimed', async (t) => {
  const now = start + 1000;
  for (const record of [
    { ...job(), status: 'leased', leaseUntil: new Date(now + 1000) },
    { ...job(), status: 'done', leaseUntil: new Date(now - 1000) },
    { ...job(), status: 'dead', leaseUntil: new Date(now - 1000) },
  ]) {
    const mock = t.mock.method(Delivery.collection, 'findOneAndUpdate', async (filter) => {
      const branch = filter.$and[1].$or[1];
      assert.equal(branch.status, 'leased');
      assert.deepEqual(branch.$expr, { $lte: ['$leaseUntil', '$$NOW'] });
      return record.status === 'leased' && record.leaseUntil <= new Date(now) ? record : null;
    });
    assert.equal(await repositoryModule.claimDue(), null);
    mock.mock.restore();
  }
});

test('two concurrent claimants receive at most one job in an atomic offline harness', async (t) => {
  let available = true;
  t.mock.method(Delivery.collection, 'findOneAndUpdate', async (_filter, update) => {
    if (!available) return null;
    available = false;
    return { ...job(), leaseToken: update[0].$set.leaseToken };
  });
  const [first, second] = await Promise.all([
    repositoryModule.claimDue(), repositoryModule.claimDue(),
  ]);
  assert.equal([first, second].filter(Boolean).length, 1);
});

test('lease writes reject stale holders through token, state and expiry fence', async (t) => {
  let filter;
  t.mock.method(Delivery.collection, 'updateOne', async (f) => {
    filter = f; return { matchedCount: 0 };
  });
  assert.equal(await repositoryModule.saveLeased(job(), [target()], { status: 'done' }), false);
  assert.equal(filter.status, 'leased');
  assert.equal(filter.leaseToken, 'lease-1');
  assert.match(JSON.stringify(filter.$expr), /\$\$NOW/);
});

test('accepted ticket is persisted before release and is never resent', async () => {
  const h = harness();
  const result = await processClaimedJob(job(), h.deps);
  assert.equal(result.providerCalls, 1);
  assert.deepEqual(h.writes.map((write) => write.phase), ['tickets', 'release']);
  assert.equal(h.writes[0].targets[0].ticketId, 'ticket-a');
  assert.equal(h.writes[0].targets[0].status, 'waitingReceipt');
  assert.equal(h.writes[1].state.status, 'pending');
});

test('crash after tickets persist reclaims waiting-only state without resending', async () => {
  const first = harness({ releaseSucceeds: false });
  await assert.rejects(processClaimedJob(job(), first.deps), { code: 'DELIVERY_LEASE_LOST' });
  assert.equal(first.writes[0].phase, 'tickets');
  const durableTargets = first.writes[0].targets;
  const recovered = harness();
  const recoveredJob = { ...job(durableTargets), leaseToken: 'replacement-lease' };
  await processClaimedJob(recoveredJob, recovered.deps);
  assert.equal(recovered.sends.length, 0);
  assert.equal(recovered.writes.at(-1).state.status, 'pending');
  assert.equal(recovered.writes.at(-1).targets[0].ticketId, 'ticket-a');
  assert.equal(recovered.writes.at(-1).targets[0].status, 'waitingReceipt');
  assert.equal(recovered.writes.at(-1).targets[0].sendAttempts, 1);
  assert.ok(recovered.writes.at(-1).targets[0].nextReceiptAt);
  // Repeating recovery over the persisted target snapshot changes no ticket
  // mapping or ordinal and still makes no provider call.
  const again = harness();
  await processClaimedJob({ ...recoveredJob, targets: recovered.writes.at(-1).targets }, again.deps);
  assert.equal(again.sends.length, 0);
  assert.deepEqual(again.writes.at(-1).targets, recovered.writes.at(-1).targets);
});

test('expired waiting-only lease is claimable under a new token and settles without Expo', async (t) => {
  const persisted = { ...job([target({ status: 'waitingReceipt', sendAttempts: 1,
    ticketId: 'durable-ticket', acceptedAt: new Date(start),
    nextReceiptAt: new Date(start + 900000) })]),
  leaseUntil: new Date(start) };
  t.mock.method(Delivery.collection, 'findOneAndUpdate', async (filter, update) => {
    const expired = filter.$and[1].$or[1];
    assert.equal(expired.status, 'leased');
    assert.equal(expired.$or, undefined);
    assert.ok(persisted.leaseUntil < new Date(start + 1000));
    return { ...persisted, leaseToken: update[0].$set.leaseToken };
  });
  const claimed = await repositoryModule.claimDue();
  assert.notEqual(claimed.leaseToken, persisted.leaseToken);
  const h = harness();
  await processClaimedJob(claimed, h.deps);
  assert.equal(h.sends.length, 0);
  assert.equal(h.writes.at(-1).targets[0].ticketId, 'durable-ticket');
  assert.equal(h.writes.at(-1).targets[0].nextReceiptAt.getTime(), start + 900000);
  assert.equal(h.writes.at(-1).state.status, 'pending');
});

test('old lease owner cannot alter or release a job after takeover', async (t) => {
  const current = { ...job([target({ status: 'waitingReceipt', ticketId: 'ticket-a' })]),
    leaseToken: 'replacement-lease' };
  t.mock.method(Delivery.collection, 'updateOne', async (filter) => ({
    matchedCount: filter.leaseToken === current.leaseToken && filter.status === 'leased' ? 1 : 0,
  }));
  assert.equal(await repositoryModule.saveDuringLease(job(), [target()]), false);
  assert.equal(await repositoryModule.saveLeased(job(), [target()], { status: 'done' }), false);
  assert.equal(await repositoryModule.saveLeased(current, current.targets,
    { status: 'pending', nextDelayMS: 900000 }), true);
  assert.equal(current.targets[0].ticketId, 'ticket-a');
});

test('mixed pending and accepted targets never resend the accepted ticket', async () => {
  const accepted = target({ installationId: 'old', token: 'ExpoPushToken[old]',
    status: 'waitingReceipt', ticketId: 'prior-ticket', sendAttempts: 1,
    nextReceiptAt: new Date(start + 900000) });
  const h = harness();
  await processClaimedJob(job([accepted, target()]), h.deps);
  assert.deepEqual(h.sends[0].targets, [{ token, platform: 'android' }]);
  assert.equal(h.writes[0].targets[0].ticketId, 'prior-ticket');
  assert.equal(h.writes[0].targets[0].sendAttempts, 1);
});

test('unfollow, push opt-out and session rotation suppress without Expo', async () => {
  for (const values of [{ follow: false }, { push: false }, { binding: false }]) {
    const h = harness(values);
    await processClaimedJob(job(), h.deps);
    assert.equal(h.sends.length, 0);
    assert.equal(h.writes.at(-1).targets[0].status, 'suppressed');
  }
});

test('source follow lineage mismatch or missing legacy follower suppresses with zero provider calls', async () => {
  const cases = [
    { name: 'same source ID, changed follower', follow: {
      _id: followId, followerId: '507f1f77bcf86cd799439009', followedUserId: recipient,
    } },
    { name: 'different source ID', follow: {
      _id: '507f1f77bcf86cd799439009', followerId: follower, followedUserId: recipient,
    } },
    { name: 'changed recipient', follow: {
      _id: followId, followerId: follower, followedUserId: '507f1f77bcf86cd799439009',
    } },
    { name: 'missing follow follower', follow: { _id: followId, followedUserId: recipient } },
    { name: 'legacy delivery without follower', follow: {
      _id: followId, followerId: follower, followedUserId: recipient,
    }, legacy: true },
  ];
  for (const item of cases) {
    const h = harness();
    h.deps.follows.findById = async () => item.follow;
    const record = job();
    if (item.legacy) delete record.followerId;
    await processClaimedJob(record, h.deps);
    assert.equal(h.sends.length, 0, item.name);
    assert.equal(h.writes.at(-1).targets[0].status, 'suppressed', item.name);
  }
});

test('expired lease recovery consumes attempt but does not immediately resend', async () => {
  const h = harness();
  await processClaimedJob(job([target({ status: 'sending', sendAttempts: 2 })]), h.deps);
  assert.equal(h.sends.length, 0);
  assert.equal(h.writes.at(-1).targets[0].status, 'pendingSend');
  assert.ok(h.writes.at(-1).state.nextDelayMS >= 30000);
});

test('exhausted or expired uncertain sends become unknown; never attempted expires unsent', async () => {
  for (const [item, now, expected] of [
    [target({ status: 'sending', sendAttempts: 5 }), start + 1000, 'unknown'],
    [target({ status: 'pendingSend', sendAttempts: 1 }), start + 86400001, 'unknown'],
    [target(), start + 86400001, 'expiredUnsent'],
  ]) {
    const h = harness({ now });
    await processClaimedJob(job([item]), h.deps);
    assert.equal(h.sends.length, 0);
    assert.equal(h.writes.at(-1).targets[0].status, expected);
  }
});

test('retryable network failure counts an attempt; malformed outcome is unknown', async () => {
  for (const [error, expected] of [
    [Object.assign(new Error('offline'), { code: 'EXPO_PUSH_REQUEST_FAILED', retryable: true }), 'pendingSend'],
    [Object.assign(new Error('malformed'), { code: 'EXPO_PUSH_MALFORMED_RESPONSE' }), 'unknown'],
  ]) {
    const h = harness({ providerError: error });
    await processClaimedJob(job(), h.deps);
    assert.equal(h.writes.at(-1).targets[0].status, expected);
    assert.equal(h.writes.at(-1).targets[0].sendAttempts, 1);
  }
});

test('failed result persistence leaves a reserved uncertain send for lease recovery', async () => {
  const h = harness({ saveDuring: false });
  await assert.rejects(processClaimedJob(job(), h.deps), { code: 'DELIVERY_LEASE_LOST' });
  assert.equal(h.sends.length, 1);
  assert.deepEqual(h.writes.map((write) => write.phase), ['tickets']);
});

test('duplicate tickets across batches quarantine both tokens', async () => {
  const old = target({ installationId: 'old', token: 'ExpoPushToken[old]',
    status: 'waitingReceipt', ticketId: 'ticket-a' });
  const h = harness();
  await processClaimedJob(job([old, target()]), h.deps);
  assert.equal(h.writes[0].targets[0].status, 'unknown');
  assert.equal(h.writes[0].targets[1].status, 'unknown');
  assert.equal(h.writes[0].targets[0].code, 'DUPLICATE_TICKET_ID');
  assert.equal(h.writes.at(-1).state.status, 'dead');
});

test('one ambiguous ticket does not terminalize an unrelated accepted ticket', async () => {
  const other = target({ installationId: 'other', token: 'ExpoPushToken[other]',
    status: 'waitingReceipt', ticketId: 'unique-ticket' });
  const old = target({ installationId: 'old', token: 'ExpoPushToken[old]',
    status: 'waitingReceipt', ticketId: 'ticket-a' });
  const h = harness();
  await processClaimedJob(job([other, old, target()]), h.deps);
  assert.equal(h.writes.at(-1).state.status, 'pending');
  assert.equal(h.writes.at(-1).targets[0].status, 'waitingReceipt');
  assert.equal(h.writes.at(-1).targets[1].status, 'unknown');
});

test('500 snapshot targets use one 100-message batch; 501 fail closed', async () => {
  const targets = Array.from({ length: 500 }, (_, index) => target({
    installationId: `install-${index}`, token: `ExpoPushToken[token${index}]`,
  }));
  const h = harness({ providerResult: (items) => items.map((item, index) => ({
    token: item.token, status: 'accepted', receiptId: `ticket-${index}`,
  })) });
  await processClaimedJob(job(targets), h.deps);
  assert.equal(h.sends.length, 1);
  assert.equal(h.sends[0].targets.length, 100);
  assert.equal(h.writes[0].targets.filter((item) => item.status === 'waitingReceipt').length, 100);
  const overflow = harness();
  await processClaimedJob(job([...targets, target({
    installationId: 'install-500', token: 'ExpoPushToken[token500]',
  })]), overflow.deps);
  assert.equal(overflow.sends.length, 0);
  assert.equal(overflow.writes[0].state.code, 'FANOUT_INTEGRITY_INVALID');
});

test('deadline before provider I/O releases reserved ordinal without sending', async () => {
  let now = start + 1000;
  const h = harness();
  h.deps.clock = () => now;
  h.deps.repository.reserveBatch = async (record) => {
    now += 18000;
    return { ...record, targets: record.targets.map((item) => ({
      ...item, status: 'sending', sendAttempts: 1,
    })) };
  };
  await processClaimedJob(job(), h.deps);
  assert.equal(h.sends.length, 0);
  assert.equal(h.writes.at(-1).targets[0].code, 'RESERVED_NO_SEND');
  assert.equal(h.writes.at(-1).targets[0].sendAttempts, 0);
});

test('24-hour send cutoff reached during eligibility settles unsent work without reservation', async () => {
  let now = start + 86400000 - 5;
  const h = harness({ now });
  h.deps.clock = () => now;
  h.deps.installations.findExactSnapshotBindings = async (_, targets) => {
    now = start + 86400000;
    return targets.map((item) => item.installationId);
  };
  h.deps.repository.reserveBatch = async () => { throw new Error('reservation must not run'); };
  await processClaimedJob(job(), h.deps);
  assert.equal(h.sends.length, 0);
  assert.equal(h.writes.at(-1).targets[0].status, 'expiredUnsent');
  assert.equal(h.writes.at(-1).targets[0].sendAttempts, 0);
  assert.equal(h.writes.at(-1).state.status, 'done');
});

test('an older inbox timestamp cannot be extended by delivery metadata', async () => {
  const h = harness({ now: start + 86400000 - 500 });
  h.deps.inboxes.findDeliveryInbox = async () => ({ _id: notificationId,
    createdAt: new Date(start - 1000),
    content: { title: 'New follower', body: 'Someone started following you.' } });
  await processClaimedJob(job(), h.deps);
  assert.equal(h.sends.length, 0);
  assert.equal(h.writes.at(-1).targets[0].status, 'expiredUnsent');
});

test('24-hour send cutoff reached after reservation restores no-send ordinal under lease', async () => {
  let now = start + 86400000 - 5;
  const h = harness({ now });
  h.deps.clock = () => now;
  h.deps.repository.reserveBatch = async (record) => {
    now = start + 86400000;
    return { ...record, targets: record.targets.map((item) => ({
      ...item, status: 'sending', sendAttempts: item.sendAttempts + 1,
      lastAttemptAt: new Date(now),
    })) };
  };
  await processClaimedJob(job(), h.deps);
  assert.equal(h.sends.length, 0);
  assert.equal(h.writes.at(-1).targets[0].status, 'expiredUnsent');
  assert.equal(h.writes.at(-1).targets[0].sendAttempts, 0);
  assert.equal(h.writes.at(-1).targets[0].lastAttemptAt, null);
  assert.equal(h.writes.at(-1).state.status, 'done');
});

test('repeated send deadline is tied to original inbox creation and prior uncertainty stays unknown', async () => {
  let now = start + 86400000 - 5;
  const h = harness({ now });
  h.deps.clock = () => now;
  h.deps.repository.reserveBatch = async (record) => {
    now = start + 86400000;
    return { ...record, targets: record.targets.map((item) => ({
      ...item, status: 'sending', sendAttempts: item.sendAttempts + 1,
    })) };
  };
  await processClaimedJob(job([target({ sendAttempts: 1,
    lastAttemptAt: new Date(start + 500) })]), h.deps);
  assert.equal(h.sends.length, 0);
  assert.equal(h.writes.at(-1).targets[0].status, 'unknown');
  assert.equal(h.writes.at(-1).targets[0].sendAttempts, 1);
  assert.equal(h.writes.at(-1).state.status, 'dead');
});

test('send may start one millisecond before the original 24-hour boundary', async () => {
  const h = harness({ now: start + 86400000 - 1 });
  await processClaimedJob(job(), h.deps);
  assert.equal(h.sends.length, 1);
  assert.equal(h.writes.at(-1).targets[0].status, 'waitingReceipt');
});

test('failed no-send settlement leaves a reserved ordinal for safe recovery', async () => {
  let now = start + 86400000 - 5;
  const h = harness({ now, releaseSucceeds: false });
  h.deps.clock = () => now;
  h.deps.repository.reserveBatch = async (record) => {
    now = start + 86400000;
    return { ...record, targets: record.targets.map((item) => ({
      ...item, status: 'sending', sendAttempts: 1,
    })) };
  };
  await assert.rejects(processClaimedJob(job(), h.deps), { code: 'DELIVERY_LEASE_LOST' });
  assert.equal(h.sends.length, 0);
  const recovery = harness({ now });
  await processClaimedJob(job([target({ status: 'sending', sendAttempts: 1 })]), recovery.deps);
  assert.equal(recovery.sends.length, 0);
  assert.equal(recovery.writes.at(-1).targets[0].status, 'unknown');
  assert.equal(recovery.writes.at(-1).state.status, 'dead');
});

test('run stops at the shared 20-second deadline after one job', async () => {
  let now = start;
  let claims = 0;
  const pump = createPump({ enabled: true, clock: () => now,
    jobs: { claimDue: async () => { claims += 1; return job(); } },
    processor: async () => { now += 18000; return { providerCalls: 1 }; } });
  const result = await pump.runOnce();
  assert.equal(result.jobs, 1);
  assert.equal(claims, 1);
});

test('pump backlog logs contain counts and ages without private tokens', async () => {
  let logged;
  const pump = createPump({ enabled: true, clock: () => start + 60000,
    jobs: { claimDue: async () => null, backlogSummary: async () => [{
      _id: { status: 'pending', code: 'ExpoPushToken[secret]' }, count: 2,
      duplicateTicketTargets: 1, beyondSendWindow: 0,
      oldestDue: new Date(start), oldestLease: null, oldestReceiptDue: null,
    }] }, logger: { info: (_, data) => { logged = data; }, error: () => {}, warn: () => {} } });
  await pump.runOnce();
  assert.equal(logged.groups[0].count, 2);
  assert.equal(logged.groups[0].oldestDueAgeMS, 60000);
  assert.equal(logged.groups[0].code, null);
  assert.doesNotMatch(JSON.stringify(logged), /ExpoPushToken/);
});

test('shutdown waits for current call and blocks new claims', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let claims = 0;
  const pump = createPump({ enabled: true,
    jobs: { claimDue: async () => { claims += 1; return job(); } },
    processor: async () => { await gate; return { providerCalls: 1 }; } });
  const run = pump.runOnce();
  await new Promise((resolve) => setImmediate(resolve));
  const drain = pump.stopAndDrain(1000);
  assert.equal(pump.signal('traffic'), false);
  release();
  assert.equal(await drain, true);
  assert.equal((await run).jobs, 1);
  assert.equal(claims, 1);
});

test('DeviceNotRegistered cleanup follows durable ticket result and exact snapshot', async () => {
  const h = harness({ providerResult: [{ token, status: 'deviceNotRegistered' }] });
  await processClaimedJob(job(), h.deps);
  assert.equal(h.writes[0].targets[0].cleanupPending, true);
  assert.deepEqual(h.cleanup, [token]);
  assert.equal(h.writes.at(-1).targets[0].cleanupPending, false);
});

test('cleanup-only reclaim retries the exact token and eventually records exhaustion', async () => {
  const only = target({ status: 'providerRejected', code: 'DEVICE_NOT_REGISTERED',
    cleanupPending: true, cleanupAttempts: 4 });
  const h = harness();
  h.deps.installations.unregisterExactSnapshot = async () => { throw new Error('database unavailable'); };
  const result = await processClaimedJob(job([only]), h.deps);
  assert.equal(result.providerCalls, 0);
  assert.equal(h.writes.at(-1).targets[0].cleanupPending, false);
  assert.equal(h.writes.at(-1).state.status, 'dead');
  assert.equal(h.writes.at(-1).state.code, 'TOKEN_CLEANUP_EXHAUSTED');
});

test('pump coalesces triggers, bounds jobs and provider calls, and stops on shutdown', async () => {
  let now = start;
  let queued;
  let claims = 0;
  let calls = 0;
  const pump = createPump({ enabled: true, clock: () => now,
    defer: (callback) => { queued = callback; return 1; }, cancel: () => { queued = null; },
    jobs: { claimDue: async () => { claims += 1; return job(); } },
    processor: async () => { calls += 1; return { providerCalls: 1 }; } });
  assert.equal(pump.signal('traffic'), true);
  assert.equal(pump.signal('traffic'), false);
  queued();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(claims, 2);
  assert.equal(calls, 2);
  assert.equal(pump.signal('traffic'), false);
  now += 30000;
  assert.equal(pump.signal('traffic'), true);
  assert.equal(await pump.stopAndDrain(), true);
  assert.equal(queued, null);
  assert.equal(pump.signal('startup'), false);
});

test('disabled production activation never claims a due receipt or calls Expo', async () => {
  const { deliveryPump } = require('../src/modules/notifications/notification-delivery.pump');
  assert.equal(deliveryPump.status().enabled, false);
  assert.equal(deliveryPump.signal('startup'), false);
  assert.deepEqual(await deliveryPump.runOnce(), { jobs: 0, providerCalls: 0 });
});

test('response signals wait for finish and require successful authenticated v1 response', () => {
  const EventEmitter = require('node:events');
  const seen = [];
  const middleware = responseSignals({ signal: (reason) => seen.push(reason) });
  const res = new EventEmitter(); res.statusCode = 200; res.writableFinished = true;
  const req = { originalUrl: '/api/v1/notifications', auth: { userId: recipient } };
  middleware(req, res, markFollowCommitted);
  assert.deepEqual(seen, []);
  res.emit('finish');
  assert.deepEqual(seen, ['follow']);
  const failed = new EventEmitter(); failed.statusCode = 401;
  middleware(req, failed, () => {}); failed.emit('finish');
  assert.deepEqual(seen, ['follow']);
});

function receiptHarness(items, { now = start + 902000, result, error,
  saveDuring = true, releaseSucceeds = true } = {}) {
  const writes = [];
  const lookups = [];
  const cleanup = [];
  let reserved;
  const deps = {
    clock: () => now, deadline: now + 20000, random: () => 1,
    provider: {
      sendDeliveryBatch: async () => { throw new Error('accepted ticket was resent'); },
      getDeliveryReceipts: async (probes, options) => {
        lookups.push({ probes, options });
        if (error) throw error;
        return typeof result === 'function' ? result(probes) : result;
      },
    },
    installations: { unregisterExactSnapshot: async (item) => { cleanup.push(item.token); } },
    repository: {
      cleanupExactLeased: async (record, item, exact, when, timeoutMS) => {
        await exact.unregisterExactSnapshot(item, record.recipientId, when, timeoutMS);
        return true;
      },
      reserveReceiptBatch: async (record, ids) => {
        reserved = record.targets.map((item) => ({ ...item,
          ...(ids.includes(item.installationId) ? {
            receiptProbes: (item.receiptProbes || 0) + 1,
            nextReceiptAt: new Date(now + 3600000),
          } : {}),
        }));
        writes.push({ phase: 'reserve', targets: structuredClone(reserved) });
        return { ...record, targets: reserved };
      },
      saveDuringLease: async (_, targets) => {
        writes.push({ phase: 'outcome', targets: structuredClone(targets) });
        return saveDuring;
      },
      saveLeased: async (_, targets, state) => {
        writes.push({ phase: 'release', targets: structuredClone(targets), state });
        return releaseSucceeds;
      },
    },
  };
  return { deps, writes, lookups, cleanup, job: job(items), get reserved() { return reserved; } };
}

function accepted(overrides = {}) {
  return target({ status: 'waitingReceipt', ticketId: 'receipt-a',
    acceptedAt: new Date(start + 1000), nextReceiptAt: new Date(start + 901000),
    receiptProbes: 0, sendAttempts: 1, ...overrides });
}

test('receipt success persists provider acceptance without claiming device display', async () => {
  const h = receiptHarness([accepted()], { result: [{ id: 'receipt-a', token, status: 'receiptOk' }] });
  const outcome = await processClaimedJob(h.job, h.deps);
  assert.equal(outcome.providerCalls, 1);
  assert.deepEqual(h.writes.map((write) => write.phase), ['reserve', 'outcome', 'release']);
  assert.equal(h.writes[1].targets[0].status, 'providerAccepted');
  assert.equal(h.writes[2].state.status, 'done');
  assert.equal(h.writes[1].targets[0].ticketId, 'receipt-a');
  assert.equal(h.writes[1].targets[0].receiptProbes, 1);
  assert.deepEqual(h.cleanup, []);
});

test('receipt error persists exact-token cleanup intent before conditional cleanup', async () => {
  const h = receiptHarness([accepted()], { result: [{ id: 'receipt-a', token,
    status: 'deviceNotRegistered' }] });
  await processClaimedJob(h.job, h.deps);
  assert.equal(h.writes[1].targets[0].status, 'providerRejected');
  assert.equal(h.writes[1].targets[0].cleanupPending, true);
  assert.deepEqual(h.cleanup, [token]);
  assert.equal(h.writes[2].targets[0].cleanupPending, false);
});

test('permanent receipt error is terminal and never cleans an unrelated token', async () => {
  const h = receiptHarness([accepted()], { result: [{ id: 'receipt-a', token,
    status: 'rejected', code: 'InvalidCredentials' }] });
  await processClaimedJob(h.job, h.deps);
  assert.equal(h.writes.at(-1).targets[0].status, 'providerRejected');
  assert.equal(h.writes.at(-1).targets[0].code, 'RECEIPT_REJECTED');
  assert.equal(h.writes.at(-1).state.status, 'done');
  assert.deepEqual(h.cleanup, []);
});

test('accepted receipt classification continues after generation change and cleanup stays exact', async () => {
  const h = receiptHarness([accepted()], { result: [{ id: 'receipt-a', token,
    status: 'deviceNotRegistered' }] });
  h.deps.users = { findOne: () => { throw new Error('send eligibility must not run'); } };
  h.deps.installations.unregisterExactSnapshot = async (item, recipientId) => {
    assert.equal(item.token, token);
    assert.equal(item.sessionId, '507f1f77bcf86cd799439007');
    assert.equal(item.bindingGeneration, 1);
    assert.equal(recipientId, recipient);
    h.cleanup.push(item.token);
  };
  await processClaimedJob(h.job, h.deps);
  assert.deepEqual(h.cleanup, [token]);
});

test('omitted and delayed receipts retain ticket mapping and probe hourly', async () => {
  const h = receiptHarness([accepted()], { result: [{ id: 'receipt-a', token, status: 'pending' }] });
  await processClaimedJob(h.job, h.deps);
  assert.equal(h.writes[1].targets[0].status, 'waitingReceipt');
  assert.equal(h.writes[2].targets[0].nextReceiptAt.getTime(), start + 902000 + 3600000);
  assert.equal(h.writes[2].state.nextDelayMS, 3600000);
  const early = receiptHarness(h.writes[2].targets, { now: start + 903000 });
  await processClaimedJob(early.job, early.deps);
  assert.equal(early.lookups.length, 0);
  assert.equal(early.writes.at(-1).targets[0].ticketId, 'receipt-a');
});

test('malformed and timed-out receipt calls consume probes without cleanup or resend', async () => {
  for (const options of [
    { result: [{ id: 'wrong', token, status: 'deviceNotRegistered' }] },
    { error: Object.assign(new Error('timeout'), { code: 'EXPO_PUSH_REQUEST_FAILED', retryable: true }) },
  ]) {
    const h = receiptHarness([accepted()], options);
    await processClaimedJob(h.job, h.deps);
    assert.equal(h.writes.at(-1).targets[0].status, 'waitingReceipt');
    assert.equal(h.writes.at(-1).targets[0].receiptProbes, 1);
    assert.deepEqual(h.cleanup, []);
  }
});

test('duplicate receipt IDs quarantine both targets before lookup or cleanup', async () => {
  const second = accepted({ installationId: 'other', token: 'ExpoPushToken[other]' });
  const h = receiptHarness([accepted(), second]);
  await processClaimedJob(h.job, h.deps);
  assert.equal(h.lookups.length, 0);
  assert.deepEqual(h.writes.at(-1).targets.map((item) => item.code),
    ['DUPLICATE_TICKET_ID', 'DUPLICATE_TICKET_ID']);
  assert.equal(h.writes.at(-1).state.status, 'dead');
});

test('receipt result persistence loss retains reserved probe for restart', async () => {
  const first = receiptHarness([accepted()], { result: [{ id: 'receipt-a', token,
    status: 'receiptOk' }], saveDuring: false });
  await assert.rejects(processClaimedJob(first.job, first.deps), { code: 'DELIVERY_LEASE_LOST' });
  assert.deepEqual(first.writes.map((write) => write.phase), ['reserve', 'outcome']);
  const restart = receiptHarness(first.reserved, { now: start + 903000 });
  await processClaimedJob({ ...restart.job, leaseToken: 'replacement-lease' }, restart.deps);
  assert.equal(restart.lookups.length, 0);
  assert.equal(restart.writes.at(-1).targets[0].receiptProbes, 1);
  assert.equal(restart.writes.at(-1).targets[0].status, 'waitingReceipt');
});

test('persisted receipt result survives failed release and restart', async () => {
  const first = receiptHarness([accepted()], { result: [{ id: 'receipt-a', token,
    status: 'receiptOk' }], releaseSucceeds: false });
  await assert.rejects(processClaimedJob(first.job, first.deps), { code: 'DELIVERY_LEASE_LOST' });
  const durable = first.writes.find((write) => write.phase === 'outcome').targets;
  const restart = receiptHarness(durable);
  await processClaimedJob({ ...restart.job, leaseToken: 'replacement-lease' }, restart.deps);
  assert.equal(restart.lookups.length, 0);
  assert.equal(restart.writes.at(-1).targets[0].status, 'providerAccepted');
  assert.equal(restart.writes.at(-1).state.status, 'done');
});

test('receipt probe and 24-hour deadlines end unresolved accepted tickets', async () => {
  for (const [item, now, code] of [
    [accepted({ receiptProbes: 24 }), start + 902000, 'RECEIPT_PROBES_EXHAUSTED'],
    [accepted(), start + 86402000, 'RECEIPT_DEADLINE'],
  ]) {
    const h = receiptHarness([item], { now });
    await processClaimedJob(h.job, h.deps);
    assert.equal(h.lookups.length, 0);
    assert.equal(h.writes.at(-1).targets[0].code, code);
    assert.equal(h.writes.at(-1).state.status, 'dead');
  }
});

test('the last allowed pending probe terminates without resending', async () => {
  const h = receiptHarness([accepted({ receiptProbes: 23 })], {
    result: [{ id: 'receipt-a', token, status: 'pending' }],
  });
  await processClaimedJob(h.job, h.deps);
  assert.equal(h.lookups.length, 1);
  assert.equal(h.writes.at(-1).targets[0].receiptProbes, 24);
  assert.equal(h.writes.at(-1).targets[0].status, 'unknown');
  assert.equal(h.writes.at(-1).state.status, 'dead');
});

test('receipt reservations use the current lease token and server-time next due', async (t) => {
  let filter; let update;
  t.mock.method(Delivery.collection, 'findOneAndUpdate', async (f, u) => {
    filter = f; update = u; return null;
  });
  assert.equal(await repositoryModule.reserveReceiptBatch(job(), ['install-a']), null);
  assert.equal(filter.leaseToken, 'lease-1');
  assert.match(JSON.stringify(filter.$expr), /\$\$NOW/);
  assert.match(JSON.stringify(update), /receiptProbes/);
  assert.match(JSON.stringify(update), /"unit":"hour","amount":1/);
});

test('at most 300 receipt IDs are probed in one claimed job', async () => {
  const items = Array.from({ length: 500 }, (_, index) => accepted({
    installationId: `install-${index}`, token: `ExpoPushToken[token${index}]`,
    ticketId: `receipt-${index}`,
  }));
  const h = receiptHarness(items, { result: (probes) => probes.map((probe) => ({
    ...probe, status: 'pending',
  })) });
  await processClaimedJob(h.job, h.deps);
  assert.equal(h.lookups.length, 1);
  assert.equal(h.lookups[0].probes.length, 300);
  assert.equal(h.writes.at(-1).targets.filter((item) => item.receiptProbes === 1).length, 300);
  assert.equal(h.writes.at(-1).state.status, 'pending');
  const next = receiptHarness(h.writes.at(-1).targets, { now: start + 903000,
    result: (probes) => probes.map((probe) => ({ ...probe, status: 'receiptOk' })) });
  await processClaimedJob({ ...next.job, leaseToken: 'next-lease' }, next.deps);
  assert.equal(next.lookups[0].probes.length, 200);
  assert.equal(next.writes.at(-1).targets.filter((item) => item.status === 'providerAccepted').length, 200);
});

test('receipt DeviceNotRegistered waits for a later send batch and its duplicate ticket', async () => {
  const later = target({ installationId: 'later', token: 'ExpoPushToken[later]' });
  const receipt = receiptHarness([accepted(), later], {
    result: [{ id: 'receipt-a', token, status: 'deviceNotRegistered' }],
  });
  await processClaimedJob(receipt.job, receipt.deps);
  const durable = receipt.writes.at(-1).targets;
  assert.equal(durable[0].cleanupPending, true);
  assert.equal(durable[1].status, 'pendingSend');
  assert.equal(receipt.writes.at(-1).state.status, 'pending');
  assert.deepEqual(receipt.cleanup, []);

  const send = harness({ now: start + 903000, providerResult: [{
    token: later.token, status: 'accepted', receiptId: 'receipt-a',
  }] });
  await processClaimedJob(job(durable), send.deps);
  assert.deepEqual(send.sends[0].targets.map((item) => item.token), [later.token]);
  assert.deepEqual(send.writes[0].targets.map((item) => item.code),
    ['DUPLICATE_TICKET_ID', 'DUPLICATE_TICKET_ID']);
  assert.deepEqual(send.writes[0].targets.map((item) => item.cleanupPending), [false, false]);
  assert.deepEqual(send.cleanup, []);

  const recovered = harness();
  await processClaimedJob({ ...job(send.writes.at(-1).targets),
    leaseToken: 'replacement-lease' }, recovered.deps);
  assert.deepEqual(recovered.cleanup, []);
  assert.equal(recovered.writes.at(-1).state.status, 'dead');
});

test('an already queued cleanup is durably cleared when a later send duplicates its ticket', async () => {
  const old = accepted({ status: 'providerRejected', code: 'DEVICE_NOT_REGISTERED',
    cleanupPending: true, nextReceiptAt: null });
  const later = target({ installationId: 'later', token: 'ExpoPushToken[later]' });
  const h = harness({ providerResult: [{ token: later.token,
    status: 'accepted', receiptId: 'receipt-a' }] });
  await processClaimedJob(job([old, later]), h.deps);
  assert.equal(h.writes[0].targets[0].cleanupPending, false);
  assert.equal(h.writes[0].targets[0].status, 'unknown');
  assert.equal(h.writes[0].targets[0].code, 'DUPLICATE_TICKET_ID');
  assert.deepEqual(h.cleanup, []);
});

test('duplicate quarantine does not falsely finish an unrelated in-flight send', async () => {
  const old = accepted({ status: 'providerRejected', code: 'DEVICE_NOT_REGISTERED',
    cleanupPending: true, nextReceiptAt: null });
  const duplicate = accepted({ installationId: 'other', token: 'ExpoPushToken[other]' });
  const inFlight = target({ installationId: 'later', token: 'ExpoPushToken[later]',
    status: 'sending', sendAttempts: 1 });
  const h = harness();
  await processClaimedJob(job([old, duplicate, inFlight]), h.deps);
  assert.deepEqual(h.cleanup, []);
  assert.equal(h.writes.at(-1).targets[0].cleanupPending, false);
  assert.equal(h.writes.at(-1).targets[1].code, 'DUPLICATE_TICKET_ID');
  assert.equal(h.writes.at(-1).targets[2].status, 'pendingSend');
  assert.equal(h.writes.at(-1).state.status, 'pending');
});

test('expired-lease restart retains queued cleanup while a send batch remains pending', async (t) => {
  const old = accepted({ status: 'providerRejected', code: 'DEVICE_NOT_REGISTERED',
    cleanupPending: true, nextReceiptAt: null });
  const later = target({ installationId: 'later', token: 'ExpoPushToken[later]',
    sendAttempts: 2 });
  const expired = { ...job([old, later]), leaseUntil: new Date(start), status: 'leased' };
  t.mock.method(Delivery.collection, 'findOneAndUpdate', async (_filter, update) => ({
    ...expired, leaseToken: update[0].$set.leaseToken,
  }));
  const claimed = await repositoryModule.claimDue();
  assert.notEqual(claimed.leaseToken, expired.leaseToken);
  const h = harness({ now: start + 902000, providerResult: [{ token: later.token,
    status: 'rejected', code: 'MessageRateExceeded' }] });
  await processClaimedJob(claimed, h.deps);
  assert.equal(h.writes.at(-1).targets[0].cleanupPending, true);
  assert.equal(h.writes.at(-1).targets[1].status, 'pendingSend');
  assert.ok(h.writes.at(-1).state.nextDelayMS > 30000);
  assert.deepEqual(h.cleanup, []);
});

test('terminal no-ticket targets establish uniqueness and allow valid receipt cleanup', async () => {
  const suppressed = target({ installationId: 'later', token: 'ExpoPushToken[later]',
    status: 'suppressed', code: 'DELIVERY_INELIGIBLE' });
  const h = receiptHarness([accepted(), suppressed], {
    result: [{ id: 'receipt-a', token, status: 'deviceNotRegistered' }],
  });
  await processClaimedJob(h.job, h.deps);
  assert.deepEqual(h.cleanup, [token]);
  assert.equal(h.writes.at(-1).targets[0].cleanupPending, false);
  assert.equal(h.writes.at(-1).state.status, 'done');
});

test('send-window terminalization is persisted before cleanup can use its barrier', async () => {
  const old = accepted({ status: 'providerRejected', code: 'DEVICE_NOT_REGISTERED',
    cleanupPending: true, nextReceiptAt: null });
  const neverSent = target({ installationId: 'later', token: 'ExpoPushToken[later]' });
  const first = harness({ now: start + 86400001 });
  await processClaimedJob(job([old, neverSent]), first.deps);
  assert.equal(first.writes[0].targets[1].status, 'expiredUnsent');
  assert.equal(first.writes.at(-1).targets[0].cleanupPending, true);
  assert.deepEqual(first.cleanup, []);
  const recovered = harness({ now: start + 86400002 });
  await processClaimedJob({ ...job(first.writes.at(-1).targets),
    leaseToken: 'replacement-lease' }, recovered.deps);
  assert.deepEqual(recovered.cleanup, [token]);
  assert.equal(recovered.writes.at(-1).targets[0].cleanupPending, false);
});

test('unknown send acceptance keeps cleanup safely terminal without deleting a token', async () => {
  const old = accepted({ status: 'providerRejected', code: 'DEVICE_NOT_REGISTERED',
    cleanupPending: true, nextReceiptAt: null });
  const uncertain = target({ installationId: 'later', token: 'ExpoPushToken[later]',
    status: 'unknown', code: 'PROVIDER_AMBIGUOUS', sendAttempts: 1 });
  const h = harness();
  await processClaimedJob(job([old, uncertain]), h.deps);
  assert.deepEqual(h.cleanup, []);
  assert.equal(h.writes.at(-1).targets[0].status, 'providerRejected');
  assert.equal(h.writes.at(-1).targets[0].code, 'TOKEN_CLEANUP_UNSAFE');
  assert.equal(h.writes.at(-1).targets[0].cleanupPending, false);
  assert.equal(h.writes.at(-1).state.status, 'dead');
});

test('stale cleanup transaction cannot unregister after lease takeover', async (t) => {
  let active = true;
  let aborts = 0;
  let ends = 0;
  let cleanupCalls = 0;
  const session = { startTransaction: () => {}, inTransaction: () => active,
    abortTransaction: async () => { active = false; aborts += 1; },
    endSession: async () => { ends += 1; } };
  t.mock.method(Delivery.db, 'startSession', async () => session);
  t.mock.method(Delivery.collection, 'findOneAndUpdate', async (filter, _update, options) => {
    assert.equal(filter.leaseToken, 'lease-1');
    assert.equal(options.session, session);
    assert.match(JSON.stringify(filter.$expr), /\$\$NOW/);
    return null;
  });
  const item = accepted({ status: 'providerRejected', code: 'DEVICE_NOT_REGISTERED',
    cleanupPending: true, nextReceiptAt: null });
  assert.equal(await repositoryModule.cleanupExactLeased(job([item]), item,
    { unregisterExactSnapshot: async () => { cleanupCalls += 1; } }, new Date(start), 1000), false);
  assert.equal(cleanupCalls, 0);
  assert.equal(aborts, 1);
  assert.equal(ends, 1);
});

test('fresh duplicate evidence aborts cleanup inside the lease transaction', async (t) => {
  const item = accepted({ status: 'providerRejected', code: 'DEVICE_NOT_REGISTERED',
    cleanupPending: true, nextReceiptAt: null });
  const duplicate = accepted({ installationId: 'later', token: 'ExpoPushToken[later]' });
  let active = true;
  let aborted = 0;
  let cleanupCalls = 0;
  const session = { startTransaction: () => {}, inTransaction: () => active,
    abortTransaction: async () => { active = false; aborted += 1; },
    endSession: async () => {} };
  t.mock.method(Delivery.db, 'startSession', async () => session);
  t.mock.method(Delivery.collection, 'findOneAndUpdate', async () => job([item, duplicate]));
  assert.equal(await repositoryModule.cleanupExactLeased(job([item]), item,
    { unregisterExactSnapshot: async () => { cleanupCalls += 1; } }, new Date(start), 1000), false);
  assert.equal(cleanupCalls, 0);
  assert.equal(aborted, 1);
});

test('safe cleanup and its delivery lease guard commit in the same transaction', async (t) => {
  const item = accepted({ status: 'providerRejected', code: 'DEVICE_NOT_REGISTERED',
    cleanupPending: true, nextReceiptAt: null });
  let active = true;
  let commits = 0;
  const session = { startTransaction: () => {}, inTransaction: () => active,
    commitTransaction: async () => { active = false; commits += 1; },
    abortTransaction: async () => { throw new Error('unexpected abort'); },
    endSession: async () => {} };
  t.mock.method(Delivery.db, 'startSession', async () => session);
  t.mock.method(Delivery.collection, 'findOneAndUpdate', async (_filter, update, options) => {
    assert.equal(options.session, session);
    assert.match(JSON.stringify(update), /"unit":"second","amount":60/);
    return job([item]);
  });
  const calls = [];
  assert.equal(await repositoryModule.cleanupExactLeased(job([item]), item,
    { unregisterExactSnapshot: async (...args) => { calls.push(args); } },
    new Date(start), 1000), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0].token, token);
  assert.equal(calls[0][1], recipient);
  assert.equal(calls[0][4], session);
  assert.equal(commits, 1);
});

test('exact-token cleanup passes the transaction session to installation update', async (t) => {
  const installationRepository = require('../src/modules/push-installations/push-installation.repository');
  const Installation = require('../src/modules/push-installations/push-installation.model');
  const session = {};
  let filter; let options;
  t.mock.method(Installation, 'updateOne', async (f, _update, o) => {
    filter = f; options = o; return { matchedCount: 1 };
  });
  await installationRepository.unregisterExactSnapshot(target(), recipient,
    new Date(start), 1000, session);
  assert.equal(options.session, session);
  assert.equal(filter.expoPushToken, token);
  assert.equal(filter.recipientId, recipient);
  assert.equal(filter.status, 'active');
});
