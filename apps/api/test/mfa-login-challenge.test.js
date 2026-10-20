'use strict';
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:28119/not-connected';
process.env.JWT_ACCESS_SECRET = 'synthetic-mfa-route-access-secret-00000001';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const auth = require('../src/modules/auth/auth.service');
const users = require('../src/modules/users/user.service');
const userRepository = require('../src/modules/users/user.repository');
const User = require('../src/modules/users/user.model');
const sessions = require('../src/modules/sessions/session.service');
const google = require('../src/modules/auth/providers/google.provider');
const social = require('../src/modules/auth/social-auth-challenge.service');
const router = require('../src/modules/auth/auth.routes');
const context = { ip: '127.0.0.1', clientFamily: 'mobile' };
const userId = '507f1f77bcf86cd799439011';
const challenge = { mfaRequired: true, challengeId: `synthetic-v1~${'a'.repeat(64)}`, expiresAt: '2026-10-18T00:05:00.000Z' };
const user = () => ({ _id: userId, name: 'Synthetic User', email: 'synthetic@example.com', role: 'user', status: 'active', emailVerified: true,
  passwordHash: 'verified-hash', sessionGeneration: 4, mfa: { factorVersion: 2, state: 'enabled' } });
function app() {
  const value = express(); value.use(express.json()); value.use('/auth', router);
  value.use((error, req, res, next) => { res.status(error.statusCode ?? 500).json({ error: { code: error.code } }); });
  return value;
}
function forbidLegacySessions(t) {
  t.mock.method(sessions, 'createSession', async () => { throw new Error('legacy session must not be created'); });
  t.mock.method(users, 'completePasswordLogin', async () => { throw new Error('must not reactivate before MFA'); });
  t.mock.method(users, 'completeSocialLogin', async () => { throw new Error('must not reactivate before MFA'); });
}

test('password login gates enrolled users before legacy session or deactivated reactivation', async (t) => {
  const current = user(); current.deactivatedAt = new Date('2026-10-17T00:00:00.000Z');
  t.mock.method(users, 'verifyCredentials', async () => current); forbidLegacySessions(t);
  let captured;
  t.mock.method(auth, 'issueMfaLoginChallenge', async (primary, client) => { captured = { primary, client }; return challenge; });
  assert.deepEqual(await auth.login({ email: current.email, password: 'synthetic-verified' }, context), challenge);
  assert.equal(captured.primary.passwordHash, 'verified-hash'); assert.equal(captured.primary.expectedGeneration, 4);
  assert.equal(captured.primary.deactivatedAt, current.deactivatedAt); assert.deepEqual(captured.client, context);
  assert.equal(current.sessionGeneration, 4);
});

test('Google verified identity and nonce consumption precede factor gate; factor selection is explicit', async (t) => {
  const order = [];
  t.mock.method(google, 'verifyGoogleIdToken', async () => { order.push('google'); return {
    provider: 'google', subject: 'verified-subject', verifiedNonce: 'verified-nonce', email: 'synthetic@example.com', emailVerified: true,
  }; });
  t.mock.method(social, 'consumeChallenge', async () => { order.push('nonce'); });
  t.mock.method(users, 'getUserByAuthIdentity', async (provider, subject, options) => {
    assert.deepEqual(options, { includeMfa: true }); order.push('user'); return user();
  });
  forbidLegacySessions(t);
  t.mock.method(auth, 'issueMfaLoginChallenge', async (primary) => {
    order.push('mfa'); assert.equal(primary.method, 'google'); assert.equal(primary.subject, 'verified-subject'); return challenge;
  });
  assert.deepEqual(await auth.googleLogin({ idToken: 'synthetic-id-token', challengeId: userId }, context), challenge);
  assert.deepEqual(order, ['google', 'nonce', 'user', 'mfa']);
});

test('enrolled primary never falls through when coordinator state changed or key resolver is unavailable', async (t) => {
  t.mock.method(users, 'verifyCredentials', async () => user()); forbidLegacySessions(t);
  await assert.rejects(auth.login({ email: 'synthetic@example.com', password: 'synthetic' }, context), { code: 'MFA_SECURITY_STORE_UNAVAILABLE' });
  t.mock.method(auth, 'issueMfaLoginChallenge', async () => null);
  await assert.rejects(auth.login({ email: 'synthetic@example.com', password: 'synthetic' }, context), { code: 'MFA_STATE_CHANGED' });
});

