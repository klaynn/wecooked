process.env.NODE_ENV = 'test';
process.env.PORT = '4028';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createApp } = require('../src/app');
const userRepository = require('../src/modules/users/user.repository');
const sessionRepository = require('../src/modules/sessions/session.repository');
const recipeService = require('../src/modules/recipes/recipe.service');
const auditService = require('../src/modules/audit/audit.service');
const userService = require('../src/modules/users/user.service');
const { signAccessToken } = require('../src/shared/security/access-token');
const { evaluateStaffSession, shouldTouch } = require('../src/modules/sessions/staff-session-policy');

const app = createApp();
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const ID = { user: '507f1f77bcf86cd799439003', moderator: '507f1f77bcf86cd799439001', admin: '507f1f77bcf86cd799439005' };
const SESSION_ID = '507f1f77bcf86cd799439010';

const ago = (ms) => new Date(Date.now() - ms);

function signIn(t, role, sessionFields) {
  const calls = { revoked: 0, touched: 0, audit: [] };
  t.mock.method(sessionRepository, 'findActiveById', async () => ({ _id: SESSION_ID, userId: ID[role], revokedAt: null, ...sessionFields }));
  t.mock.method(sessionRepository, 'revokeById', async () => { calls.revoked += 1; return {}; });
  t.mock.method(sessionRepository, 'touchLastUsed', async () => { calls.touched += 1; return {}; });
  t.mock.method(auditService, 'insertV2', async (event) => { calls.audit.push(event); });
  t.mock.method(userRepository, 'findById', async () => ({ _id: ID[role], role, status: 'active' }));
  t.mock.method(userService, 'getPublicUsersByIds', async () => []);
  t.mock.method(recipeService, 'listRecipes', async () => ({ items: [], total: 0 }));
  const token = signAccessToken({ userId: ID[role], role, sessionId: SESSION_ID });
  return { calls, get: () => request(app).get('/api/v1/recipes').set('Authorization', `Bearer ${token}`) };
}

test('policy: members are never timed out', () => {
  const session = { createdAt: ago(40 * HOUR), lastUsedAt: ago(10 * HOUR) };
  assert.equal(evaluateStaffSession({ role: 'user', session }), 'ok');
});

test('policy: staff go idle after 30 minutes and expire after 12 hours', () => {
  const base = { createdAt: ago(1 * HOUR) };
  for (const role of ['moderator', 'admin']) {
    assert.equal(evaluateStaffSession({ role, session: { ...base, lastUsedAt: ago(29 * MIN) } }), 'ok');
    assert.equal(evaluateStaffSession({ role, session: { ...base, lastUsedAt: ago(31 * MIN) } }), 'idle');
    assert.equal(evaluateStaffSession({ role, session: { createdAt: ago(13 * HOUR), lastUsedAt: ago(1 * MIN) } }), 'expired');
    assert.equal(evaluateStaffSession({ role, session: { primaryAuthenticatedAt: ago(13 * HOUR), createdAt: ago(1 * HOUR), lastUsedAt: ago(1 * MIN) } }), 'expired');
  }
});

test('policy: a record without timestamps is left to normal expiry, and never touched', () => {
  assert.equal(evaluateStaffSession({ role: 'admin', session: {} }), 'ok');
  assert.equal(shouldTouch({}), false);
  assert.equal(shouldTouch({ createdAt: ago(5 * MIN), lastUsedAt: ago(10 * 1000) }), false);
  assert.equal(shouldTouch({ createdAt: ago(5 * MIN), lastUsedAt: ago(2 * MIN) }), true);
});

for (const role of ['moderator', 'admin']) {
  test(`${role} idle for 31 minutes is signed out, revoked and audited`, async (t) => {
    const s = signIn(t, role, { createdAt: ago(2 * HOUR), lastUsedAt: ago(31 * MIN) });
    const res = await s.get();
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'AUTH_SESSION_INVALID');
    assert.equal(s.calls.revoked, 1);
    assert.equal(s.calls.audit[0]?.eventType, 'session.revoked');
  });

  test(`${role} active within the window stays signed in and the activity is stamped`, async (t) => {
    const s = signIn(t, role, { createdAt: ago(2 * HOUR), lastUsedAt: ago(5 * MIN) });
    const res = await s.get().set('X-WeCooked-Client', 'admin');
    assert.equal(res.status, 200);
    assert.equal(s.calls.revoked, 0);
    assert.equal(s.calls.touched, 1);
  });

  test(`${role} past the 12 hour cap is signed out even when active`, async (t) => {
    const s = signIn(t, role, { createdAt: ago(13 * HOUR), lastUsedAt: ago(1 * MIN) });
    const res = await s.get();
    assert.equal(res.status, 401);
    assert.equal(s.calls.revoked, 1);
  });
}

