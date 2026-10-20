import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root: adminRoot, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});
const auth = await server.ssrLoadModule('/src/backendAuth.js');
const screens = await server.ssrLoadModule('/src/StaffPortalScreens.jsx');
test.after(async () => { await server.close(); });

const realFetch = global.fetch;
test.afterEach(() => { global.fetch = realFetch; auth.cancelMfaChallenge(); });

function reply(status, body) {
  return async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
}
function stub(...responses) {
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return next(url, init);
  };
  return calls;
}
const challengeData = { mfaRequired: true, challengeId: 'opaque-challenge-id', expiresAt: '2030-01-01T00:00:00.000Z' };
const session = { success: true, data: { mfaAuthenticated: true, accessToken: 'access-jwt', refreshToken: 'refresh-jwt', user: { id: 'u1', role: 'admin' } } };
const invalid = { success: false, error: { code: 'MFA_INVALID_PROOF', message: 'That code was not accepted.' } };

test('a challenge response exposes no opaque id and starts a pending challenge; verification posts it unauthenticated and stores tokens only on mfaAuthenticated success', async () => {
  const result = auth.__test.acceptPrimaryLoginResponse(challengeData);
  assert.equal(result.mfaRequired, true);
  assert.equal(JSON.stringify(result).includes('opaque-challenge-id'), false);
  assert.equal(auth.getPendingMfaChallenge().mfaRequired, true);
  const calls = stub(reply(200, session));
  const user = await auth.verifyMfaChallenge({ factor: 'totp', code: '123456' });
  assert.equal(user.id, 'u1');
  assert.equal(auth.getPendingMfaChallenge(), null);
  assert.deepEqual(JSON.parse(calls[0].init.body), { challengeId: 'opaque-challenge-id', factor: 'totp', code: '123456' });
  assert.equal(calls[0].init.headers.Authorization, undefined);
  assert.ok(calls[0].url.endsWith('/auth/mfa/challenges/verify'));
});

test('a malformed or credential-bearing challenge is rejected and leaves no pending challenge', () => {
  for (const bad of [
    { mfaRequired: true },
    { mfaRequired: true, challengeId: '', expiresAt: '2030-01-01T00:00:00Z' },
    { mfaRequired: true, challengeId: 'x'.repeat(195), expiresAt: '2030-01-01T00:00:00Z' },
    { mfaRequired: true, challengeId: 'ok', expiresAt: 'nope' },
    { mfaRequired: true, challengeId: 'ok', expiresAt: '2030-01-01T00:00:00Z', accessToken: 'leak' },
    { mfaRequired: true, challengeId: 'ok', expiresAt: '2030-01-01T00:00:00Z', user: {} },
  ]) {
    assert.throws(() => auth.__test.acceptPrimaryLoginResponse(bad), (e) => e.code === 'MFA_CHALLENGE_INVALID');
    assert.equal(auth.getPendingMfaChallenge(), null);
  }
});

test('five invalid proofs exhaust the challenge locally and no sixth request is sent', async () => {
  auth.__test.acceptPrimaryLoginResponse(challengeData);
  const calls = stub(...Array.from({ length: 5 }, () => reply(401, invalid)));
  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(auth.verifyMfaChallenge({ factor: 'totp', code: '000000' }), (e) => e.code === 'MFA_INVALID_PROOF');
  }
  assert.equal(auth.getPendingMfaChallenge().exhausted, true);
  await assert.rejects(auth.verifyMfaChallenge({ factor: 'totp', code: '000000' }), (e) => e.code === 'MFA_ATTEMPTS_EXHAUSTED');
  assert.equal(calls.length, 5);
});

test('an expired local window refuses to send and clears the challenge', async () => {
  auth.__test.acceptPrimaryLoginResponse(challengeData);
  const realNow = Date.now;
  Date.now = () => realNow() + 5 * 60 * 1000 + 1;
  try {
    const calls = stub();
    await assert.rejects(auth.verifyMfaChallenge({ factor: 'recovery', code: 'abc' }), (e) => e.code === 'MFA_CHALLENGE_EXPIRED');
    assert.equal(calls.length, 0);
    assert.equal(auth.getPendingMfaChallenge(), null);
  } finally { Date.now = realNow; }
});

