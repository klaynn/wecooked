process.env.NODE_ENV = 'test';
process.env.PORT = '4063';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const repository = require('../src/modules/audit/audit-log.repository');
const auditService = require('../src/modules/audit/audit.service');
const sessionRepository = require('../src/modules/sessions/session.repository');
const userRepository = require('../src/modules/users/user.repository');
const { signAccessToken } = require('../src/shared/security/access-token');
const app = createApp();
const PATH = '/api/v1/admin/audit-logs';
const userId = '507f1f77bcf86cd799439401';
const sessionId = '507f1f77bcf86cd799439402';
const targetId = '507f1f77bcf86cd799439403';
const token = signAccessToken({ userId, role: 'admin', sessionId });
function authorized(builder) { return builder.set('Authorization', `Bearer ${token}`); }
const auditLabels = require('../src/modules/audit/audit.labels');
function mockIdentity(t, role = () => 'admin') {
  // Name lookups need a database; the labels module has its own test.
  t.mock.method(auditLabels, 'attachNames', async (records) =>
    records.map((record) => ({ ...record, actorName: 'Test Admin', targetName: null })));
  t.mock.method(sessionRepository, 'findActiveById', async () => ({ _id: sessionId,
    userId, securityGeneration: 0, revokedAt: null }));
  t.mock.method(userRepository, 'findById', async () => ({ _id: userId,
    role: role(), status: 'active', sessionGeneration: 0 }));
}
function mockAudit(t, rows = []) {
  t.mock.method(repository, 'findMany', async () => rows);
  return t.mock.method(repository, 'create', async (event) => event);
}

test('audit GET is no-store and denies missing authentication; no write route exists', async (t) => {
  mockAudit(t);
  const response = await request(app).get(PATH);
  assert.equal(response.status, 401);
  assert.equal(response.headers['cache-control'], 'no-store');
  for (const method of ['post', 'put', 'patch', 'delete']) {
    assert.equal((await request(app)[method](PATH).send({})).status, 404);
  }
});

