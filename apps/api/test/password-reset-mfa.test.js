'use strict';
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:28119/not-connected';
process.env.JWT_ACCESS_SECRET = 'synthetic-mfa-reset-access-secret-0000001';
process.env.BCRYPT_ROUNDS = '10';
const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../src/modules/users/user.model');
const repository = require('../src/modules/users/user.repository');
const auth = require('../src/modules/auth/auth.service');
const users = require('../src/modules/users/user.service');
const sessions = require('../src/modules/sessions/session.service');
const { hashPasswordResetToken } = require('../src/shared/security/password-reset-token');
const { comparePassword } = require('../src/shared/security/password');
const userId = '507f1f77bcf86cd799439011';
const token = 'a'.repeat(43);

function account() {
  return { _id: userId, sessionGeneration: 4, passwordHash: 'old-synthetic-hash', status: 'active',
    passwordResetTokenHash: hashPasswordResetToken(token), passwordResetExpiresAt: new Date(Date.now() + 600000),
    mfa: { factorVersion: 2, state: 'enabled', totp: { ciphertext: 'unchanged-synthetic-ciphertext', lastAcceptedTotpStep: 42 },
      recoveryCodes: [{ verifier: 'unchanged-synthetic-verifier' }],
      pending: { tokenDigest: 'old-synthetic-pending', expectedGeneration: 4, purpose: 'totp-replace' } } };
}
function apply(state, update) {
  for (const [key, value] of Object.entries(update.$set ?? {})) state[key] = value;
  for (const [key, value] of Object.entries(update.$inc ?? {})) state[key] = (state[key] ?? 0) + value;
  for (const key of Object.keys(update.$unset ?? {})) {
    if (key === 'mfa.pending') delete state.mfa.pending;
    else delete state[key];
  }
  return state;
}

test('real password-reset service preserves active MFA, consumes reset/pending tokens and revokes old-generation sessions without credentials', async (t) => {
  const state = account(), activeFactor = structuredClone(state.mfa);
  let query, cleanup;
  t.mock.method(User, 'findOneAndUpdate', async (filter, update) => {
    query = filter;
    if (filter.passwordResetTokenHash !== state.passwordResetTokenHash || !state.passwordResetExpiresAt ||
        +state.passwordResetExpiresAt <= +filter.passwordResetExpiresAt.$gt) return null;
    return apply(state, update);
  });
  t.mock.method(sessions, 'revokeAllSessionsBeforeGeneration', async (id, generation) => { cleanup = { id, generation }; });
  t.mock.method(sessions, 'createSession', async () => { throw new Error('password reset must not issue sessions'); });
  const result = await auth.resetPassword({ rawToken: token, newPassword: 'SyntheticNewPassword1!' });
  assert.deepEqual(result, { passwordReset: true });
  assert.equal(state.sessionGeneration, 5); assert.deepEqual(cleanup, { id: userId, generation: 5 });
  assert.equal(query.passwordResetTokenHash, hashPasswordResetToken(token));
  assert.equal(state.passwordResetTokenHash, undefined); assert.equal(state.passwordResetExpiresAt, undefined);
  assert.equal(state.mfa.pending, undefined);
  delete activeFactor.pending; assert.deepEqual(state.mfa, activeFactor);
  assert.equal(await comparePassword('SyntheticNewPassword1!', state.passwordHash), true);
  await assert.rejects(auth.resetPassword({ rawToken: token, newPassword: 'SyntheticAnotherPassword1!' }), { code: 'AUTH_PASSWORD_RESET_TOKEN_INVALID' });
  assert.equal(state.sessionGeneration, 5);
});

test('password change and deactivation remove only pending factor material, never active factor or recovery verifiers', async (t) => {
  const captured = [];
  t.mock.method(User, 'findOneAndUpdate', async (filter, update) => { captured.push({ filter, update }); return {}; });
  await repository.replacePasswordById(userId, 'old-hash', 4, 'new-hash');
  await repository.deactivateIfActive({ userId });
  for (const { update } of captured) {
    const state = account(), factor = structuredClone(state.mfa); delete factor.pending;
    apply(state, update);
    assert.deepEqual(state.mfa, factor); assert.equal(state.sessionGeneration, 5);
    assert.equal(update.$unset['mfa.pending'], 1);
    for (const key of ['mfa', 'mfa.state', 'mfa.totp', 'mfa.recoveryCodes', 'mfa.factorVersion']) {
      assert.equal(update.$unset[key], undefined); assert.equal(update.$set?.[key], undefined);
    }
  }
});

test('generation advance fences previously issued login challenges without changing their source records', async (t) => {
  const state = account();
  const oldChallenge = { expectedGeneration: 4, factorVersion: 2 };
  let filter;
  t.mock.method(User, 'findOneAndUpdate', (predicate) => { filter = predicate; return {
    select() { return this; }, lean: async () => null,
  }; });
  state.sessionGeneration = 5;
  const result = await repository.consumeMfaProof({ userId, expectedGeneration: oldChallenge.expectedGeneration,
    factorVersion: oldChallenge.factorVersion, enabled: true, role: 'user', deactivatedAt: null },
  { type: 'totp', step: 43 }, { session: { inTransaction: () => true } });
  assert.equal(result, null);
  assert.deepEqual(filter.$and[0], { sessionGeneration: 4 });
  assert.notEqual(filter.$and[0].sessionGeneration, state.sessionGeneration);
  assert.deepEqual(oldChallenge, { expectedGeneration: 4, factorVersion: 2 });
});

test('failed or expired password reset never revokes sessions or mutates factor state', async (t) => {
  const state = account(), before = structuredClone(state);
  t.mock.method(User, 'findOneAndUpdate', async () => null);
  let cleanups = 0; t.mock.method(sessions, 'revokeAllSessionsBeforeGeneration', async () => { cleanups++; });
  await assert.rejects(auth.resetPassword({ rawToken: token, newPassword: 'SyntheticNewPassword1!' }), { code: 'AUTH_PASSWORD_RESET_TOKEN_INVALID' });
  assert.equal(cleanups, 0); assert.deepEqual(state, before);
});

test('deactivation service cleanup uses advanced generation and returns no factor/credential material', async (t) => {
  t.mock.method(users, 'deactivate', async () => ({ sessionGeneration: 5 }));
  let cleanup; t.mock.method(sessions, 'revokeAllSessionsBeforeGeneration', async (...args) => { cleanup = args; });
  assert.deepEqual(await auth.deactivate(userId), { deactivated: true });
  assert.deepEqual(cleanup, [userId, 5]);
});
