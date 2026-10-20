import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  formatSetupKey,
  isUncertainMfaOutcome,
  mfaEnrollmentMessage,
  mfaGateRequired,
  normalizeMfaCode,
  validateMfaCode,
} from '../src/staffMfa.js';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root: adminRoot, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});
const auth = await server.ssrLoadModule('/src/backendAuth.js');
const screens = await server.ssrLoadModule('/src/StaffMfaScreens.jsx');
const messages = await server.ssrLoadModule('/src/staffErrorMessage.js');
test.after(async () => { await server.close(); });

const realFetch = global.fetch;
test.afterEach(() => { global.fetch = realFetch; });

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
const CODES = Array.from({ length: 10 }, (_, index) => `rc-code-${index}`);
const enrollment = { success: true, data: { enrollmentId: 'enr-1', expiresAt: '2030-01-01T00:00:00.000Z', totp: { secret: 'JBSWY3DPEHPK3PXP', provisioningUri: 'otpauth://x' } } };
const confirmed = { success: true, data: { enabled: true, factorVersion: 1, sessionInvalidated: true, recoveryCodes: CODES, recoveryCodesDisplayRequired: true } };
const session = { accessToken: 'access-jwt', refreshToken: 'refresh-jwt', user: { id: 'u1', role: 'admin' } };

test('codes are accepted with spaces or dashes and must be exactly six digits', () => {
  assert.equal(normalizeMfaCode(' 123 456 '), '123456');
  assert.equal(normalizeMfaCode('123-456'), '123456');
  assert.deepEqual(validateMfaCode('123 456'), []);
  for (const bad of ['', '12345', '1234567', 'abcdef', '12 34 5a']) {
    assert.equal(validateMfaCode(bad).length, 1, bad);
  }
  assert.equal(normalizeMfaCode(undefined), '');
});

test('the setup key is grouped in fours for reading and typing', () => {
  assert.equal(formatSetupKey('JBSWY3DPEHPK3PXP'), 'JBSW Y3DP EHPK 3PXP');
  assert.equal(formatSetupKey('jbsw y3dp'), 'jbsw y3dp');
  assert.equal(formatSetupKey(undefined), '');
});

test('only staff without a factor, when it is required, are gated', () => {
  const staff = (mode, mfa) => ({ mode, mfa });
  assert.equal(mfaGateRequired(staff('admin', { required: true, enabled: false })), true);
  assert.equal(mfaGateRequired(staff('moderator', { required: true, enabled: false })), true);
  assert.equal(mfaGateRequired(staff('admin', { required: true, enabled: true })), false);
  assert.equal(mfaGateRequired(staff('admin', { required: false, enabled: false })), false);
  assert.equal(mfaGateRequired(staff('consumer', { required: true, enabled: false })), false);
  assert.equal(mfaGateRequired({ mode: 'admin' }), false);
  assert.equal(mfaGateRequired(null), false);
});

