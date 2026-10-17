process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_notif2_test';
process.env.JWT_ACCESS_SECRET = 'push-repository-secret-at-least-32-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('../src/modules/push-installations/push-installation.model');
const repository = require('../src/modules/push-installations/push-installation.repository');
const mongoose = require('mongoose');
const Session = require('../src/modules/sessions/session.model');

test('authorized update predicates include credential and observed generation atomically', (t) => {
  let captured;
  t.mock.method(Model, 'findOneAndUpdate', (filter, update, options) => { captured = { filter, update, options }; return {}; });
  repository.updateAuthorized({
    installationId: 'id', credentialHash: 'hash', expectedGeneration: 4,
    values: { bindingGeneration: 5, recipientId: 'new-owner' },
  });
  assert.deepEqual(captured.filter, { installationId: 'id', bindingCredentialHash: 'hash', bindingGeneration: 4 });
  assert.equal(captured.update.$set.bindingGeneration, 5);
  assert.equal(captured.options.returnDocument, 'after');
});

test('DELETE additionally predicates current server-derived owner, session, active state, credential, and generation', (t) => {
  let captured;
  t.mock.method(Model, 'findOneAndUpdate', (filter, update) => { captured = { filter, update }; return {}; });
  repository.unregisterAuthorized({
    installationId: 'id', recipientId: 'owner', sessionId: 'session', credentialHash: 'hash',
    expectedGeneration: 7, generation: 8, now: new Date(0),
  });
  assert.deepEqual(captured.filter, {
    installationId: 'id', recipientId: 'owner', sessionId: 'session', bindingCredentialHash: 'hash',
    bindingGeneration: 7, status: 'active',
  });
  assert.equal(captured.update.$set.expoPushToken, null);
});

test('provider invalidation predicates the exact still-active token so an old receipt cannot clear a rotated token', (t) => {
  let captured;
  t.mock.method(Model, 'updateMany', (filter, update) => { captured = { filter, update }; return {}; });
  repository.unregisterExactToken('ExpoPushToken[old]', new Date(0));
  assert.deepEqual(captured.filter, {
    provider: 'expo', status: 'active', expoPushToken: 'ExpoPushToken[old]',
  });
  assert.equal(captured.update.$set.expoPushToken, null);
  assert.equal(captured.update.$set.status, 'unregistered');
});

function censusRow(number, recipientId, sessionId = new mongoose.Types.ObjectId()) {
  return {
    _id: new mongoose.Types.ObjectId(), provider: 'expo', status: 'active',
    recipientId, sessionId,
    installationId: `11111111-1111-4111-8111-${number.toString(16).padStart(12, '0')}`,
    expoPushToken: `ExpoPushToken[token${number}]`, platform: 'android',
    bindingGeneration: 1, unregisteredAt: null,
  };
}

function mockCensus(t, rows, recipientId, { inactiveIds = new Set(), failPage = -1, onPage = () => {} } = {}) {
  let pages = 0;
  let returnedRows = 0;
  const observed = [];
  const session = {};
  t.mock.method(Model, 'find', (filter) => {
    const state = { filter };
    observed.push(state);
    return {
      hint(value) { state.hint = value; return this; },
      sort(value) { state.sort = value; return this; },
      limit(value) { state.limit = value; return this; },
      select() { return this; }, lean() { return this; },
      session(value) { assert.equal(value, session); return this; },
      async setOptions(options) {
        assert.ok(options.timeoutMS > 0 && options.timeoutMS <= 1500);
        assert.equal(options.maxTimeMS, options.timeoutMS);
        if (pages++ === failPage) throw new Error('page failed');
        onPage();
        const sorted = rows.filter((row) => String(row.recipientId) === String(filter.recipientId)
          && row.provider === filter.provider && row.status === filter.status
          && typeof row.expoPushToken === 'string'
          && (typeof filter.expoPushToken === 'string'
            ? row.expoPushToken === filter.expoPushToken
            : filter.expoPushToken.$gt == null || row.expoPushToken > filter.expoPushToken.$gt)
          && (!filter._id || String(row._id) > String(filter._id.$gt)))
          .sort((a, b) => ((state.sort.expoPushToken
            ? a.expoPushToken < b.expoPushToken ? -1 : a.expoPushToken > b.expoPushToken ? 1 : 0
            : 0) || (String(a._id) < String(b._id) ? -1 : String(a._id) > String(b._id) ? 1 : 0)))
          .slice(0, state.limit);
        returnedRows += sorted.length;
        return sorted;
      },
    };
  });
  t.mock.method(Session, 'find', (filter) => {
    assert.equal(String(filter.userId), String(recipientId));
    assert.deepEqual(filter.revokedAt, null);
    return {
      select() { return this; }, lean() { return this; },
      session(value) { assert.equal(value, session); return this; },
      async setOptions(options) {
        assert.ok(options.timeoutMS > 0 && options.timeoutMS <= 1500);
        onPage();
        return filter._id.$in.filter((id) => !inactiveIds.has(String(id)))
          .map((id) => ({ _id: id }));
      },
    };
  });
  return {
    session, observed,
    get pages() { return pages; }, get returnedRows() { return returnedRows; },
  };
}

