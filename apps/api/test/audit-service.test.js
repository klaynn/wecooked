process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const service = require('../src/modules/audit/audit.service');
const repository = require('../src/modules/audit/audit-log.repository');
const { loadEnv } = require('../src/config/env');
const AuditLog = require('../src/modules/audit/audit-log.model');
const ACTOR = '507f1f77bcf86cd799439301';
const SESSION = '507f1f77bcf86cd799439302';
const TARGET = '507f1f77bcf86cd799439303';
function readEvent(overrides = {}) {
  return { eventType: 'security.audit_log.read', actorKind: 'verified_user',
    actorUserId: ACTOR, actorRole: 'admin', actorSessionId: SESSION,
    targetType: null, targetId: null, outcome: 'success', reasonCode: null,
    metadata: {}, ...overrides };
}
function row(id, time) {
  return { _id: id, createdAt: new Date(time), eventType: 'admin.user.status_changed',
    actorUserId: ACTOR, actorRole: 'admin', targetType: 'user', targetId: TARGET,
    outcome: 'success', metadata: { fromStatus: 'active', toStatus: 'suspended' } };
}
const auth = { userId: ACTOR, sessionId: SESSION, generation: 0 };

test('every frozen v2 event has one strict server-owned definition', () => {
  assert.deepEqual(Object.keys(service.EVENT_DEFINITIONS).sort(), [...AuditLog.EVENT_TYPES].sort());
  for (const [eventType, spec] of Object.entries(service.EVENT_DEFINITIONS)) {
    const anonymous = spec.actor === 'anonymous';
    const metadata = Object.fromEntries(spec.metadataKeys.map((key) => [key, ({
      applicationId: TARGET, postId: TARGET, fromStatus: 'active', toStatus: 'suspended',
      fromRole: eventType === 'admin.staff.moderator_demoted' ? 'moderator' : 'user',
      toRole: eventType === 'admin.staff.moderator_demoted' ? 'user' : 'moderator',
      securityGeneration: 1, operationCode: 'AUDIT_LOGS_LIST', capability: 'monitoring.read',
      assetId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', sizeBytes: 2048,
      submittedAt: '2026-10-22T13:12:44.675Z',
    })[key]]));
    const event = { eventType, actorKind: anonymous ? 'anonymous' : 'verified_user',
      actorUserId: anonymous ? null : ACTOR, actorRole: anonymous ? null :
        (eventType === 'security.authorization.denied' ? 'moderator' : (spec.role || 'user')),
      actorSessionId: anonymous ? null : SESSION, targetType: spec.targetType,
      targetId: spec.targetType ? (eventType === 'auth.login.succeeded'
        || eventType === 'auth.social_login.succeeded' || eventType === 'session.created' ? SESSION : TARGET) : null,
      outcome: spec.outcome || 'success', reasonCode: spec.reason || spec.reasons?.[0] || null, metadata };
    if (eventType === 'security.authorization.denied') {
      event.outcome = 'denied'; event.reasonCode = 'CAPABILITY_DENIED';
    }
    assert.equal(service.verifyV2(service.buildV2(event)), true, eventType);
  }
});

test('authorization denial rejects roles that already own the mapped capability', () => {
  const pairs = [
    ['admin', 'AUDIT_LOGS_LIST', 'monitoring.read'],
    ['admin', 'ADMIN_USER_STATUS', 'users.manage'],
    ['admin', 'STAFF_APPLICATION_APPROVE', 'staff.manage'],
    ['moderator', 'CATALOG_INGREDIENT_WRITE', 'catalog.write'],
  ];
  for (const [actorRole, operationCode, capability] of pairs) {
    assert.throws(() => service.buildV2(readEvent({
      eventType: 'security.authorization.denied', actorRole, targetType: null,
      targetId: null, outcome: 'denied', reasonCode: 'CAPABILITY_DENIED',
      metadata: { operationCode, capability },
    })), /denied capability/);
  }
  assert.equal(service.verifyV2(service.buildV2(readEvent({
    eventType: 'security.authorization.denied', actorRole: 'moderator',
    outcome: 'denied', reasonCode: 'CAPABILITY_DENIED',
    metadata: { operationCode: 'AUDIT_LOGS_LIST', capability: 'monitoring.read' },
  }))), true);
});