test('Admin read uses bounded keyset response, legacy status, and required read insert', async (t) => {
  mockIdentity(t);
  const legacy = { _id: targetId, createdAt: new Date(), eventType: 'admin.user.status_changed',
    actorUserId: userId, actorRole: 'admin', targetType: 'user', targetId,
    outcome: 'partial_failure', reasonCode: 'SESSION_REVOCATION_FAILED',
    metadata: { fromStatus: 'active', toStatus: 'suspended' }, __v: 0 };
  const create = mockAudit(t, [legacy]);
  const response = await authorized(request(app).get(PATH));
  assert.equal(response.status, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(response.body.data.pagination, { limit: 20, hasMore: false, nextCursor: null });
  assert.equal(response.body.data.auditLogs[0].schemaVersion, 1);
  assert.equal(response.body.data.auditLogs[0].integrityStatus, 'legacy_unverified');
  assert.equal(response.body.data.auditLogs[0].outcome, 'partial_failure');
  assert.equal(response.body.data.auditLogs[0].reasonCode, 'SESSION_REVOCATION_FAILED');
  assert.deepEqual(Object.keys(response.body.data.auditLogs[0]).sort(), [
    'id', 'schemaVersion', 'integrityStatus', 'createdAt', 'eventType', 'actorKind',
    'actorUserId', 'actorRole', 'actorSessionId', 'targetType', 'targetId',
    'outcome', 'reasonCode', 'metadata', 'actorName', 'targetName',
  ].sort());
  assert.equal(JSON.stringify(response.body).includes('private@example.com'), false);
  assert.equal(create.mock.callCount(), 1);
  assert.equal(create.mock.calls[0].arguments[0].eventType, 'security.audit_log.read');
});

test('all four historical event shapes serialize as legacy without signed fields', async (t) => {
  mockIdentity(t);
  const base = { _id: targetId, createdAt: new Date(), actorUserId: userId,
    actorRole: 'admin', targetId, outcome: 'success', __v: 0 };
  const rows = [
    { ...base, eventType: 'admin.user.status_changed', targetType: 'user',
      metadata: { fromStatus: 'active', toStatus: 'suspended' } },
    { ...base, eventType: 'admin.staff.moderator_approved', targetType: 'user',
      metadata: { applicationId: targetId, fromRole: 'user', toRole: 'moderator' } },
    { ...base, eventType: 'admin.staff.application_rejected',
      targetType: 'moderator_application', metadata: { applicationId: targetId } },
    { ...base, eventType: 'admin.staff.moderator_demoted', targetType: 'user',
      metadata: { fromRole: 'moderator', toRole: 'user' } },
  ];
  mockAudit(t, rows);
  const response = await authorized(request(app).get(PATH));
  assert.equal(response.status, 200);
  assert.equal(response.body.data.auditLogs.length, 4);
  for (const [index, serialized] of response.body.data.auditLogs.entries()) {
    assert.equal(serialized.eventType, rows[index].eventType);
    assert.equal(serialized.schemaVersion, 1);
    assert.equal(serialized.integrityStatus, 'legacy_unverified');
    assert.equal(serialized.actorKind, 'verified_user');
    assert.equal(serialized.actorSessionId, null);
    assert.deepEqual(serialized.metadata, rows[index].metadata);
    assert.equal(Object.hasOwn(serialized, 'integrity'), false);
  }
});

test('legacy row with unlisted metadata is withheld rather than sanitized into success', async (t) => {
  mockIdentity(t);
  const legacy = { _id: targetId, createdAt: new Date(),
    eventType: 'admin.user.status_changed', actorUserId: userId, actorRole: 'admin',
    targetType: 'user', targetId, outcome: 'success',
    metadata: { fromStatus: 'active', toStatus: 'suspended',
      email: 'private@example.com' } };
  const create = mockAudit(t, [legacy]);
  t.mock.method(console, 'error', () => {});
  const response = await authorized(request(app).get(PATH));
  assert.equal(response.status, 503);
  assert.equal(response.body.data, undefined);
  assert.equal(JSON.stringify(response.body).includes('private@example.com'), false);
  assert.equal(create.mock.callCount(), 0);
});

test('audit insert failure withholds an otherwise successful page', async (t) => {
  mockIdentity(t);
  t.mock.method(repository, 'findMany', async () => []);
  t.mock.method(repository, 'create', async () => { throw new Error('private DB error'); });
  t.mock.method(console, 'error', () => {});
  const response = await authorized(request(app).get(PATH));
  assert.equal(response.status, 503);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(JSON.stringify(response.body).includes('private DB error'), false);
  assert.equal(response.body.data, undefined);
});

test('v2 read verifies HMAC and refuses a tampered page', async (t) => {
  mockIdentity(t);
  const signed = auditService.buildV2({ eventType: 'security.audit_log.read',
    actorKind: 'verified_user', actorUserId: userId, actorRole: 'admin',
    actorSessionId: sessionId, targetType: null, targetId: null,
    outcome: 'success', reasonCode: null, metadata: {} });
  t.mock.method(repository, 'findMany', async () => [signed]);
  const create = t.mock.method(repository, 'create', async (event) => event);
  const good = await authorized(request(app).get(PATH));
  assert.equal(good.status, 200);
  assert.equal(good.body.data.auditLogs[0].integrityStatus, 'verified');
  assert.deepEqual(Object.keys(good.body.data.auditLogs[0]).sort(), [
    'id', 'schemaVersion', 'integrityStatus', 'createdAt', 'eventType', 'actorKind',
    'actorUserId', 'actorRole', 'actorSessionId', 'targetType', 'targetId',
    'outcome', 'reasonCode', 'metadata', 'actorName', 'targetName',
  ].sort());
  assert.equal(JSON.stringify(good.body).includes(signed.integrity.digest), false);
  signed.actorRole = 'user';
  t.mock.method(console, 'error', () => {});
  const bad = await authorized(request(app).get(PATH));
  assert.equal(bad.status, 503);
  assert.equal(bad.body.data, undefined);
  assert.equal(create.mock.callCount(), 1);
});

test('tampered pagination lookahead with a valid returned row withholds the whole page', async (t) => {
  mockIdentity(t);
  const event = { eventType: 'security.audit_log.read', actorKind: 'verified_user',
    actorUserId: userId, actorRole: 'admin', actorSessionId: sessionId,
    targetType: null, targetId: null, outcome: 'success', reasonCode: null, metadata: {} };
  const valid = auditService.buildV2(event);
  const lookahead = { ...auditService.buildV2(event), actorRole: 'user' };
  t.mock.method(repository, 'findMany', async () => [valid, lookahead]);
  const create = t.mock.method(repository, 'create', async (row) => row);
  t.mock.method(console, 'error', () => {});
  const response = await authorized(request(app).get(`${PATH}?limit=1`));
  assert.equal(response.status, 503);
  assert.equal(response.body.data, undefined);
  assert.equal(create.mock.callCount(), 0);
});

test('version 3 on lookahead returns no page, cursor, or successful read event', async (t) => {
  mockIdentity(t);
  const event = { eventType: 'security.audit_log.read', actorKind: 'verified_user',
    actorUserId: userId, actorRole: 'admin', actorSessionId: sessionId,
    targetType: null, targetId: null, outcome: 'success', reasonCode: null, metadata: {} };
  const valid = auditService.buildV2(event);
  const lookahead = { ...auditService.buildV2(event), schemaVersion: 3 };
  t.mock.method(repository, 'findMany', async ({ limit }) => {
    assert.equal(limit, 2);
    return [valid, lookahead];
  });
  const create = t.mock.method(repository, 'create', async (row) => row);
  t.mock.method(console, 'error', () => {});
  const response = await authorized(request(app).get(`${PATH}?limit=1`));
  assert.equal(response.status, 503);
  assert.equal(response.body.data, undefined);
  assert.equal(create.mock.callCount(), 0);
});

test('fresh fence denies demotion after query and emits no successful read', async (t) => {
  let calls = 0;
  mockIdentity(t, () => (++calls >= 3 ? 'moderator' : 'admin'));
  const create = mockAudit(t);
  const response = await authorized(request(app).get(PATH));
  assert.equal(response.status, 403);
  assert.equal(response.body.data, undefined);
  assert.equal(create.mock.calls.some((call) => call.arguments[0].eventType === 'security.audit_log.read'), false);
});

test('final Admin read fence denies Session or User generation invalidation after query', async (t) => {
  for (const invalidated of ['session', 'user']) {
    await t.test(invalidated, async (subtest) => {
      let sessionReads = 0;
      let userReads = 0;
      subtest.mock.method(sessionRepository, 'findActiveById', async () => ({
        _id: sessionId, userId, revokedAt: null,
        securityGeneration: invalidated === 'session' && ++sessionReads >= 3 ? 1 : 0,
      }));
      subtest.mock.method(userRepository, 'findById', async () => ({
        _id: userId, role: 'admin', status: 'active',
        sessionGeneration: invalidated === 'user' && ++userReads >= 3 ? 1 : 0,
      }));
      const create = mockAudit(subtest);
      const response = await authorized(request(app).get(PATH));
      assert.equal(response.status, 401);
      assert.equal(response.body.data, undefined);
      assert.equal(create.mock.calls.some((call) => call.arguments[0].eventType === 'security.audit_log.read'), false);
    });
  }
});

test('Admin query rejects offset and operator input before read', async (t) => {
  mockIdentity(t);
  mockAudit(t);
  for (const query of ['page=2', 'targetId=' + targetId, 'eventType[$ne]=x']) {
    const response = await authorized(request(app).get(`${PATH}?${query}`));
    assert.equal(response.status, 400);
  }
});