test('census finds 500 eligible distinct tokens after malformed, duplicate and cross-recipient rows', async (t) => {
  const recipientId = new mongoose.Types.ObjectId();
  const inactiveSession = new mongoose.Types.ObjectId();
  const inactiveFirst = censusRow(0, recipientId, inactiveSession);
  const first = censusRow(0, recipientId);
  const rows = [
    ...Array.from({ length: 2000 }, (_, index) => censusRow(index + 2000, new mongoose.Types.ObjectId())),
    { ...censusRow(900, recipientId), expoPushToken: 'malformed' },
    inactiveFirst,
    { ...censusRow(901, recipientId), installationId: 'bad-id' },
    first,
    { ...first, _id: new mongoose.Types.ObjectId() },
    ...Array.from({ length: 499 }, (_, index) => censusRow(index + 1, recipientId)),
  ];
  const mock = mockCensus(t, rows, recipientId, { inactiveIds: new Set([String(inactiveSession)]) });
  const targets = await repository.censusFollowTargets({
    recipientId, generation: 0, now: new Date(), session: mock.session,
  });
  assert.equal(targets.length, 500);
  assert.equal(new Set(targets.map((target) => target.token)).size, 500);
  assert.equal(targets[0].token, first.expoPushToken);
  assert.equal(mock.returnedRows, 504);
  assert.ok(mock.pages >= 8);
  assert.ok(mock.observed.every((entry) =>
    entry.hint === 'push_installation_recipient_token_census'
    && entry.limit === 64 && String(entry.filter.recipientId) === String(recipientId)
    && (JSON.stringify(entry.sort) === JSON.stringify({ expoPushToken: 1, _id: 1 })
      || JSON.stringify(entry.sort) === JSON.stringify({ _id: 1 }))));
});

test('census stops at the 501st eligible distinct token, before later rows', async (t) => {
  const recipientId = new mongoose.Types.ObjectId();
  const inactiveSession = new mongoose.Types.ObjectId();
  const inactiveFirst = censusRow(0, recipientId, inactiveSession);
  const first = censusRow(0, recipientId);
  const rows = [
    { ...censusRow(900, recipientId), platform: 'web' },
    inactiveFirst,
    first, { ...first, _id: new mongoose.Types.ObjectId() },
    ...Array.from({ length: 500 }, (_, index) => censusRow(index + 1, recipientId)),
    ...Array.from({ length: 100 }, (_, index) => censusRow(index + 700, recipientId)),
  ];
  const mock = mockCensus(t, rows, recipientId, { inactiveIds: new Set([String(inactiveSession)]) });
  const targets = await repository.censusFollowTargets({
    recipientId, generation: 2, now: new Date(), session: mock.session,
  });
  assert.equal(targets.length, 501);
  assert.equal(new Set(targets.map((target) => target.token)).size, 501);
  assert.ok(mock.returnedRows < rows.length);
});

test('a valid duplicate token after a full invalid same-token page remains eligible', async (t) => {
  const recipientId = new mongoose.Types.ObjectId();
  const invalid = Array.from({ length: 64 }, (_, index) => ({
    ...censusRow(index + 700, recipientId), expoPushToken: 'ExpoPushToken[shared]',
  }));
  const valid = { ...censusRow(999, recipientId), expoPushToken: 'ExpoPushToken[shared]' };
  const rows = [...invalid, valid,
    ...Array.from({ length: 499 }, (_, index) => censusRow(index, recipientId))];
  const mock = mockCensus(t, rows, recipientId, {
    inactiveIds: new Set(invalid.map((row) => String(row.sessionId))),
  });
  const targets = await repository.censusFollowTargets({
    recipientId, generation: 0, now: new Date(), session: mock.session,
  });
  assert.equal(targets.length, 500);
  assert.equal(targets.filter((target) => target.token === 'ExpoPushToken[shared]').length, 1);
  assert.ok(mock.observed.some((entry) => entry.filter.expoPushToken === 'ExpoPushToken[shared]'
    && entry.filter._id?.$gt));
});