test('anonymous audit-drop signals aggregate into at most two fixed warnings per five-minute bucket', () => {
  let time = 0;
  const warnings = [];
  const timers = [];
  const report = service.createAuditDropReporter({ now: () => time,
    write: (...args) => warnings.push(args),
    schedule: (callback) => { timers.push(callback); return { unref() {} }; } });
  for (let attempt = 0; attempt < 1000; attempt++) report('AUDIT_LOGS_LIST');
  assert.deepEqual(warnings, [['AUDIT_RATE_DROPPED', 'AUDIT_LOGS_LIST', 1, 0]]);
  timers.shift()();
  assert.deepEqual(warnings[1], ['AUDIT_RATE_DROPPED', 'AUDIT_LOGS_LIST', 1000, 0]);
  time = 300000;
  report('AUDIT_LOGS_LIST');
  assert.deepEqual(warnings[2], ['AUDIT_RATE_DROPPED', 'AUDIT_LOGS_LIST', 1, 1]);
});

test('a tampered v2 lookahead fails the page even when returned rows are valid', async (t) => {
  const valid = service.buildV2(readEvent());
  const lookahead = { ...service.buildV2(readEvent()), actorRole: 'user' };
  t.mock.method(repository, 'findMany', async () => [valid, lookahead]);
  t.mock.method(console, 'error', () => {});
  await assert.rejects(() => service.list({ limit: 1 }, auth), /integrity/);
});

test('unsupported version on the lookahead withholds a valid returned row and cursor', async (t) => {
  const valid = service.buildV2(readEvent());
  const lookahead = { ...service.buildV2(readEvent()), schemaVersion: 3 };
  const alerts = [];
  t.mock.method(repository, 'findMany', async ({ limit }) => {
    assert.equal(limit, 2);
    return [valid, lookahead];
  });
  t.mock.method(console, 'error', (message) => alerts.push(JSON.parse(message)));
  await assert.rejects(() => service.list({ limit: 1 }, auth), /integrity/);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].code, 'AUDIT_INTEGRITY_FAILED');
});

test('invalid versions and signed-to-legacy downgrades fail closed', async (t) => {
  const signed = service.buildV2(readEvent({ eventType: 'admin.user.status_changed',
    targetType: 'user', targetId: TARGET,
    metadata: { fromStatus: 'active', toStatus: 'suspended' } }));
  let candidate;
  t.mock.method(repository, 'findMany', async () => [candidate]);
  t.mock.method(console, 'error', () => {});
  for (const version of [3, 1, 0, -1, '2', null, undefined]) {
    candidate = { ...signed, schemaVersion: version };
    await assert.rejects(() => service.list({ limit: 1 }, auth), /integrity/,
      `version ${String(version)} must be rejected`);
  }
  const { schemaVersion, integrity, ...downgraded } = signed;
  candidate = downgraded;
  await assert.rejects(() => service.list({ limit: 1 }, auth), /integrity/);
  candidate = { ...row(TARGET, '2026-10-10T10:00:00Z'), schemaVersion: undefined };
  await assert.rejects(() => service.list({ limit: 1 }, auth), /integrity/);
  candidate = { ...row(TARGET, '2026-10-10T10:00:00Z'), integrity: null };
  await assert.rejects(() => service.list({ limit: 1 }, auth), /integrity/);
});

test('missing and malformed v2 integrity envelopes fail before page success', async (t) => {
  const signed = service.buildV2(readEvent());
  let candidate;
  t.mock.method(repository, 'findMany', async () => [candidate]);
  t.mock.method(console, 'error', () => {});
  for (const integrity of [undefined, null, {}, { ...signed.integrity, version: 2 },
    { ...signed.integrity, extra: 'unlisted' },
    { ...signed.integrity, digest: '0'.repeat(64) },
    { ...signed.integrity, keyId: 'unknown' }]) {
    candidate = { ...signed, integrity };
    await assert.rejects(() => service.list({ limit: 1 }, auth), /integrity/);
  }
  const { integrity, ...missing } = signed;
  candidate = missing;
  await assert.rejects(() => service.list({ limit: 1 }, auth), /integrity/);
});