test('error messages are fixed, safe strings', () => {
  assert.match(mfaEnrollmentMessage({ code: 'MFA_RECENT_AUTH_REQUIRED' }), /sign out and sign in again/);
  assert.match(mfaEnrollmentMessage({ code: 'MFA_INVALID_PROOF' }), /wasn't accepted/);
  assert.match(mfaEnrollmentMessage({ code: 'MFA_RATE_LIMITED' }), /Too many attempts/);
  assert.match(mfaEnrollmentMessage({ code: 'MFA_ALREADY_ENABLED' }), /already on/);
  assert.equal(mfaEnrollmentMessage({ code: 'SOMETHING_ELSE', message: 'secret internals' }, 'Fallback.'), 'Fallback.');
  assert.match(messages.staffErrorMessage({ code: 'x' }), /Something went wrong/);
});

test('network, server and unknown-commit failures are treated as uncertain; a wrong code is not', () => {
  assert.equal(isUncertainMfaOutcome({ isNetworkError: true }), true);
  assert.equal(isUncertainMfaOutcome({ status: 503 }), true);
  assert.equal(isUncertainMfaOutcome({ code: 'MFA_COMMIT_UNKNOWN' }), true);
  assert.equal(isUncertainMfaOutcome({ code: 'MFA_STATE_CHANGED' }), true);
  assert.equal(isUncertainMfaOutcome({ code: 'MFA_INVALID_PROOF', status: 400 }), false);
});

test('starting enrollment posts to the authenticated endpoint and returns only what the screen needs', async () => {
  const calls = stub(reply(200, enrollment));
  const result = await auth.startMfaEnrollment();
  assert.deepEqual(result, { enrollmentId: 'enr-1', expiresAt: '2030-01-01T00:00:00.000Z', setupKey: 'JBSWY3DPEHPK3PXP' });
  assert.ok(calls[0].url.endsWith('/auth/mfa/enrollment'));
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(JSON.stringify(result).includes('otpauth'), false);
});

test('a malformed enrollment response is rejected', async () => {
  for (const data of [{}, { enrollmentId: 'e' }, { enrollmentId: '', totp: { secret: 's' } }, { enrollmentId: 'e', totp: {} }]) {
    stub(reply(200, { success: true, data }));
    await assert.rejects(auth.startMfaEnrollment(), (error) => error.code === 'MFA_RESPONSE_INVALID');
  }
});

test('confirming posts the id and code, discards local credentials, and returns the ten recovery codes', async () => {
  auth.__test.acceptPrimaryLoginResponse(session);
  const calls = stub(reply(200, confirmed), reply(401, { success: false, error: { code: 'AUTH_TOKEN_MISSING', message: 'x' } }));
  const codes = await auth.confirmMfaEnrollmentRequest({ enrollmentId: 'enr-1', code: '123456' });
  assert.deepEqual(codes, CODES);
  assert.ok(calls[0].url.endsWith('/auth/mfa/enrollment/confirm'));
  assert.deepEqual(JSON.parse(calls[0].init.body), { enrollmentId: 'enr-1', code: '123456' });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer access-jwt');
  // The session is gone: the next request carries no token.
  await assert.rejects(auth.startMfaEnrollment());
  assert.equal(calls[1].init.headers.Authorization, undefined);
});

test('a wrong code keeps the session; an uncertain outcome discards it', async () => {
  auth.__test.acceptPrimaryLoginResponse(session);
  const wrong = { success: false, error: { code: 'MFA_INVALID_PROOF', message: 'No.' } };
  let calls = stub(reply(400, wrong), reply(200, enrollment));
  await assert.rejects(auth.confirmMfaEnrollmentRequest({ enrollmentId: 'e', code: '000000' }), (e) => e.code === 'MFA_INVALID_PROOF');
  await auth.startMfaEnrollment();
  assert.equal(calls[1].init.headers.Authorization, 'Bearer access-jwt');

  calls = stub(reply(500, { success: false, error: { code: 'INTERNAL', message: 'x' } }), reply(200, enrollment));
  await assert.rejects(auth.confirmMfaEnrollmentRequest({ enrollmentId: 'e', code: '000000' }));
  await auth.startMfaEnrollment();
  assert.equal(calls[1].init.headers.Authorization, undefined);
});

test('an unusable confirmation body still discards credentials and shows no codes', async () => {
  for (const bad of [
    { ...confirmed.data, recoveryCodes: CODES.slice(0, 9) },
    { ...confirmed.data, sessionInvalidated: false },
    { ...confirmed.data, enabled: false },
    { ...confirmed.data, recoveryCodes: undefined },
    { ...confirmed.data, recoveryCodes: [...CODES.slice(0, 9), ''] },
  ]) {
    auth.__test.acceptPrimaryLoginResponse(session);
    const calls = stub(reply(200, { success: true, data: bad }), reply(200, enrollment));
    await assert.rejects(auth.confirmMfaEnrollmentRequest({ enrollmentId: 'e', code: '123456' }), (e) => e.code === 'MFA_RESPONSE_INVALID');
    await auth.startMfaEnrollment();
    assert.equal(calls[1].init.headers.Authorization, undefined);
  }
});

test('the recovery screen lists all ten codes and cannot continue until they are acknowledged', () => {
  const html = renderToStaticMarkup(React.createElement(screens.MfaRecoveryCodesScreen, { codes: CODES, onDone() {} }));
  for (const code of CODES) assert.ok(html.includes(code), code);
  assert.match(html, /Save your recovery codes/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>[^<]*(<svg.*?<\/svg>)?[^<]*Continue to sign in/s);
});

test('the required-setup screen offers enrollment only when the server has it available', () => {
  const user = { email: 'staff@gmail.com' };
  const render = (mfa) => renderToStaticMarkup(React.createElement(screens.MfaRequiredScreen, {
    user, mfa, onStart() {}, onConfirm() {}, onSignOut() {},
  }));
  const available = render({ enabled: false, required: true, enrollmentAvailable: true });
  assert.match(available, /Set up two-factor/);
  assert.match(available, /staff@gmail\.com/);
  assert.match(available, /Sign Out/);
  const unavailable = render({ enabled: false, required: true, enrollmentAvailable: false });
  assert.doesNotMatch(unavailable, /<button[^>]*>Set up two-factor<\/button>/);
  assert.match(unavailable, /not available yet/);
  assert.match(unavailable, /Sign Out/);
});

test('the settings section reflects on, available, unavailable and unknown states', () => {
  const render = (mfa) => renderToStaticMarkup(React.createElement(screens.MfaSettingsSection, { mfa, onStart() {}, onConfirm() {} }));
  assert.match(render({ enabled: true, enrollmentAvailable: true }), /On\. You.*ll be asked for a code/);
  assert.match(render({ enabled: false, enrollmentAvailable: true }), /Set up two-factor/);
  assert.match(render({ enabled: false, enrollmentAvailable: false }), /Not available yet/);
  assert.equal(render(undefined), '');
  assert.equal(render(null), '');
});