test('failed or slow page returns explicit incomplete-census retry, never a partial count', async (t) => {
  const recipientId = new mongoose.Types.ObjectId();
  mockCensus(t, [censusRow(0, recipientId)], recipientId, { failPage: 0 });
  await assert.rejects(() => repository.censusFollowTargets({
    recipientId, generation: 0, now: new Date(), session: {},
  }), { code: 'COMMUNITY_FOLLOW_CENSUS_RETRY_REQUIRED' });
});

test('page completion after deadline does not return a false 500 or overflow result', async (t) => {
  let clock = 1000;
  t.mock.method(Date, 'now', () => clock);
  const recipientId = new mongoose.Types.ObjectId();
  const mock = mockCensus(t, [censusRow(0, recipientId)], recipientId, {
    onPage: () => { clock = 6001; },
  });
  await assert.rejects(() => repository.censusFollowTargets({
    recipientId, generation: 0, now: new Date(), session: mock.session, deadline: 6000,
  }), { code: 'COMMUNITY_FOLLOW_PRODUCER_TIMEOUT' });
});

test('slow session gate also leaves the census incomplete', async (t) => {
  let clock = 1000;
  let checks = 0;
  t.mock.method(Date, 'now', () => clock);
  const recipientId = new mongoose.Types.ObjectId();
  const mock = mockCensus(t, [censusRow(0, recipientId)], recipientId, {
    onPage: () => { if (++checks === 2) clock = 6001; },
  });
  await assert.rejects(() => repository.censusFollowTargets({
    recipientId, generation: 0, now: new Date(), session: mock.session, deadline: 6000,
  }), { code: 'COMMUNITY_FOLLOW_PRODUCER_TIMEOUT' });
});

test('Slice 2 snapshot gate uses indexed installation IDs and exact owner, token, session, generation', async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const sessionId = new mongoose.Types.ObjectId();
  const base = censusRow(1, owner, sessionId);
  let queried;
  t.mock.method(Model, 'find', (filter) => {
    queried = filter;
    return { select: () => ({ lean: () => ({ setOptions: async () => [
      base,
      { ...censusRow(2, owner, sessionId), expoPushToken: 'ExpoPushToken[rotated]' },
    ] }) }) };
  });
  t.mock.method(Session, 'find', () => ({ select: () => ({ lean: () => ({
    setOptions: async () => [{ _id: sessionId }],
  }) }) }));
  const ids = await repository.findExactSnapshotBindings(owner, [
    { installationId: base.installationId, token: base.expoPushToken,
      sessionId, bindingGeneration: 1, platform: 'android' },
    { installationId: '11111111-1111-4111-8111-000000000002',
      token: 'ExpoPushToken[old]', sessionId, bindingGeneration: 1, platform: 'android' },
  ], 0, new Date(), 700);
  assert.deepEqual(ids, [base.installationId]);
  assert.equal(String(queried.recipientId), String(owner));
  assert.deepEqual(queried.installationId.$in, [base.installationId,
    '11111111-1111-4111-8111-000000000002']);
});

test('Slice 2 token cleanup predicates the exact old snapshot', async (t) => {
  let filter;
  t.mock.method(Model, 'updateOne', (f) => { filter = f; return { matchedCount: 1 }; });
  const owner = new mongoose.Types.ObjectId();
  await repository.unregisterExactSnapshot({ installationId: 'install',
    sessionId: new mongoose.Types.ObjectId(), bindingGeneration: 4,
    token: 'ExpoPushToken[old]' }, owner, new Date(), 700);
  assert.equal(filter.installationId, 'install');
  assert.equal(filter.recipientId, owner);
  assert.equal(filter.expoPushToken, 'ExpoPushToken[old]');
  assert.equal(filter.bindingGeneration, 4);
  assert.equal(filter.status, 'active');
});