test('valid signed v2 lookahead and subsequent page keep verified pagination', async (t) => {
  const first = service.buildV2(readEvent());
  const second = service.buildV2(readEvent());
  let calls = 0;
  t.mock.method(repository, 'findMany', async () => (++calls === 1 ? [first, second] : [second]));
  const page1 = await service.list({ limit: 1 }, auth);
  assert.deepEqual(page1.items, [first]);
  assert.equal(page1.pagination.hasMore, true);
  assert.equal(typeof page1.pagination.nextCursor, 'string');
  const page2 = await service.list({ limit: 1, cursor: page1.pagination.nextCursor }, auth);
  assert.deepEqual(page2.items, [second]);
  assert.deepEqual(page2.pagination, { limit: 1, hasMore: false, nextCursor: null });
});

test('v2 signer uses exact fields, rejects secret additions, and detects edits', () => {
  const event = service.buildV2(readEvent());
  assert.equal(event.schemaVersion, 2);
  assert.equal(service.verifyV2(event), true);
  assert.equal(service.verifyV2(new AuditLog(event).toObject()), true);
  for (const bad of [readEvent({ email: 'private@example.com' }),
    readEvent({ metadata: { token: 'secret' } }), readEvent({ actorSessionId: null }),
    readEvent({ targetType: 'user', targetId: TARGET })]) {
    assert.throws(() => service.buildV2(bad));
  }
  assert.throws(() => service.verifyV2({ ...event, actorRole: 'user' }), /integrity/);
  assert.throws(() => service.verifyV2({ ...event, unexpected: 'x' }), /integrity/);
});

test('key rotation verifies old rows and refuses an unknown key', () => {
  const original = loadEnv().audit;
  const row = service.buildV2(readEvent(), original);
  const rotated = { ...original, currentKeyId: 'new_key',
    keyring: { ...original.keyring, new_key: 'synthetic-new-integrity-key-000000001' } };
  assert.equal(service.verifyV2(row, rotated), true);
  assert.equal(service.buildV2(readEvent(), rotated).integrity.keyId, 'new_key');
  assert.throws(() => service.verifyV2(row, { ...rotated, keyring: { new_key: rotated.keyring.new_key } }), /integrity/);
});

test('required insert propagates failure; best effort signals without payload', async (t) => {
  const diagnostics = [];
  t.mock.method(console, 'error', (value) => diagnostics.push(value));
  t.mock.method(repository, 'create', async () => { throw new Error('secret Mongo credential'); });
  assert.equal(await service.insertV2(readEvent()), null);
  await assert.rejects(() => service.insertV2(readEvent(), { required: true }), /secret Mongo credential/);
  assert.equal(diagnostics.length, 2);
  assert.equal(JSON.stringify(diagnostics).includes('credential'), false);
  assert.equal(JSON.parse(diagnostics[0]).code, 'AUDIT_WRITE_FAILED');
});

test('legacy four-event writers retain their shape and best-effort behavior', async (t) => {
  let captured;
  t.mock.method(repository, 'create', async (event) => { captured = event; return event; });
  const event = { eventType: 'admin.user.status_changed', actorUserId: ACTOR, actorRole: 'admin',
    targetType: 'user', targetId: TARGET, outcome: 'success',
    metadata: { fromStatus: 'active', toStatus: 'suspended' } };
  await service.record(event);
  assert.deepEqual(captured, event);
  assert.equal(Object.hasOwn(captured, 'schemaVersion'), false);
});

