'use strict';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'staff-audit1-s1-mongo-test-secret-at-least-32-chars';
if (process.env.STAFF_AUDIT1_S1_MONGO_QA !== '1') {
  require('node:test')('S1 isolated replica-set transaction proof', {
    skip: 'Explicit STAFF_AUDIT1_S1_MONGO_QA=1 and the loopback replica-set URI are required',
  }, () => {});
  return;
}
const { isolatedTarget, DATABASE } = require('./helpers/staff-audit1-s1-mongo-target');
process.env.MONGODB_URI = isolatedTarget();

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const User = require('../src/modules/users/user.model');
const Session = require('../src/modules/sessions/session.model');
const AuditLog = require('../src/modules/audit/audit-log.model');
const auditService = require('../src/modules/audit/audit.service');
const userService = require('../src/modules/users/user.service');

const fixtureSchema = new mongoose.Schema({ ownerId: { type: mongoose.Schema.Types.ObjectId, required: true },
  mutationKey: { type: String, required: true }, value: { type: Number, required: true } },
{ collection: 'staff_audit1_acceptance_fixtures', versionKey: false });
const Fixture = mongoose.models.StaffAudit1AcceptanceFixture
  || mongoose.model('StaffAudit1AcceptanceFixture', fixtureSchema);

function auditEvent(actorId, sessionId) {
  return { eventType: 'security.audit_log.read', actorKind: 'verified_user',
    actorUserId: actorId, actorRole: 'admin', actorSessionId: sessionId,
    targetType: null, targetId: null, outcome: 'success', reasonCode: null, metadata: {} };
}

async function provisionActor() {
  const actorId = new mongoose.Types.ObjectId();
  const sessionId = new mongoose.Types.ObjectId();
  await User.create({ _id: actorId, name: 'S1 Mongo Acceptance',
    email: `s1-${actorId}@example.invalid`, passwordHash: 'test-only-hash',
    role: 'admin', status: 'active', sessionGeneration: 0 });
  await Session.create({ _id: sessionId, userId: actorId,
    refreshTokenHash: crypto.randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000), securityGeneration: 0 });
  return { actorId, sessionId };
}

async function findAuditRows(actorId) {
  return AuditLog.find({ actorUserId: actorId, eventType: 'security.audit_log.read' }).lean();
}

test('S1 isolated replica-set transaction commits one mutation with one signed audit row', async (t) => {
  const uri = isolatedTarget();
  assert.equal(new URL(uri).pathname.slice(1), DATABASE);
  await mongoose.connect(uri, { autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const { actorId, sessionId } = await provisionActor();
  const mutationKey = crypto.randomUUID();
  t.diagnostic(`isolated Mongo database: ${DATABASE}`);
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.equal(hello.setName, 'wc_acceptance', 'Single-node replica set is required.');
    await Promise.all([User.createIndexes(), Session.createIndexes(), AuditLog.createIndexes(), Fixture.createIndexes()]);
    const outcome = await userService.runPrivilegedAuditTransaction({
      actorUserId: actorId, actorSessionId: sessionId, capability: 'monitoring.read',
      operation: 'AUDIT_LOGS_LIST', event: auditEvent(actorId, sessionId),
      mutate: async (session) => {
        await Fixture.create([{ ownerId: actorId, mutationKey, value: 1 }], { session });
        return { winner: true, value: 1 };
      },
    });
    assert.deepEqual(outcome, { winner: true, value: 1 });
    assert.equal(await Fixture.countDocuments({ ownerId: actorId, mutationKey }), 1);
    const rows = await findAuditRows(actorId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].integrity.version, 1);
    assert.equal(rows[0].integrity.keyId, 'test_v1');
    assert.equal(auditService.verifyV2(rows[0]), true);
  } finally {
    await Promise.all([Fixture.deleteMany({ ownerId: actorId }), AuditLog.deleteMany({ actorUserId: actorId }),
      Session.deleteMany({ userId: actorId }), User.deleteMany({ _id: actorId })]);
    await mongoose.disconnect();
  }
});

test('S1 domain failure aborts the physical mutation and does not leave an audit row', async (t) => {
  const uri = isolatedTarget();
  await mongoose.connect(uri, { autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const { actorId, sessionId } = await provisionActor();
  const mutationKey = crypto.randomUUID();
  try {
    await assert.rejects(userService.runPrivilegedAuditTransaction({
      actorUserId: actorId, actorSessionId: sessionId, capability: 'monitoring.read',
      operation: 'AUDIT_LOGS_LIST', event: auditEvent(actorId, sessionId),
      mutate: async (session) => {
        await Fixture.create([{ ownerId: actorId, mutationKey, value: 1 }], { session });
        throw new Error('injected S1 mutation failure');
      },
    }), { statusCode: 503, code: 'AUDIT_WRITE_UNAVAILABLE' });
    assert.equal(await Fixture.countDocuments({ ownerId: actorId, mutationKey }), 0);
    assert.equal((await findAuditRows(actorId)).length, 0);
  } finally {
    await Promise.all([Fixture.deleteMany({ ownerId: actorId }), AuditLog.deleteMany({ actorUserId: actorId }),
      Session.deleteMany({ userId: actorId }), User.deleteMany({ _id: actorId })]);
    await mongoose.disconnect();
  }
});

test('S1 lost commit acknowledgement remains indeterminate and never replays the callback', async (t) => {
  const uri = isolatedTarget();
  await mongoose.connect(uri, { autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const { actorId, sessionId } = await provisionActor();
  const mutationKey = crypto.randomUUID();
  const originalStartSession = mongoose.startSession.bind(mongoose);
  let injected = false;
  t.mock.method(mongoose, 'startSession', async (...args) => {
    const session = await originalStartSession(...args);
    const commit = session.commitTransaction.bind(session);
    session.commitTransaction = async (...commitArgs) => {
      const result = await commit(...commitArgs);
      if (!injected) {
        injected = true;
        const error = new Error('injected lost acknowledgement after server commit');
        error.addErrorLabel('UnknownTransactionCommitResult');
        throw error;
      }
      return result;
    };
    return session;
  });
  let callbackCalls = 0;
  try {
    await assert.rejects(userService.runPrivilegedAuditTransaction({
      actorUserId: actorId, actorSessionId: sessionId, capability: 'monitoring.read',
      operation: 'AUDIT_LOGS_LIST', event: auditEvent(actorId, sessionId),
      mutate: async (session) => {
        callbackCalls += 1;
        await Fixture.create([{ ownerId: actorId, mutationKey, value: 1 }], { session });
        return { winner: true };
      },
    }), { statusCode: 503, code: 'AUDIT_TXN_INDETERMINATE' });
    assert.equal(injected, true);
    assert.equal(callbackCalls, 1);
    assert.equal(await Fixture.countDocuments({ ownerId: actorId, mutationKey }), 1);
    assert.equal((await findAuditRows(actorId)).length, 1);
  } finally {
    await Promise.all([Fixture.deleteMany({ ownerId: actorId }), AuditLog.deleteMany({ actorUserId: actorId }),
      Session.deleteMany({ userId: actorId }), User.deleteMany({ _id: actorId })]);
    await mongoose.disconnect();
  }
});
