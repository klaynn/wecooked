'use strict';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'staff-audit1-s1-wire-fault-secret-at-least-32-chars';

const REAL_PORT = 27181;
const PROXY_PORT = 27182;
const DATABASE = 'wc_staff_audit1_s1_test';
const PROXY_URI = `mongodb://127.0.0.1:${PROXY_PORT}/${DATABASE}?directConnection=true`;

if (process.env.STAFF_AUDIT1_S1_WIRE_FAULT_QA !== '1') {
  require('node:test')('S1 wire-level lost-acknowledgement proof', {
    skip: 'Explicit STAFF_AUDIT1_S1_WIRE_FAULT_QA=1 and the loopback replica set on 27181 are required',
  }, () => {});
  return;
}
process.env.MONGODB_URI = PROXY_URI;

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const User = require('../src/modules/users/user.model');
const Session = require('../src/modules/sessions/session.model');
const AuditLog = require('../src/modules/audit/audit-log.model');
const userService = require('../src/modules/users/user.service');
const { startCommitAckDropProxy } = require('./helpers/tcp-fault-proxy');

const Fixture = mongoose.models.StaffAudit1WireFaultFixture || mongoose.model('StaffAudit1WireFaultFixture',
  new mongoose.Schema({ ownerId: mongoose.Schema.Types.ObjectId, mutationKey: String }, { collection: 'staff_audit1_wire_fixtures', versionKey: false }));

function auditEvent(actorId, sessionId) {
  return { eventType: 'security.audit_log.read', actorKind: 'verified_user',
    actorUserId: actorId, actorRole: 'admin', actorSessionId: sessionId,
    targetType: null, targetId: null, outcome: 'success', reasonCode: null, metadata: {} };
}

async function withScenario(dropCommitResponses, body) {
  const proxy = await startCommitAckDropProxy({ listenPort: PROXY_PORT, targetPort: REAL_PORT, dropCommitResponses });
  await mongoose.connect(PROXY_URI, { autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const actorId = new mongoose.Types.ObjectId();
  const sessionId = new mongoose.Types.ObjectId();
  try {
    await User.create({ _id: actorId, name: 'S1 Wire Fault', email: `wire-${actorId}@example.invalid`,
      passwordHash: 'test-only-hash', role: 'admin', status: 'active', sessionGeneration: 0 });
    await Session.create({ _id: sessionId, userId: actorId, refreshTokenHash: crypto.randomBytes(32).toString('hex'),
      expiresAt: new Date(Date.now() + 3600_000), securityGeneration: 0 });
    await body({ proxy, actorId, sessionId });
  } finally {
    await Promise.all([Fixture.deleteMany({ ownerId: actorId }), AuditLog.deleteMany({ actorUserId: actorId }),
      Session.deleteMany({ userId: actorId }), User.deleteMany({ _id: actorId })]).catch(() => undefined);
    await mongoose.disconnect();
    await proxy.close();
  }
}

function run(actorId, sessionId, mutationKey, counter) {
  return userService.runPrivilegedAuditTransaction({
    actorUserId: actorId, actorSessionId: sessionId, capability: 'monitoring.read',
    operation: 'AUDIT_LOGS_LIST', event: auditEvent(actorId, sessionId),
    mutate: async (session) => {
      counter.calls += 1;
      await Fixture.create([{ ownerId: actorId, mutationKey }], { session });
      return { winner: true };
    },
  });
}

test('wire fault: one lost commit response is absorbed by the driver commit retry with exactly one mutation and audit row', async () => {
  await withScenario(1, async ({ proxy, actorId, sessionId }) => {
    const counter = { calls: 0 };
    const key = crypto.randomUUID();
    const outcome = await run(actorId, sessionId, key, counter);
    assert.deepEqual(outcome, { winner: true });
    assert.equal(proxy.state.dropped, 1, 'the first commit response was genuinely swallowed after the server answered');
    assert.equal(counter.calls, 1);
    assert.equal(await Fixture.countDocuments({ ownerId: actorId, mutationKey: key }), 1);
    assert.equal(await AuditLog.countDocuments({ actorUserId: actorId, eventType: 'security.audit_log.read' }), 1);
  });
});

test('wire fault: repeated lost commit responses are retried by the driver without replaying the callback or duplicating the commit', async () => {
  await withScenario(6, async ({ proxy, actorId, sessionId }) => {
    const counter = { calls: 0 };
    const key = crypto.randomUUID();
    const outcome = await run(actorId, sessionId, key, counter);
    assert.deepEqual(outcome, { winner: true });
    assert.equal(proxy.state.dropped, 6, 'six commit responses were genuinely swallowed after the server answered');
    assert.equal(proxy.state.commitsSeen, 7, 'the driver retried the commit; the seventh reply was delivered');
    assert.equal(counter.calls, 1, 'the business callback is not replayed');
    assert.equal(await Fixture.countDocuments({ ownerId: actorId, mutationKey: key }), 1);
    assert.equal(await AuditLog.countDocuments({ actorUserId: actorId, eventType: 'security.audit_log.read' }), 1);
  });
});

// NOT wire-tested here: a loss that outlasts the driver's 120 s withTransaction
// retry limit, which then surfaces AUDIT_TXN_INDETERMINATE. That branch is covered
// only by the wrapper-injected test in staff-audit1-s1-transaction-mongo.test.js.