test('malformed factor state and suspended accounts never reach primary factor gate or full session', async (t) => {
  forbidLegacySessions(t);
  let current = user(); delete current.mfa.state; current.mfa.totp = { ciphertext: 'invalid' };
  t.mock.method(users, 'verifyCredentials', async () => current);
  let gates = 0; t.mock.method(auth, 'issueMfaLoginChallenge', async () => { gates++; return challenge; });
  await assert.rejects(auth.login({ email: current.email, password: 'synthetic' }, context), { code: 'MFA_STATE_CHANGED' });
  current = { ...user(), status: 'suspended' };
  await assert.rejects(auth.login({ email: current.email, password: 'synthetic' }, context), { code: 'AUTH_ACCOUNT_SUSPENDED' });
  assert.equal(gates, 0);
});

test('only primary password and explicitly opted-in Google lookups select factor state', (t) => {
  const selections = [];
  const query = { select(value) { selections.push(value); return this; } };
  t.mock.method(User, 'findOne', () => query);
  assert.equal(userRepository.findByEmailWithPassword('synthetic@example.com'), query);
  assert.equal(userRepository.findByAuthIdentity('google', 'subject'), query);
  assert.deepEqual(selections, ['+passwordHash +mfa']);
  assert.equal(userRepository.findByAuthIdentity('google', 'subject', { includeMfa: true }), query);
  assert.deepEqual(selections, ['+passwordHash +mfa', '+mfa']);
});

test('password and Google controllers return202allowlisted challenge with no credential/user data', async (t) => {
  await router.authRateLimiter.resetKey('127.0.0.1');
  const response = { ...challenge, user: user(), accessToken: 'must-not-leak', refreshToken: 'must-not-leak' };
  t.mock.method(auth, 'login', async (body, client) => { assert.equal(client.clientFamily, 'admin'); return response; });
  t.mock.method(auth, 'googleLogin', async () => response);
  const server = app();
  for (const [path, body] of [['/auth/login', { email: 'synthetic@example.com', password: 'SyntheticPassword1!' }],
    ['/auth/social/google', { idToken: 'synthetic-id-token', challengeId: userId }]]) {
    const result = await request(server).post(path).set('X-WeCooked-Client', 'admin').send(body);
    assert.equal(result.status, 202); assert.equal(result.headers['cache-control'], 'no-store');
    assert.deepEqual(result.body.data, challenge);
  }
});

test('verification endpoint is strict, no-store, binds family and accepts bounded bad proofs for counting', async (t) => {
  let received;
  t.mock.method(auth, 'verifyMfaLoginChallenge', async (client, id, factor) => {
    received = { client, id, factor };
    return { user: { id: userId }, accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh',
      mfaAuthenticated: true, primaryAuthenticatedAt: '2026-10-18T00:00:00.000Z' };
  });
  const server = app();
  const body = { challengeId: challenge.challengeId, factor: 'totp', code: 'invalid' };
  const good = await request(server).post('/auth/mfa/challenges/verify').send(body);
  assert.equal(good.status, 200); assert.equal(good.headers['cache-control'], 'no-store');
  assert.equal(received.client.clientFamily, 'mobile'); assert.equal(received.id, challenge.challengeId);
  assert.deepEqual(received.factor, { type: 'totp', code: 'invalid' });
  for (const bad of [{ ...body, userId }, { ...body, factor: 'email' }, { ...body, code: 'x'.repeat(65) },
    { ...body, challengeId: { $ne: null } }, { ...body, challengeId: 'x'.repeat(195) }]) {
    const result = await request(server).post('/auth/mfa/challenges/verify').send(bad);
    assert.equal(result.status, 400); assert.equal(result.headers['cache-control'], 'no-store');
  }
  const family = await request(server).post('/auth/mfa/challenges/verify').set('X-WeCooked-Client', 'bypass').send(body);
  assert.equal(family.status, 400);
});

test('verification quota response supplies Retry-After and no-store', async (t) => {
  t.mock.method(auth, 'verifyMfaLoginChallenge', async () => { throw Object.assign(new Error('safe denial'), {
    code: 'MFA_RATE_LIMITED', statusCode: 429,
  }); });
  const result = await request(app()).post('/auth/mfa/challenges/verify').send({ challengeId: 'synthetic', factor: 'recovery', code: 'invalid' });
  assert.equal(result.status, 429); assert.equal(result.headers['retry-after'], '900');
  assert.equal(result.headers['cache-control'], 'no-store');
});