test('a member idle for days keeps working and is never stamped', async (t) => {
  const s = signIn(t, 'user', { createdAt: ago(40 * HOUR), lastUsedAt: ago(30 * HOUR) });
  const res = await s.get();
  assert.equal(res.status, 200);
  assert.equal(s.calls.revoked, 0);
  assert.equal(s.calls.touched, 0);
});

// The refresh endpoint must not be a way around the idle limit.
test('refresh: an idle staff session cannot be refreshed and is revoked', async (t) => {
  const authService = require('../src/modules/auth/auth.service');
  const sessionService = require('../src/modules/sessions/session.service');
  let rotated = 0; let revoked = 0;
  t.mock.method(sessionService, 'findActiveSessionByRefreshToken', async () => ({
    _id: SESSION_ID, userId: ID.admin, securityGeneration: 0, createdAt: ago(3 * HOUR), lastUsedAt: ago(45 * MIN),
  }));
  t.mock.method(userService, 'getUserById', async () => ({
    _id: ID.admin, role: 'admin', status: 'active', emailVerified: true, sessionGeneration: 0,
  }));
  t.mock.method(sessionService, 'rotateSession', async () => { rotated += 1; return null; });
  t.mock.method(sessionService, 'revokeSession', async () => { revoked += 1; });
  await assert.rejects(() => authService.refresh('raw-refresh-token'), (error) => error.statusCode === 401);
  assert.equal(rotated, 0);
  assert.equal(revoked, 1);
});

test('refresh: a recently active staff session still rotates', async (t) => {
  const authService = require('../src/modules/auth/auth.service');
  const sessionService = require('../src/modules/sessions/session.service');
  let rotated = 0;
  t.mock.method(sessionService, 'findActiveSessionByRefreshToken', async () => ({
    _id: SESSION_ID, userId: ID.admin, securityGeneration: 0, createdAt: ago(3 * HOUR), lastUsedAt: ago(10 * MIN),
  }));
  t.mock.method(userService, 'getUserById', async () => ({
    _id: ID.admin, role: 'admin', status: 'active', emailVerified: true, sessionGeneration: 0,
  }));
  t.mock.method(sessionService, 'rotateSession', async () => { rotated += 1; return null; });
  await assert.rejects(() => authService.refresh('raw-refresh-token')); // rotation mock returns null -> invalid, but it was reached
  assert.equal(rotated, 1);
});

// ---- refresh-token reuse detection (applies to every role) ----
test('refresh reuse: replaying a rotated token after the grace period revokes the live session', async (t) => {
  const authService = require('../src/modules/auth/auth.service');
  const sessionService = require('../src/modules/sessions/session.service');
  let revokedId = null; const audit = [];
  t.mock.method(sessionRepository, 'findActiveByHash', async () => null);
  t.mock.method(sessionRepository, 'findActiveByPreviousHash', async () => ({ _id: SESSION_ID, userId: ID.user, rotatedAt: ago(2 * MIN) }));
  t.mock.method(sessionRepository, 'revokeById', async (id) => { revokedId = String(id); return {}; });
  t.mock.method(userService, 'getUserById', async () => ({ _id: ID.user, role: 'user' }));
  t.mock.method(auditService, 'insertV2', async (event) => { audit.push(event.eventType); });
  await assert.rejects(() => authService.refresh('stolen-old-token'), (e) => e.statusCode === 401);
  assert.equal(revokedId, SESSION_ID);
  assert.deepEqual(audit, ['session.revoked']);
  assert.ok(sessionService.REUSE_GRACE_MS > 0);
});

test('refresh reuse: a retry inside the grace period is rejected without revoking', async (t) => {
  const authService = require('../src/modules/auth/auth.service');
  let revoked = 0;
  t.mock.method(sessionRepository, 'findActiveByHash', async () => null);
  t.mock.method(sessionRepository, 'findActiveByPreviousHash', async () => ({ _id: SESSION_ID, userId: ID.user, rotatedAt: ago(5 * 1000) }));
  t.mock.method(sessionRepository, 'revokeById', async () => { revoked += 1; return {}; });
  await assert.rejects(() => authService.refresh('just-rotated-token'), (e) => e.statusCode === 401);
  assert.equal(revoked, 0);
});

test('refresh reuse: an unknown token is simply rejected', async (t) => {
  const authService = require('../src/modules/auth/auth.service');
  let revoked = 0;
  t.mock.method(sessionRepository, 'findActiveByHash', async () => null);
  t.mock.method(sessionRepository, 'findActiveByPreviousHash', async () => null);
  t.mock.method(sessionRepository, 'revokeById', async () => { revoked += 1; return {}; });
  await assert.rejects(() => authService.refresh('never-issued'), (e) => e.statusCode === 401);
  assert.equal(revoked, 0);
});
