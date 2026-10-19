'use strict';

// Opt-in end-to-end proof over HTTP against the isolated loopback replica set
// (see docs/runbooks/LIVE-MONGO-TESTS.md): a covered Admin action persists a
// signed audit row and an Admin can retrieve it through the real read API.
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'staff-audit1-s1-mongo-test-secret-at-least-32-chars';
if (process.env.STAFF_AUDIT1_S1_MONGO_QA !== '1') {
  require('node:test')('STAFF-AUDIT1 HTTP end-to-end proof', {
    skip: 'Explicit STAFF_AUDIT1_S1_MONGO_QA=1 and the loopback replica-set URI are required',
  }, () => {});
  return;
}
const { isolatedTarget } = require('./helpers/staff-audit1-s1-mongo-target');
process.env.MONGODB_URI = isolatedTarget();

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const request = require('supertest');
const { createApp } = require('../src/app');
const User = require('../src/modules/users/user.model');
const Session = require('../src/modules/sessions/session.model');
const AuditLog = require('../src/modules/audit/audit-log.model');
const auditService = require('../src/modules/audit/audit.service');
const { signAccessToken } = require('../src/shared/security/access-token');

async function provision(role) {
  const userId = new mongoose.Types.ObjectId();
  const sessionId = new mongoose.Types.ObjectId();
  await User.create({ _id: userId, name: `E2E ${role}`, email: `e2e-${userId}@example.invalid`,
    passwordHash: 'test-only-hash', role, status: 'active', sessionGeneration: 0 });
  await Session.create({ _id: sessionId, userId, refreshTokenHash: crypto.randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + 3600e3), securityGeneration: 0 });
  return { userId, sessionId, token: signAccessToken({ userId: String(userId), role, sessionId: String(sessionId) }) };
}

test('Admin suspends a user, the signed audit row persists, and the Admin reads it back', async () => {
  await mongoose.connect(isolatedTarget(), { autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const app = createApp();
  const admin = await provision('admin');
  const target = await provision('user');
  const plain = await provision('user');
  const auth = (p) => ({ Authorization: `Bearer ${p.token}` });
  try {
    await AuditLog.createIndexes();
    const patch = await request(app).patch(`/api/v1/users/${target.userId}`).set(auth(admin)).send({ status: 'suspended' });
    assert.equal(patch.status, 200);

    const stored = await AuditLog.find({ eventType: 'admin.user.status_changed', targetId: target.userId }).lean();
    assert.equal(stored.length, 1);
    assert.equal(String(stored[0].actorUserId), String(admin.userId));
    assert.equal(stored[0].outcome, 'success');
    assert.deepEqual(stored[0].metadata, { fromStatus: 'active', toStatus: 'suspended' });
    assert.equal(auditService.verifyV2(stored[0]), true);
    assert.equal(JSON.stringify(stored[0]).includes('passwordHash'), false);

    const list = await request(app).get('/api/v1/admin/audit-logs')
      .query({ eventType: 'admin.user.status_changed', actorUserId: String(admin.userId), outcome: 'success' })
      .set(auth(admin));
    assert.equal(list.status, 200);
    assert.equal(list.body.data.auditLogs.length, 1);
    const row = list.body.data.auditLogs[0];
    assert.equal(row.eventType, 'admin.user.status_changed');
    assert.equal(row.targetId, String(target.userId));
    assert.equal(row.actorUserId, String(admin.userId));
    assert.equal(row.integrityStatus, 'verified');
    assert.deepEqual(list.body.data.pagination, { limit: 20, hasMore: false, nextCursor: null });

    // The read itself is audited, and newest rows come first.
    // Scoped to this test's Admin so rows left by other suites (other signing keys) cannot interfere.
    const own = { actorUserId: String(admin.userId) };
    const reads = await request(app).get('/api/v1/admin/audit-logs').query({ ...own, limit: 1 }).set(auth(admin));
    assert.equal(reads.status, 200);
    assert.equal(reads.body.data.auditLogs[0].eventType, 'security.audit_log.read');
    assert.equal(reads.body.data.pagination.hasMore, true);
    const page2 = await request(app).get('/api/v1/admin/audit-logs')
      .query({ ...own, limit: 1, cursor: reads.body.data.pagination.nextCursor }).set(auth(admin));
    assert.equal(page2.status, 200);
    assert.equal(page2.body.data.auditLogs.length, 1);
    assert.notEqual(page2.body.data.auditLogs[0].id, reads.body.data.auditLogs[0].id);

    // Server-side authorization: a plain user is denied, sees no data, and the denial is recorded.
    const denied = await request(app).get('/api/v1/admin/audit-logs').set(auth(plain));
    assert.equal(denied.status, 403);
    assert.equal(denied.body.data, undefined);
    const denials = await AuditLog.find({ eventType: 'security.authorization.denied', actorUserId: plain.userId }).lean();
    assert.equal(denials.length, 1);
    assert.equal(denials[0].reasonCode, 'CAPABILITY_DENIED');

    // No edit/delete surface and no unauthenticated access.
    for (const method of ['post', 'put', 'patch', 'delete']) {
      assert.equal((await request(app)[method](`/api/v1/admin/audit-logs`).set(auth(admin)).send({})).status, 404);
    }
    assert.equal((await request(app).get('/api/v1/admin/audit-logs')).status, 401);
  } finally {
    const ids = [admin, target, plain].map((p) => p.userId);
    await AuditLog.deleteMany({ $or: [{ actorUserId: { $in: ids } }, { targetId: { $in: ids } }] });
    await Session.deleteMany({ userId: { $in: ids } });
    await User.deleteMany({ _id: { $in: ids } });
    await mongoose.disconnect();
  }
});