test('definitive MFA verification rejections audit auth.login.failed; quota and outage do not', async (t) => {
  const audit = require('../src/modules/audit/audit.service');
  const events = [];
  t.mock.method(audit, 'insertV2', async (event) => { events.push(event); });
  const server = app();
  const body = { challengeId: challenge.challengeId, factor: 'totp', code: 'invalid' };
  const cases = [['MFA_CHALLENGE_INVALID', 401, true], ['MFA_CHALLENGE_EXPIRED', 410, true],
    ['MFA_INVALID_PROOF', 401, true], ['MFA_RATE_LIMITED', 429, false], ['MFA_SECURITY_STORE_UNAVAILABLE', 503, false]];
  for (const [code, statusCode, audited] of cases) {
    const mock = t.mock.method(auth, 'verifyMfaLoginChallenge', async () => { throw Object.assign(new Error('safe denial'), { code, statusCode }); });
    events.length = 0;
    const result = await request(server).post('/auth/mfa/challenges/verify').send(body);
    assert.equal(result.status, statusCode);
    assert.equal(events.length, audited ? 1 : 0, code);
    if (audited) {
      assert.equal(events[0].eventType, 'auth.login.failed'); assert.equal(events[0].actorKind, 'anonymous');
      assert.equal(events[0].outcome, 'denied'); assert.ok(!JSON.stringify(events[0]).includes(challenge.challengeId));
    }
    mock.mock.restore();
  }
});

test('password and Google challenge-issuance quotas both expose bounded Retry-After', async (t) => {
  await router.authRateLimiter.resetKey('127.0.0.1');
  const limited = async () => { throw Object.assign(new Error('safe quota denial'), { code: 'MFA_RATE_LIMITED', statusCode: 429 }); };
  t.mock.method(auth, 'login', limited); t.mock.method(auth, 'googleLogin', limited);
  const server = app();
  for (const [path, body] of [['/auth/login', { email: 'synthetic@example.com', password: 'SyntheticPassword1!' }],
    ['/auth/social/google', { idToken: 'synthetic-id-token', challengeId: userId }]]) {
    const result = await request(server).post(path).send(body);
    assert.equal(result.status, 429); assert.equal(result.headers['retry-after'], '900');
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.deepEqual(result.body, { error: { code: 'MFA_RATE_LIMITED' } });
  }
});

const managementCases = [
  ['post', '/auth/mfa/enrollment', 'startMfaEnrollment', {}, 'provisioning'],
  ['post', '/auth/mfa/enrollment/confirm', 'confirmMfaEnrollment', { enrollmentId: 'synthetic-token', code: 'invalid' }, 'confirmation'],
  ['post', '/auth/mfa/replacement', 'startMfaReplacement', { currentFactor: { type: 'recovery', code: 'invalid' } }, 'provisioning'],
  ['post', '/auth/mfa/replacement/confirm', 'confirmMfaReplacement', { replacementId: 'synthetic-token', newCode: 'invalid' }, 'confirmation'],
  ['delete', '/auth/mfa/factor', 'disableMfaFactor', { currentFactor: { type: 'totp', code: 'invalid' } }, 'disabled'],
  ['post', '/auth/mfa/recovery-codes/regenerate', 'regenerateMfaRecoveryCodes', { currentFactor: { type: 'recovery', code: 'invalid' } }, 'codes'],
];
function managementSession(t, { generation = 4, revoked = false } = {}) {
  const sessionId = '507f191e810c19729de860ea';
  t.mock.method(sessions, 'getActiveSessionById', async () => revoked ? null : ({ _id: sessionId, userId, securityGeneration: generation }));
  t.mock.method(users, 'getUserById', async () => user());
  const { signAccessToken } = require('../src/shared/security/access-token');
  return `Bearer ${signAccessToken({ userId, role: 'user', sessionId })}`;
}

test('all six management routes require authenticated current-generation sessions and keep denials no-store', async (t) => {
  const header = managementSession(t, { generation: 3 });
  const server = app();
  for (const [method, path, action, body] of managementCases) {
    let calls = 0; t.mock.method(auth, action, async () => { calls++; throw new Error('must not call'); });
    const missing = await request(server)[method](path).send(body);
    assert.equal(missing.status, 401); assert.equal(missing.headers['cache-control'], 'no-store');
    const stale = await request(server)[method](path).set('Authorization', header).send(body);
    assert.equal(stale.status, 401); assert.equal(stale.body.error.code, 'AUTH_SESSION_INVALID');
    assert.equal(stale.headers['cache-control'], 'no-store'); assert.equal(calls, 0);
  }
});

