'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMfaManagementService } = require('../src/modules/auth/auth.service');
const { generateCode } = require('../src/modules/auth/totp');
const { encryptSecret, decryptSecret } = require('../src/modules/auth/mfa-encryption');
const { generateCodes } = require('../src/modules/auth/recovery-code');
const userId = '507f1f77bcf86cd799439011';
const context = { userId, sessionId: '507f191e810c19729de860ea', ip: '127.0.0.1' };
const initialTime = new Date('2026-10-18T00:00:00.000Z');
const key = Buffer.alloc(32, 2);
const pepper = Buffer.alloc(32, 3);
const secret = Buffer.alloc(20, 1);
function encryptedEnvelope(source) {
  return Object.fromEntries(['formatVersion', 'keyId', 'nonce', 'ciphertext', 'authTag'].map((key) => [key, source[key]]));
}
function harness({ enabled = false, retry = false, unknownCommit = false } = {}) {
  let now = new Date(initialTime);
  const initialCodes = generateCodes({ userId, factorVersion: 1, now, pepper, keyVersion: 'pepper-v1' });
  let state = { user: { _id: userId, sessionGeneration: 3, role: 'user', status: 'active',
    ...(enabled ? { mfa: { state: 'enabled', factorVersion: 1,
      totp: { ...encryptSecret({ secret, keyId: 'key-v1', key, userId, factorVersion: 1, purpose: 'totp-active' }),
        lastAcceptedTotpStep: Math.floor(+now / 30000) - 1 }, recoveryCodes: initialCodes.records } } : {}) },
    generation: 3, primaryAt: new Date(now), revoked: false, quotas: 0, events: [], invalidations: 0 };
  const calls = [], eventAttempts = [];
  let active = false, committed = false, attempts = 0, failMutation = false, failEvent = false;
  const session = {
    inTransaction: () => active,
    async withTransaction(work, options) {
      assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' });
      const before = structuredClone(state);
      committed = false;
      try {
        active = true; attempts++; let result = await work();
        if (retry) { state = structuredClone(before); attempts++; result = await work(); }
        active = false; committed = true;
        if (unknownCommit) throw Object.assign(new Error('synthetic lost acknowledgment'), { hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult' });
        return result;
      } catch (error) { active = false; if (!committed) state = before; throw error; }
    },
    async endSession() { calls.push('end'); },
  };
  function bound(name, fn) {
    return async (...args) => {
      assert.equal(active, true, `${name} outside active transaction`);
      assert.equal(args.at(-1).session, session);
      calls.push(name); return fn(...args);
    };
  }
  const dependencies = {
    clock: () => new Date(now), startSession: async () => session, enrollmentEnabled: () => true,
    keys: {
      isTokenKeyRetained: (id) => id === 'token-v1',
      getEncryptionKey: async () => key, getCurrentEncryptionKey: async () => ({ keyId: 'key-v1', key }),
      getRecoveryKey: async () => pepper, getCurrentRecoveryKey: async () => ({ keyVersion: 'pepper-v1', key: pepper }),
      getTokenKey: async () => Buffer.alloc(32, 4), getCurrentTokenKey: async () => ({ keyId: 'token-v1', key: Buffer.alloc(32, 4) }),
      getCurrentRateKey: async () => ({ keyVersion: 'rate-v1', key: Buffer.alloc(32, 5) }),
    },
    users: {
      findMfaStateById: bound('read', () => structuredClone(state.user)),
      consumeMfaProof: bound('consume', (binding, proof) => {
        if (proof.type === 'totp') {
          if (proof.step <= state.user.mfa.totp.lastAcceptedTotpStep) return null;
          state.user.mfa.totp.lastAcceptedTotpStep = proof.step;
        } else {
          const index = state.user.mfa.recoveryCodes.findIndex((record) => record.verifier === proof.record.verifier);
          if (index < 0) return null; state.user.mfa.recoveryCodes.splice(index, 1);
        }
        return structuredClone(state.user);
      }),
      stageMfaPending: bound('stage', (binding, pending) => {
        if (failMutation) return null;
        state.user.mfa ??= { factorVersion: binding.factorVersion };
        state.user.mfa.pending = structuredClone(pending); return structuredClone(state.user);
      }),
      recordInvalidMfaPendingProof: bound('invalid', () => {
        if (state.user.mfa.pending.attempts >= 5) return null;
        state.user.mfa.pending.attempts++; return structuredClone(state.user);
      }),
      activateMfaPending: bound('activate', (binding, update) => {
        if (failMutation) return null;
        state.user.mfa = { factorVersion: binding.factorVersion + 1, state: 'enabled',
          totp: structuredClone(update.totp), recoveryCodes: structuredClone(update.recoveryCodes) };
        state.user.sessionGeneration++; return structuredClone(state.user);
      }),
      disableMfaFactor: bound('disable', (binding) => {
        if (failMutation) return null;
        state.user.mfa = { factorVersion: binding.factorVersion }; state.user.sessionGeneration++; return structuredClone(state.user);
      }),
      replaceMfaRecoveryCodes: bound('regenerate', (binding, records) => {
        if (failMutation) return null;
        state.user.mfa.recoveryCodes = structuredClone(records); delete state.user.mfa.pending;
        state.user.sessionGeneration++; return structuredClone(state.user);
      }),
    },
    sessions: { fenceMfaManagementSession: bound('fence', (binding) => state.revoked ||
      state.generation !== binding.securityGeneration || binding.requireRecent && (+now - +state.primaryAt > 300000 || +state.primaryAt > +now) ? null : {}) },
    limits: { reserveLimit: bound('quota', () => { state.quotas++; }) },
    events: { appendEvent: bound('event', (event) => {
      if (failEvent) throw new Error('synthetic store outage');
      state.events.push(structuredClone(event)); eventAttempts.push(structuredClone(event));
    }) },
    challenges: { invalidatePendingForUser: bound('invalidate', () => { state.invalidations++; }) },
  };
  return { service: createMfaManagementService(dependencies), dependencies, initialCodes, calls, eventAttempts,
    state: () => state, committed: () => committed, attempts: () => attempts, setTime: (value) => { now = value; },
    failMutation: () => { failMutation = true; }, failEvent: () => { failEvent = true; },
    proof: () => ({ type: 'totp', code: generateCode(secret, +now) }),
    pendingProof() {
      const pending = state.user.mfa.pending;
      const seed = decryptSecret({ encrypted: encryptedEnvelope(pending), key, userId, factorVersion: state.user.mfa.factorVersion + 1, purpose: pending.purpose });
      try { return generateCode(seed, +now); } finally { seed.fill(0); }
    },
  };
}

test('enrollment returns provisioning only after confirmed transaction, persists only ciphertext/digest', async () => {
  const h = harness(); const result = await h.service.startEnrollment(context);
  assert.equal(h.committed(), true); assert.equal(result.accessToken, undefined); assert.equal(result.refreshToken, undefined);
  assert.match(result.totp.secret, /^[A-Z2-7]{32}$/); assert.match(result.totp.provisioningUri, /^otpauth:\/\/totp\//);
  assert.ok(!JSON.stringify(h.state()).includes(result.enrollmentId));
  assert.ok(!JSON.stringify(h.state()).includes(result.totp.secret));
  assert.equal(h.state().user.mfa.state, undefined); assert.equal(h.state().user.sessionGeneration, 3);
  assert.equal(h.state().quotas, 2); assert.equal(h.state().events[0].eventType, 'enrollment_started');
});

test('confirmation atomically activates new AAD-bound factor, accepted step, ten verifiers and generation', async () => {
  const h = harness(); const result = await h.service.startEnrollment(context);
  const code = h.pendingProof();
  const confirmed = await h.service.confirmEnrollment(context, result.enrollmentId, code);
  assert.equal(confirmed.enabled, true); assert.equal(confirmed.recoveryCodes.length, 10);
  assert.equal(confirmed.sessionInvalidated, true); assert.equal(confirmed.accessToken, undefined);
  assert.equal(h.state().user.sessionGeneration, 4); assert.equal(h.state().invalidations, 1);
  assert.equal(h.state().user.mfa.pending, undefined);
  assert.equal(h.state().user.mfa.totp.lastAcceptedTotpStep, Math.floor(+initialTime / 30000));
  const decrypted = decryptSecret({ encrypted: encryptedEnvelope(h.state().user.mfa.totp), key, userId, factorVersion: 1, purpose: 'totp-active' });
  assert.equal(generateCode(decrypted, +initialTime), code); decrypted.fill(0);
  for (const raw of confirmed.recoveryCodes) assert.ok(!JSON.stringify(h.state()).includes(raw));
});

test('five wrong confirmation codes commit counters and events; exhausted token cannot activate', async () => {
  const h = harness(); const result = await h.service.startEnrollment(context);
  for (let i = 1; i <= 5; i++) {
    await assert.rejects(h.service.confirmEnrollment(context, result.enrollmentId, 'invalid'), { code: 'MFA_INVALID_PROOF' });
    assert.equal(h.state().user.mfa.pending.attempts, i);
  }
  await assert.rejects(h.service.confirmEnrollment(context, result.enrollmentId, h.pendingProof()), { code: 'MFA_TOKEN_CONSUMED' });
  assert.equal(h.state().user.mfa.state, undefined);
  assert.equal(h.state().events.filter((event) => event.eventType === 'enrollment_failed' && event.outcome === 'failure').length, 5);
  assert.equal(h.state().events.filter((event) => event.eventType === 'enrollment_failed' && event.outcome === 'denied').length, 1);
});

test('replacement initiation consumes old proof and stages pending together; abort consumes neither', async () => {
  const h = harness({ enabled: true }); const proof = h.proof();
  const started = await h.service.startReplacement(context, proof);
  assert.ok(started.replacementId); assert.equal(h.state().user.mfa.state, 'enabled');
  assert.equal(h.state().user.mfa.factorVersion, 1); assert.equal(h.state().user.sessionGeneration, 3);
  assert.equal(h.state().user.mfa.totp.lastAcceptedTotpStep, Math.floor(+initialTime / 30000));
  assert.ok(h.calls.indexOf('consume') < h.calls.indexOf('stage'));
  const abort = harness({ enabled: true }); abort.failMutation();
  const before = structuredClone(abort.state());
  await assert.rejects(abort.service.startReplacement(context, abort.proof()), { code: 'MFA_STATE_CHANGED' });
  assert.deepEqual(abort.state().user, before.user);
  assert.equal(abort.state().quotas, before.quotas);
  assert.equal(abort.state().events.at(-1).eventType, 'state_changed');
});

test('replacement confirmation consumes only new proof; old factor changes only at commit', async () => {
  const h = harness({ enabled: true });
  const result = await h.service.startReplacement(context, h.proof());
  const oldCipher = h.state().user.mfa.totp.ciphertext;
  const consumed = h.calls.filter((call) => call === 'consume').length;
  await h.service.confirmReplacement(context, result.replacementId, h.pendingProof());
  assert.equal(h.calls.filter((call) => call === 'consume').length, consumed);
  assert.equal(h.state().user.mfa.factorVersion, 2); assert.notEqual(h.state().user.mfa.totp.ciphertext, oldCipher);
  assert.equal(h.state().user.sessionGeneration, 4);
});

test('recovery proof is one-use and generation-changing management returns no session', async () => {
  for (const action of ['disableFactor', 'regenerateRecoveryCodes']) {
    const h = harness({ enabled: true });
    const oldRecords = structuredClone(h.state().user.mfa.recoveryCodes);
    const result = await h.service[action](context, { type: 'recovery', code: h.initialCodes.codes[0] });
    assert.equal(h.state().user.sessionGeneration, 4); assert.equal(h.state().invalidations, 1);
    assert.equal(result.sessionInvalidated, true); assert.equal(result.accessToken, undefined);
    assert.equal(h.state().events[0].eventType, 'recovery_consumed');
    if (action === 'disableFactor') assert.deepEqual(h.state().user.mfa, { factorVersion: 1 });
    else {
      assert.equal(result.recoveryCodes.length, 10);
      assert.ok(h.state().user.mfa.recoveryCodes.every((record) => !oldRecords.some((old) => old.verifier === record.verifier)));
    }
  }
});

test('unknown commit releases no provisioning/recovery response and never retries at request level', async () => {
  const h = harness({ unknownCommit: true });
  await assert.rejects(h.service.startEnrollment(context), { code: 'MFA_COMMIT_UNKNOWN', statusCode: 503 });
  assert.equal(h.attempts(), 1); assert.ok(h.state().user.mfa.pending); assert.equal(h.calls.at(-1), 'end');
  const enrolled = harness({ enabled: true, unknownCommit: true });
  await assert.rejects(enrolled.service.regenerateRecoveryCodes(context, enrolled.proof()), { code: 'MFA_COMMIT_UNKNOWN' });
  assert.equal(enrolled.state().user.sessionGeneration, 4); assert.equal(enrolled.attempts(), 1);
});

test('driver callback retry retains pending identity, event identity and timestamp', async () => {
  const h = harness({ retry: true }); const result = await h.service.startEnrollment(context);
  assert.equal(h.attempts(), 2); assert.equal(h.state().events.length, 1);
  assert.equal(h.eventAttempts.length, 2);
  assert.equal(String(h.eventAttempts[0]._id), String(h.eventAttempts[1]._id));
  assert.deepEqual(h.eventAttempts[0].createdAt, h.eventAttempts[1].createdAt);
  assert.ok(result.enrollmentId); assert.equal(h.state().quotas, 2);
});

test('stale session/recent-auth, disabled entry, revoked generation and key outage fail closed', async () => {
  for (const change of [(h) => { h.state().revoked = true; }, (h) => { h.state().generation = 2; },
    (h) => { h.state().primaryAt = new Date(+initialTime - 300001); }, (h) => { h.state().primaryAt = new Date(+initialTime + 1); }]) {
    const h = harness(); change(h);
    await assert.rejects(h.service.startEnrollment(context), { code: 'MFA_RECENT_AUTH_REQUIRED' });
    assert.equal(h.state().user.mfa, undefined); assert.equal(h.state().quotas, 0);
  }
  const off = harness(); off.dependencies.enrollmentEnabled = () => false;
  await assert.rejects(createMfaManagementService(off.dependencies).startEnrollment(context), { code: 'MFA_STATE_CHANGED' });
  const outage = harness({ enabled: true }); outage.dependencies.keys.getEncryptionKey = async () => { throw new Error('synthetic-secret-provider-details'); };
  await assert.rejects(outage.service.disableFactor(context, outage.proof()), (error) => error.code === 'MFA_SECURITY_STORE_UNAVAILABLE' && !error.message.includes('provider-details'));
  assert.equal(outage.state().user.sessionGeneration, 3); assert.equal(outage.state().quotas, 0);
  const missing = harness(); missing.dependencies.keys = undefined;
  await assert.rejects(createMfaManagementService(missing.dependencies).startEnrollment(context), { code: 'MFA_SECURITY_STORE_UNAVAILABLE' });
});

test('confirmation failure or audit-event-store failure rolls back factor, generation and proof state', async () => {
  const h = harness(); const result = await h.service.startEnrollment(context);
  const before = structuredClone(h.state()); h.failMutation();
  await assert.rejects(h.service.confirmEnrollment(context, result.enrollmentId, h.pendingProof()), { code: 'MFA_STATE_CHANGED' });
  assert.deepEqual(h.state().user, before.user);
  assert.equal(h.state().quotas, before.quotas);
  assert.equal(h.state().events.at(-1).eventType, 'state_changed');
  const event = harness({ enabled: true }); const beforeEvent = structuredClone(event.state()); event.failEvent();
  await assert.rejects(event.service.disableFactor(context, event.proof()), { code: 'MFA_SECURITY_STORE_UNAVAILABLE' });
  assert.deepEqual(event.state(), beforeEvent);
});

test('wrong-purpose, another-account token and pending expiry never activate a factor', async () => {
  const h = harness(); const result = await h.service.startEnrollment(context);
  await assert.rejects(h.service.confirmReplacement(context, result.enrollmentId, h.pendingProof()), { code: 'MFA_TOKEN_CONSUMED' });
  await assert.rejects(h.service.confirmEnrollment({ ...context, userId: '507f1f77bcf86cd799439012' }, result.enrollmentId, h.pendingProof()), { code: 'MFA_STATE_CHANGED' });
  h.setTime(new Date(+initialTime + 300000));
  await assert.rejects(h.service.confirmEnrollment(context, result.enrollmentId, h.pendingProof()), { code: 'MFA_CHALLENGE_EXPIRED' });
  assert.equal(h.state().user.mfa.state, undefined);
});

test('rate-limit, key-decryption and CAS loss persist safe failure markers after rollback without business replay', async () => {
  const limited = harness();
  limited.dependencies.limits.reserveLimit = async () => { throw Object.assign(new Error('private quota details'), { code: 'MFA_RATE_LIMITED' }); };
  await assert.rejects(limited.service.startEnrollment(context), { code: 'MFA_RATE_LIMITED', retryAfterSeconds: 900 });
  assert.equal(limited.attempts(), 2);
  assert.equal(limited.calls.filter((call) => call === 'read').length, 1);
  assert.equal(limited.state().events[0].eventType, 'rate_limited');
  assert.equal(limited.state().user.mfa, undefined);
  const keyFailure = harness({ enabled: true });
  keyFailure.dependencies.keys.getEncryptionKey = async () => { throw new Error('private key material'); };
  await assert.rejects(keyFailure.service.disableFactor(context, keyFailure.proof()), { code: 'MFA_SECURITY_STORE_UNAVAILABLE' });
  assert.equal(keyFailure.state().events[0].eventType, 'key_decryption_failed');
  assert.equal(keyFailure.state().user.sessionGeneration, 3);
  assert.equal(keyFailure.calls.filter((call) => call === 'read').length, 1);
  assert.ok(!JSON.stringify(keyFailure.state().events).includes('private'));
  const eventFailure = harness({ enabled: true }); eventFailure.failEvent(); eventFailure.failMutation();
  await assert.rejects(eventFailure.service.disableFactor(context, eventFailure.proof()), { code: 'MFA_SECURITY_STORE_UNAVAILABLE' });
  assert.equal(eventFailure.state().user.sessionGeneration, 3);
});

test('enrollment and confirmation work end to end with keys from the real MFA_KEYS resolver', async () => {
  const crypto = require('node:crypto');
  const { createMfaKeyResolver } = require('../src/modules/auth/mfa-key-resolver');
  const part = (id) => ({ current: id, keys: { [id]: crypto.randomBytes(32).toString('base64') } });
  const resolver = createMfaKeyResolver(JSON.stringify({ token: part('tok-1'), encryption: part('enc-1'),
    recovery: part('rec-1'), rate: part('rate-1') }));
  const h = harness();
  const service = createMfaManagementService({ ...h.dependencies, keys: resolver });

  const started = await service.startEnrollment(context);
  const pending = h.state().user.mfa.pending;
  assert.equal(pending.keyId, 'enc-1');
  const seed = decryptSecret({ encrypted: encryptedEnvelope(pending), key: await resolver.getEncryptionKey(pending.keyId),
    userId, factorVersion: h.state().user.mfa.factorVersion + 1, purpose: pending.purpose });
  const code = generateCode(seed, +initialTime); seed.fill(0);

  const confirmed = await service.confirmEnrollment(context, started.enrollmentId, code);
  assert.equal(confirmed.enabled, true);
  assert.equal(confirmed.recoveryCodes.length, 10);
  const stored = JSON.stringify(h.state().user.mfa);
  assert.ok(stored.includes('rec-1'), 'recovery verifiers record the resolver key version');
  assert.ok(stored.includes('enc-1'), 'the active factor records the resolver encryption key id');
  assert.ok(!JSON.stringify(h.state()).includes(started.totp.secret));
});