test('keyset read uses limit+1, bounded dates, cursor binding, and no count', async (t) => {
  const first = row('507f1f77bcf86cd799439304', '2026-10-10T10:00:00Z');
  const second = row('507f1f77bcf86cd799439305', '2026-10-10T09:00:00Z');
  const calls = [];
  t.mock.method(repository, 'findMany', async (options) => {
    calls.push(options);
    return calls.length === 1 ? [first, second] : [];
  });
  const query = { limit: 1, from: new Date('2026-10-01T00:00:00Z'),
    to: new Date('2026-10-11T00:00:00Z') };
  const page = await service.list(query, auth);
  assert.equal(page.pagination.hasMore, true);
  assert.equal(calls[0].limit, 2);
  assert.equal(calls[0].filter.createdAt.$lt.toISOString(), query.to.toISOString());
  assert.equal((await service.list({ ...query, cursor: page.pagination.nextCursor }, auth)).pagination.hasMore, false);
  assert.equal(calls[1].filter.$and.length, 3);
  await assert.rejects(() => service.list({ ...query, limit: 2, cursor: page.pagination.nextCursor }, auth), /cursor/);
  await assert.rejects(() => service.list({ ...query, cursor: page.pagination.nextCursor },
    { ...auth, sessionId: TARGET }), /cursor/);
  await assert.rejects(() => service.list({ ...query, cursor: page.pagination.nextCursor },
    { ...auth, generation: 1 }), /cursor/);
  await assert.rejects(() => service.list({ ...query, cursor: page.pagination.nextCursor.slice(0, -2) + 'xx' }, auth), /cursor/);
});

test('cursor expires and malformed range is rejected before query', async () => {
  const key = loadEnv().audit.cursorKey;
  const issued = Date.now() - 900001;
  const cursor = service.signCursor({ v: 1, issued, expires: issued + 900000 }, key);
  assert.throws(() => service.readCursor(cursor, key), /cursor/);
  await assert.rejects(() => service.list({ from: new Date('2026-01-01'), to: new Date('2026-05-01') }, auth), /range/);
});

test('first-prototype rows: actorType is tolerated on recognised legacy events and retired unsigned event types are left out', async (t) => {
  const { LEGACY_EVENT_TYPES } = AuditLog;
  const known = { _id: new mongoose.Types.ObjectId(), createdAt: new Date(), eventType: 'admin.user.status_changed',
    actorType: 'authenticated_user', actorUserId: new mongoose.Types.ObjectId(), actorRole: 'admin', targetType: 'user',
    targetId: new mongoose.Types.ObjectId(), outcome: 'success', metadata: { fromStatus: 'active', toStatus: 'suspended' }, __v: 0 };
  const retired = { _id: new mongoose.Types.ObjectId(), createdAt: new Date(), eventType: 'auth.login_failed',
    actorType: 'anonymous', outcome: 'failure', reasonCode: 'INVALID_CREDENTIALS', __v: 0 };
  assert.ok(LEGACY_EVENT_TYPES.includes(known.eventType) && !LEGACY_EVENT_TYPES.includes(retired.eventType));
  t.mock.method(require('../src/modules/audit/audit-log.repository'), 'findMany', async () => [retired, known]);
  const result = await service.list({ limit: 20 }, auth);
  assert.deepEqual(result.items.map((row) => row.eventType), ['admin.user.status_changed']);
  // A recognised legacy event with a foreign actorType value, or any unknown field, still fails closed.
  for (const bad of [{ ...known, actorType: 'anonymous' }, { ...known, extra: 1 }]) {
    t.mock.method(require('../src/modules/audit/audit-log.repository'), 'findMany', async () => [bad]);
    await assert.rejects(() => service.list({ limit: 20 }, auth), /integrity/i);
  }
});

test('every v2 event with metadata passes the persistence model, not just the service contract', () => {
  const id = () => new mongoose.Types.ObjectId().toHexString();
  const samples = {
    'catalog.recipe_image.uploaded': { assetId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', sizeBytes: 2048 },
    'staff.application.submission_backfilled': { applicationId: TARGET, submittedAt: '2026-10-22T13:12:44.675Z' },
  };
  for (const [eventType, metadata] of Object.entries(samples)) {
    const spec = service.EVENT_DEFINITIONS[eventType];
    const built = service.buildV2({ eventType, actorKind: 'verified_user', actorUserId: id(),
      actorRole: spec.role || 'moderator', actorSessionId: id(), targetType: spec.targetType,
      targetId: spec.targetType ? TARGET : null, outcome: 'success', reasonCode: null, metadata });
    assert.equal(new AuditLog(built).validateSync(), undefined, eventType);
  }
});