test('management routes bind owner/session from authentication and allowlist one-time response fields', async (t) => {
  const header = managementSession(t);
  const server = app();
  const responses = {
    provisioning: { enrollmentId: 'synthetic-enrollment', replacementId: 'synthetic-replacement', expiresAt: '2026-10-18T00:05:00.000Z',
      totp: { secret: 'SYNTHETIC', provisioningUri: 'otpauth://totp/synthetic', ciphertext: 'must-not-leak' } },
    confirmation: { enabled: true, factorVersion: 2, sessionInvalidated: true, recoveryCodes: Array(10).fill('synthetic-code'), recoveryCodesDisplayRequired: true },
    codes: { sessionInvalidated: true, recoveryCodes: Array(10).fill('synthetic-code'), recoveryCodesDisplayRequired: true },
    disabled: { enabled: false, sessionInvalidated: true },
  };
  for (const [method, path, action, body, kind] of managementCases) {
    let args;
    t.mock.method(auth, action, async (...values) => { args = values; return { ...responses[kind], accessToken: 'must-not-leak',
      refreshToken: 'must-not-leak', mfa: { ciphertext: 'must-not-leak' }, userId: 'must-not-leak' }; });
    const result = await request(server)[method](path).set('Authorization', header).send(body);
    assert.equal(result.status, 200, path); assert.equal(result.headers['cache-control'], 'no-store');
    assert.equal(args[0].userId, userId); assert.equal(args[0].sessionId, '507f191e810c19729de860ea'); assert.ok(args[0].ip);
    assert.ok(!JSON.stringify(result.body).includes('must-not-leak'));
    if (kind === 'provisioning') {
      assert.equal(result.body.data[path.endsWith('/enrollment') ? 'enrollmentId' : 'replacementId'],
        path.endsWith('/enrollment') ? 'synthetic-enrollment' : 'synthetic-replacement');
      assert.deepEqual(Object.keys(result.body.data).sort(), [path.endsWith('/enrollment') ? 'enrollmentId' : 'replacementId', 'expiresAt', 'totp'].sort());
    } else assert.deepEqual(result.body.data, responses[kind]);
    if (body.currentFactor) assert.deepEqual(args[1], body.currentFactor);
    if (body.enrollmentId) assert.deepEqual(args.slice(1), [body.enrollmentId, body.code]);
    if (body.replacementId) assert.deepEqual(args.slice(1), [body.replacementId, body.newCode]);
  }
});

test('management schemas reject caller identities, unsupported proof and nested unknown fields before services', async (t) => {
  const header = managementSession(t), server = app();
  for (const [method, path, action, body] of managementCases) {
    let calls = 0; t.mock.method(auth, action, async () => { calls++; return {}; });
    for (const injected of ['userId', 'sessionId', 'factorVersion', 'sessionGeneration', 'primaryAuthenticatedAt']) {
      const result = await request(server)[method](path).set('Authorization', header).send({ ...body, [injected]: 'forbidden' });
      assert.equal(result.status, 400, path); assert.equal(result.headers['cache-control'], 'no-store');
    }
    if (body.currentFactor) {
      for (const currentFactor of [{ type: 'email', code: 'invalid' }, { type: 'totp', code: 'x'.repeat(65) },
        { type: 'recovery', code: 'invalid', userId }]) {
        const result = await request(server)[method](path).set('Authorization', header).send({ currentFactor });
        assert.equal(result.status, 400);
      }
    }
    assert.equal(calls, 0);
  }
});

test('all management quota denials carry Retry-After and all unconfigured runtime facades fail closed', async (t) => {
  for (const [, , action, body] of managementCases) {
    await assert.rejects(async () => auth[action]({ userId, sessionId: userId, ip: '127.0.0.1' }, body.currentFactor ?? 'synthetic', 'invalid'),
      { code: 'MFA_SECURITY_STORE_UNAVAILABLE' });
  }
  const header = managementSession(t), server = app();
  for (const [method, path, action, body] of managementCases) {
    t.mock.method(auth, action, async () => { throw Object.assign(new Error('safe denial'), { code: 'MFA_RATE_LIMITED', statusCode: 429 }); });
    const result = await request(server)[method](path).set('Authorization', header).send(body);
    assert.equal(result.status, 429); assert.equal(result.headers['retry-after'], '900');
    assert.equal(result.headers['cache-control'], 'no-store');
  }
});