test('server errors, network loss and terminal codes clear the challenge so a proof is never silently resent', async () => {
  for (const response of [
    reply(503, { success: false, error: { code: 'MFA_COMMIT_UNKNOWN', message: 'Outcome unknown.' } }),
    reply(410, { success: false, error: { code: 'MFA_CHALLENGE_EXPIRED', message: 'Expired.' } }),
    reply(409, { success: false, error: { code: 'MFA_STATE_CHANGED', message: 'Changed.' } }),
    async () => { throw new TypeError('network'); },
  ]) {
    auth.__test.acceptPrimaryLoginResponse(challengeData);
    stub(response);
    await assert.rejects(auth.verifyMfaChallenge({ factor: 'totp', code: '123456' }));
    assert.equal(auth.getPendingMfaChallenge(), null);
  }
});

test('an authenticated-looking response without mfaAuthenticated and both tokens is refused', async () => {
  for (const data of [
    { accessToken: 'a', refreshToken: 'r', user: {} },
    { mfaAuthenticated: true, accessToken: 'a', user: {} },
    { mfaRequired: true, mfaAuthenticated: true, accessToken: 'a', refreshToken: 'r' },
  ]) {
    auth.__test.acceptPrimaryLoginResponse(challengeData);
    stub(reply(200, { success: true, data }));
    await assert.rejects(auth.verifyMfaChallenge({ factor: 'totp', code: '123456' }), (e) => e.code === 'AUTH_RESPONSE_INVALID');
    assert.equal(auth.getPendingMfaChallenge(), null);
  }
});

test('a second verification while one is running is refused without a second request', async () => {
  auth.__test.acceptPrimaryLoginResponse(challengeData);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = stub(async () => { await gate; return { ok: true, status: 200, json: async () => session }; });
  const first = auth.verifyMfaChallenge({ factor: 'totp', code: '111111' });
  await assert.rejects(auth.verifyMfaChallenge({ factor: 'totp', code: '111111' }), (e) => e.code === 'MFA_IN_PROGRESS');
  release();
  await first;
  assert.equal(calls.length, 1);
});

test('the sign-in screen shows no challenge field until a login reports mfaRequired', () => {
  const html = renderToStaticMarkup(React.createElement(screens.StaffPortalAuthScreen, {
    onSignIn: async () => true, onVerifyMfa: async () => {}, onRegisterAndApply: async () => {}, onForgotPassword: async () => {},
  }));
  assert.equal(html.includes('staff-mfa-code'), false);
  assert.equal(html.includes('Start my shift'), true);
});

test('Admin sends the admin client family on login and verification requests', async () => {
  const calls = stub(reply(200, session));
  auth.__test.acceptPrimaryLoginResponse(challengeData);
  await auth.verifyMfaChallenge({ factor: 'totp', code: '123456' });
  assert.equal(calls[0].init.headers['X-WeCooked-Client'], 'admin');
});

test('a normal login response must carry both tokens and a user, otherwise it fails closed', () => {
  for (const bad of [{}, { mfaRequired: 'true' }, { accessToken: 'a', refreshToken: 'r' }, { accessToken: '', refreshToken: 'r', user: {} },
    { accessToken: 'a', refreshToken: 'r', user: 'x' }, null]) {
    assert.throws(() => auth.__test.acceptPrimaryLoginResponse(bad), (e) => e.code === 'AUTH_RESPONSE_INVALID');
    assert.equal(auth.getPendingMfaChallenge(), null);
  }
});

test('a cancelled verification does not clear the verifying flag of a newer one', async () => {
  auth.__test.acceptPrimaryLoginResponse(challengeData);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  stub(async () => { await gate; return { ok: true, status: 200, json: async () => session }; });
  const old = auth.verifyMfaChallenge({ factor: 'totp', code: '111111' });
  auth.cancelMfaChallenge();
  auth.__test.acceptPrimaryLoginResponse(challengeData);
  const calls = stub(async () => { await new Promise(() => {}); });
  const fresh = auth.verifyMfaChallenge({ factor: 'totp', code: '222222' });
  release();
  await assert.rejects(old);
  await assert.rejects(auth.verifyMfaChallenge({ factor: 'totp', code: '333333' }), (e) => e.code === 'MFA_IN_PROGRESS');
  assert.equal(calls.length, 1);
  void fresh;
});
