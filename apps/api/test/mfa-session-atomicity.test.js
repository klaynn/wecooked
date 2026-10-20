'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../src/modules/users/user.model');
const usersRepository = require('../src/modules/users/user.repository');
const Challenge = require('../src/modules/auth/mfa-challenge.model');
const { createRepository } = require('../src/modules/auth/mfa-challenge.repository');
const { createMfaManagementService } = require('../src/modules/auth/auth.service');
const { encryptSecret } = require('../src/modules/auth/mfa-encryption');
const { generateCode } = require('../src/modules/auth/totp');
const { generateCodes } = require('../src/modules/auth/recovery-code');
const userId = '507f1f77bcf86cd799439011';
const now = new Date('2026-10-18T00:00:00.000Z');
const key = Buffer.alloc(32, 1), pepper = Buffer.alloc(32, 2), seed = Buffer.alloc(20, 3);
const context = { ip: '127.0.0.1', clientFamily: 'mobile' };
// v2 audit is best effort and out of transaction; capture it instead of hitting Mongo.
const auditService = require('../src/modules/audit/audit.service');
const auditEvents = [];
auditService.insertV2 = async (event) => { auditEvents.push(event); };

function harness({ enrolled = true, deactivated = false } = {}) {
  let time = new Date(now), active = false, committed = false, mode = 'normal', stampNull = false, eventFail = false;
  let state = { user: { _id: userId, name: 'Synthetic User', email: 'synthetic@example.com', passwordHash: 'verified-synthetic-bcrypt',
    role: 'user', status: 'active', sessionGeneration: 3, authIdentities: [{ provider: 'google', subject: 'synthetic-subject' }],
    ...(deactivated ? { deactivatedAt: new Date(+now - 1000) } : {}) }, challenges: {}, sessions: [], events: [], quotas: [] };
  const generated = generateCodes({ userId, factorVersion: 1, now, pepper, keyVersion: 'pepper-v1' });
  if (enrolled) state.user.mfa = { state: 'enabled', factorVersion: 1,
    totp: { ...encryptSecret({ secret: seed, keyId: 'encryption-v1', key, userId, factorVersion: 1, purpose: 'totp-active' }),
      lastAcceptedTotpStep: Math.floor(+now / 30000) - 1 }, recoveryCodes: generated.records };
  const calls = [], insertedAttempts = [], eventAttempts = [];
  let signs = 0, transactions = 0;
  const session = {
    inTransaction: () => active,
    async withTransaction(work, options) {
      assert.equal(options.writeConcern.w, 'majority'); assert.equal(options.readConcern.level, 'snapshot');
      const before = structuredClone(state); committed = false;
      try {
        active = true; transactions++; let result = await work();
        if (mode === 'retry') { state = structuredClone(before); transactions++; result = await work(); }
        active = false; committed = true;
        if (mode === 'unknown') throw Object.assign(new Error('synthetic lost commit acknowledgment'), {
          hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult',
        });
        return result;
      } catch (error) { active = false; if (!committed) state = before; throw error; }
    },
    async endSession() {},
  };
  function operation(name, callback) {
    return async (...args) => {
      assert.equal(active, true, `${name} outside transaction`);
      assert.equal(args.at(-1).session, session); calls.push(name); return callback(...args);
    };
  }
  function live(expected) {
    const row = state.challenges[expected.challengeDigest];
    return row && row.state === 'pending' && row.attempts < 5 && +row.createdAt <= +time && +row.expiresAt > +time;
  }
  function bound(binding) {
    return state.user.status === 'active' && state.user.sessionGeneration === binding.expectedGeneration &&
      state.user.role === binding.role && state.user.mfa?.factorVersion === binding.factorVersion &&
      (state.user.deactivatedAt ? +state.user.deactivatedAt : null) === (binding.deactivatedAt ? +binding.deactivatedAt : null);
  }
  const dependencies = {
    clock: () => new Date(time), startSession: async () => session, refreshTokenTtlDays: () => 30,
    keys: {
      isTokenKeyRetained: (id) => id === 'token-v1',
      getEncryptionKey: async () => key, getCurrentTokenKey: async () => ({ keyId: 'token-v1', key: Buffer.alloc(32, 4) }),
      getTokenKey: async () => Buffer.alloc(32, 4), getRecoveryKey: async () => pepper,
      getCurrentRateKey: async () => ({ keyVersion: 'rate-v1', key: Buffer.alloc(32, 5) }),
    },
    signAccessToken: async (claims) => {
      assert.equal(active, false); assert.equal(committed, true);
      assert.equal(state.sessions.length, 1); assert.equal(state.sessions[0]._id, claims.sessionId);
      assert.ok(Object.values(state.challenges).some((row) => row.state === 'consumed'));
      signs++; return 'synthetic-signed-after-commit';
    },
    users: {
      findMfaPrimaryIfCurrent: operation('primary', (primary) => primary.expectedGeneration !== state.user.sessionGeneration ||
        primary.role !== state.user.role || primary.userId !== state.user._id || primary.email !== state.user.email ||
        (primary.deactivatedAt ? +primary.deactivatedAt : null) !== (state.user.deactivatedAt ? +state.user.deactivatedAt : null) ||
        (primary.method === 'password' ? primary.passwordHash !== state.user.passwordHash : primary.subject !== 'synthetic-subject')
        ? null : structuredClone(state.user)),
      findMfaStateById: operation('read', (id) => id === userId ? structuredClone(state.user) : null),
      consumeMfaProof: operation('proof', (binding, proof) => {
        if (!bound(binding)) return null;
        if (proof.type === 'totp') {
          if (proof.step <= state.user.mfa.totp.lastAcceptedTotpStep) return null;
          state.user.mfa.totp.lastAcceptedTotpStep = proof.step;
        } else {
          const index = state.user.mfa.recoveryCodes.findIndex((record) => record.verifier === proof.record.verifier);
          if (index < 0) return null; state.user.mfa.recoveryCodes.splice(index, 1);
        }
        return structuredClone(state.user);
      }),
      reactivateMfaLogin: operation('reactivate', (binding) => {
        if (!bound(binding)) return null;
        delete state.user.deactivatedAt; state.user.sessionGeneration++; return structuredClone(state.user);
      }),
    },
    challenges: {
      createChallenge: operation('createChallenge', (data) => {
        assert.ok(!('passwordHash' in data)); assert.ok(!('subject' in data));
        state.challenges[data._id] = structuredClone(data); return data;
      }),
      findByDigest: operation('discover', (digest) => structuredClone(state.challenges[digest] ?? null)),
      findPending: operation('liveChallenge', (expected) => live(expected) ? structuredClone(state.challenges[expected.challengeDigest]) : null),
      consumeChallenge: operation('consumeChallenge', (expected) => {
        if (!live(expected)) return null;
        state.challenges[expected.challengeDigest].state = 'consumed'; return {};
      }),
      recordInvalidProof: operation('invalidProof', (expected) => {
        if (!live(expected)) return null;
        const row = state.challenges[expected.challengeDigest]; row.attempts++;
        if (row.attempts === 5) row.state = 'failed'; return {};
      }),
      invalidatePendingForUser: operation('invalidate', () => {
        for (const row of Object.values(state.challenges)) if (row.state === 'pending') row.state = 'invalidated';
      }),
    },
    sessions: { insertMfaSession: operation('insert', (data) => {
      assert.ok(calls.includes('proof')); assert.equal(state.challenges[data.mfaChallengeId].state, 'consumed');
      assert.match(data.refreshTokenHash, /^[a-f0-9]{64}$/); assert.ok(!('refreshToken' in data));
      insertedAttempts.push(structuredClone(data)); state.sessions.push(structuredClone(data));
      return stampNull ? null : { ...data, primaryAuthenticatedAt: new Date(time) };
    }) },
    limits: { reserveLimit: operation('quota', (plan) => { state.quotas.push(plan.scope); }) },
    events: { appendEvent: operation('event', (data) => {
      if (eventFail) throw new Error('synthetic event store failure');
      eventAttempts.push({ id: String(data._id), at: data.createdAt, type: data.eventType }); state.events.push(structuredClone(data));
    }) },
  };
  const service = createMfaManagementService(dependencies);
  const primary = (method = 'password') => ({ userId, email: state.user.email, expectedGeneration: state.user.sessionGeneration,
    role: state.user.role, deactivatedAt: state.user.deactivatedAt ?? null, method,
    ...(method === 'password' ? { passwordHash: state.user.passwordHash } : { subject: 'synthetic-subject' }) });
  return { service, dependencies, primary, state: () => state, calls, insertedAttempts, eventAttempts,
    proof: () => ({ type: 'totp', code: generateCode(seed, +time) }), recovery: generated.codes,
    signs: () => signs, transactions: () => transactions, mode: (value) => { mode = value; },
    stampNull: () => { stampNull = true; }, failEvent: () => { eventFail = true; }, time: (value) => { time = value; } };
}

test('password and Google primary success returns only pending challenge, never credentials or reactivation', async () => {
  for (const method of ['password', 'google']) {
    const h = harness({ deactivated: true });
    const result = await h.service.issueLoginChallenge(h.primary(method), context);
    assert.equal(result.mfaRequired, true); assert.ok(result.challengeId);
    assert.deepEqual(Object.keys(result).sort(), ['challengeId', 'expiresAt', 'mfaRequired']);
    assert.equal(h.state().sessions.length, 0); assert.equal(h.signs(), 0);
    assert.ok(h.state().user.deactivatedAt); assert.equal(h.state().user.sessionGeneration, 3);
    assert.equal(h.state().events[0].eventType, 'login_challenge_issued');
    assert.ok(!JSON.stringify(h.state().challenges).includes(result.challengeId));
    assert.ok(!JSON.stringify(h.state().events).includes('verified-synthetic-bcrypt'));
  }
});

test('valid proof commits challenge and one session before signing; public response contains no secret state', async () => {
  const h = harness(); const challenge = await h.service.issueLoginChallenge(h.primary(), context);
  const result = await h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof());
  assert.equal(result.accessToken, 'synthetic-signed-after-commit'); assert.equal(result.mfaAuthenticated, true);
  assert.equal(result.primaryAuthenticatedAt, now.toISOString()); assert.ok(result.refreshToken);
  assert.equal(h.state().sessions.length, 1); assert.equal(h.signs(), 1);
  assert.equal(h.state().sessions[0].securityGeneration, 3);
  assert.equal(Object.values(h.state().challenges)[0].state, 'consumed');
  assert.ok(h.calls.indexOf('proof') < h.calls.indexOf('consumeChallenge'));
  assert.ok(h.calls.indexOf('consumeChallenge') < h.calls.indexOf('insert'));
  for (const key of ['mfa', 'passwordHash', 'deactivatedAt', 'sessionGeneration']) assert.equal(result.user[key], undefined);
  assert.equal(result.user.id, userId); assert.equal(result.user.authIdentities[0].subject, undefined);
  assert.ok(!JSON.stringify(h.state().sessions).includes(result.refreshToken));
});

test('successful MFA login emits the same v2 audit events as a non-MFA login, after commit', async () => {
  for (const method of ['password', 'google']) {
    const h = harness(); auditEvents.length = 0;
    const challenge = await h.service.issueLoginChallenge(h.primary(method), context);
    const result = await h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof());
    assert.deepEqual(auditEvents.map((event) => event.eventType),
      ['session.created', method === 'google' ? 'auth.social_login.succeeded' : 'auth.login.succeeded']);
    for (const event of auditEvents) {
      assert.equal(event.actorKind, 'verified_user'); assert.equal(event.actorUserId, userId);
      assert.equal(event.targetType, 'session'); assert.equal(event.outcome, 'success');
      assert.equal(event.targetId, event.actorSessionId);
    }
    const text = JSON.stringify(auditEvents);
    for (const secret of [challenge.challengeId, result.refreshToken, result.accessToken]) assert.ok(!text.includes(secret));
  }
});

test('MFA reactivation also emits account.reactivated; failed proofs emit nothing from the service', async () => {
  const h = harness({ deactivated: true }); auditEvents.length = 0;
  const challenge = await h.service.issueLoginChallenge(h.primary(), context);
  await assert.rejects(h.service.verifyLoginChallenge(context, challenge.challengeId, { type: 'totp', code: 'invalid' }), { code: 'MFA_INVALID_PROOF' });
  assert.equal(auditEvents.length, 0);
  await h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof());
  assert.deepEqual(auditEvents.map((event) => event.eventType), ['account.reactivated', 'session.created', 'auth.login.succeeded']);
  assert.equal(auditEvents[0].targetType, 'user');
});

test('invalid proof commits attempts and account/IP reservations but creates no session or credential', async () => {
  const h = harness(); const challenge = await h.service.issueLoginChallenge(h.primary(), context);
  for (let i = 1; i <= 5; i++) {
    await assert.rejects(h.service.verifyLoginChallenge(context, challenge.challengeId, { type: 'totp', code: 'invalid' }), { code: 'MFA_INVALID_PROOF' });
    assert.equal(Object.values(h.state().challenges)[0].attempts, i);
  }
  assert.equal(Object.values(h.state().challenges)[0].state, 'failed');
  await assert.rejects(h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof()), { code: 'MFA_CHALLENGE_INVALID' });
  assert.equal(h.state().sessions.length, 0); assert.equal(h.signs(), 0);
  assert.equal(h.state().quotas.filter((scope) => scope === 'verification-account').length, 6);
  assert.equal(h.state().events.filter((event) => event.eventType === 'login_failed' && event.outcome === 'failure').length, 5);
});

test('enrolled reactivation, generation advance, challenge and session commit together only after MFA', async () => {
  const h = harness({ deactivated: true }); const challenge = await h.service.issueLoginChallenge(h.primary(), context);
  await h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof());
  assert.equal(h.state().user.deactivatedAt, undefined); assert.equal(h.state().user.sessionGeneration, 4);
  assert.equal(h.state().sessions[0].securityGeneration, 4);
  assert.equal(h.state().events.filter((event) => event.eventType === 'account_reactivated').length, 1);
});

test('changed generation, role, factor version, deactivation or status rejects stale challenge before session', async () => {
  for (const change of [(user) => { user.sessionGeneration++; }, (user) => { user.role = 'admin'; },
    (user) => { user.mfa.factorVersion++; }, (user) => { user.deactivatedAt = now; }, (user) => { user.status = 'suspended'; }]) {
    const h = harness(); const challenge = await h.service.issueLoginChallenge(h.primary(), context);
    change(h.state().user);
    await assert.rejects(h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof()), { code: 'MFA_STATE_CHANGED' });
    assert.equal(h.state().sessions.length, 0); assert.equal(h.signs(), 0);
    assert.equal(h.state().events.at(-1).eventType, 'state_changed');
  }
});

test('recovery is consumed once; replayed challenge or used recovery code cannot issue another session', async () => {
  const h = harness(); const challenge = await h.service.issueLoginChallenge(h.primary(), context);
  await h.service.verifyLoginChallenge(context, challenge.challengeId, { type: 'recovery', code: h.recovery[0] });
  assert.equal(h.state().user.mfa.recoveryCodes.length, 9);
  await assert.rejects(h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof()), { code: 'MFA_CHALLENGE_INVALID' });
  const next = await h.service.issueLoginChallenge(h.primary(), context);
  await assert.rejects(h.service.verifyLoginChallenge(context, next.challengeId, { type: 'recovery', code: h.recovery[0] }), { code: 'MFA_INVALID_PROOF' });
  assert.equal(h.state().sessions.length, 1); assert.equal(h.signs(), 1);
});

test('same TOTP step cannot authenticate a second independently issued challenge', async () => {
  const h = harness(); const first = await h.service.issueLoginChallenge(h.primary(), context);
  const second = await h.service.issueLoginChallenge(h.primary(), context);
  await h.service.verifyLoginChallenge(context, first.challengeId, h.proof());
  await assert.rejects(h.service.verifyLoginChallenge(context, second.challengeId, h.proof()), { code: 'MFA_INVALID_PROOF' });
  assert.equal(h.state().sessions.length, 1);
});

test('expired, unknown and another-client challenges deny access and never consume proof', async () => {
  const h = harness(); const challenge = await h.service.issueLoginChallenge(h.primary(), context);
  await assert.rejects(h.service.verifyLoginChallenge({ ...context, clientFamily: 'admin' }, challenge.challengeId, h.proof()), { code: 'MFA_CHALLENGE_INVALID' });
  await assert.rejects(h.service.verifyLoginChallenge(context, 'malformed', h.proof()), { code: 'MFA_CHALLENGE_INVALID' });
  h.time(new Date(+now + 300000));
  await assert.rejects(h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof()), { code: 'MFA_CHALLENGE_EXPIRED' });
  assert.equal(h.state().sessions.length, 0); assert.ok(!h.calls.includes('proof'));
});

test('unknown verification commit returns no credentials, signs nothing and does not replay business work', async () => {
  const h = harness(); const challenge = await h.service.issueLoginChallenge(h.primary(), context);
  const before = h.transactions(); h.mode('unknown');
  await assert.rejects(h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof()), { code: 'MFA_COMMIT_UNKNOWN' });
  assert.equal(h.transactions() - before, 1); assert.equal(h.signs(), 0);
  assert.equal(h.state().sessions.length, 1); assert.equal(Object.values(h.state().challenges)[0].state, 'consumed');
  h.mode('normal');
  await assert.rejects(h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof()), { code: 'MFA_CHALLENGE_INVALID' });
  assert.equal(h.signs(), 0); assert.equal(h.state().sessions.length, 1);
});

test('driver callback retries reuse session identity, refresh digest and safe event identity', async () => {
  const h = harness(); const challenge = await h.service.issueLoginChallenge(h.primary(), context);
  h.mode('retry');
  const result = await h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof());
  assert.equal(h.state().sessions.length, 1); assert.equal(h.signs(), 1);
  assert.deepEqual(h.insertedAttempts[0], h.insertedAttempts[1]);
  const successes = h.eventAttempts.filter((row) => row.type === 'login_succeeded');
  assert.deepEqual(successes[0], successes[1]); assert.ok(result.refreshToken);
});

test('null Session stamp and event failure abort proof/challenge/Session/reactivation together', async () => {
  for (const failure of ['stampNull', 'failEvent']) {
    const h = harness({ deactivated: true }); const challenge = await h.service.issueLoginChallenge(h.primary(), context);
    const userBefore = structuredClone(h.state().user); h[failure]();
    await assert.rejects(h.service.verifyLoginChallenge(context, challenge.challengeId, h.proof()), { code: failure === 'stampNull' ? 'MFA_STATE_CHANGED' : 'MFA_SECURITY_STORE_UNAVAILABLE' });
    assert.deepEqual(h.state().user, userBefore); assert.equal(h.state().sessions.length, 0);
    assert.equal(Object.values(h.state().challenges)[0].state, 'pending'); assert.equal(h.signs(), 0);
  }
});

test('current primary snapshot and no-factor flow require no key fallback or session creation', async () => {
  const h = harness({ enrolled: false }); h.dependencies.keys = undefined;
  const service = createMfaManagementService(h.dependencies);
  assert.equal(await service.issueLoginChallenge(h.primary(), context), null);
  assert.equal(h.state().sessions.length, 0); assert.equal(h.state().quotas.length, 0);
  const stale = h.primary(); stale.expectedGeneration--;
  await assert.rejects(service.issueLoginChallenge(stale, context), { code: 'AUTH_INVALID' });
  const corrupt = harness(); delete corrupt.state().user.mfa.state;
  await assert.rejects(corrupt.service.issueLoginChallenge(corrupt.primary(), context), { code: 'MFA_STATE_CHANGED' });
  assert.equal(corrupt.state().sessions.length, 0);
});

test('all factor enforcement survives enrollment flag off; key outage cannot issue session', async () => {
  const h = harness(); h.dependencies.enrollmentEnabled = () => false;
  const service = createMfaManagementService(h.dependencies);
  const challenge = await service.issueLoginChallenge(h.primary(), context);
  await service.verifyLoginChallenge(context, challenge.challengeId, h.proof());
  assert.equal(h.state().sessions.length, 1);
  const unavailable = harness(); const pending = await unavailable.service.issueLoginChallenge(unavailable.primary(), context);
  unavailable.dependencies.keys.getEncryptionKey = async () => { throw new Error('synthetic-private-key-details'); };
  await assert.rejects(unavailable.service.verifyLoginChallenge(context, pending.challengeId, unavailable.proof()), { code: 'MFA_SECURITY_STORE_UNAVAILABLE' });
  assert.equal(unavailable.state().sessions.length, 0); assert.equal(unavailable.signs(), 0);
  assert.equal(unavailable.state().events.at(-1).eventType, 'key_decryption_failed');
});

test('unknown token-key versions commit IP attempts without provider lookups; retained-key outage stays operational', async () => {
  const h = harness();
  let lookups = 0;
  h.dependencies.keys.getTokenKey = async () => { lookups++; return undefined; };
  for (let i = 0; i < 3; i++) {
    await assert.rejects(h.service.verifyLoginChallenge(context, `unretained-v${i}~${'a'.repeat(64)}`, h.proof()),
      { code: 'MFA_CHALLENGE_INVALID' });
  }
  assert.equal(lookups, 0);
  assert.deepEqual(h.state().quotas, ['verification-ip', 'verification-ip', 'verification-ip']);
  assert.ok(!h.calls.includes('discover'));
  assert.equal(h.state().sessions.length, 0);
  const before = h.state().quotas.length;
  await assert.rejects(h.service.verifyLoginChallenge(context, `token-v1~${'a'.repeat(64)}`, h.proof()),
    { code: 'MFA_SECURITY_STORE_UNAVAILABLE' });
  assert.equal(lookups, 1);
  assert.equal(h.state().quotas.length, before);
  for (const metadata of [undefined, () => undefined, async () => true]) {
    h.dependencies.keys.isTokenKeyRetained = metadata;
    await assert.rejects(h.service.verifyLoginChallenge(context, `token-v1~${'a'.repeat(64)}`, h.proof()),
      { code: 'MFA_SECURITY_STORE_UNAVAILABLE' });
  }
  assert.equal(lookups, 1);
});

test('primary repository binds exact verified password or Google identity and preserves legacy generation0', async (t) => {
  const calls = [];
  const session = { inTransaction: () => true };
  t.mock.method(User, 'findOne', (filter) => { const call = { filter }; calls.push(call); return {
    select(value) { call.selection = value; return this; }, session(value) { call.session = value; return this; }, lean: async () => null,
  }; });
  const base = { userId, expectedGeneration: 0, role: 'user', deactivatedAt: null, email: 'synthetic@example.com' };
  await usersRepository.findMfaPrimaryIfCurrent({ ...base, method: 'password', passwordHash: 'verified-digest' }, { session });
  assert.equal(calls[0].filter.passwordHash, 'verified-digest'); assert.equal(calls[0].selection, '+mfa');
  assert.equal(calls[0].session, session); assert.equal(calls[0].filter.$and.length, 1);
  assert.deepEqual(calls[0].filter.$and[0], { $or: [{ sessionGeneration: 0 }, { sessionGeneration: { $exists: false } }] });
  await usersRepository.findMfaPrimaryIfCurrent({ ...base, method: 'google', subject: 'verified-subject' }, { session });
  assert.deepEqual(calls[1].filter.authIdentities, { $elemMatch: { provider: 'google', subject: 'verified-subject' } });
  for (const bad of [{ ...base, method: 'password', passwordHash: { $ne: null } },
    { ...base, method: 'google', subject: 'subject', role: 'admin' }, { ...base, method: 'unknown' }]) {
    assert.throws(() => usersRepository.findMfaPrimaryIfCurrent(bad, { session }));
  }
  assert.equal(calls.length, 2);
});

test('challenge discovery is digest-only, transaction-bound and cannot accept query operators', async () => {
  let captured;
  const session = { inTransaction: () => true };
  const repo = createRepository({ findOne(filter) { captured = filter; return { session(value) {
    assert.equal(value, session); return this;
  }, lean: async () => null }; } });
  assert.throws(() => repo.findByDigest('a'.repeat(64)), /active transaction/);
  assert.throws(() => repo.findByDigest({ $ne: null }, { session }), /digest/);
  await repo.findByDigest('a'.repeat(64), { session });
  assert.deepEqual(captured, { _id: 'a'.repeat(64), purpose: 'login' });
});

test('real Mongoose casts new primary/discovery queries without database execution', async () => {
  const captured = [];
  for (const Model of [User, Challenge]) {
    const original = Model.findOne;
    Model.findOne = function (...args) {
      const query = original.apply(this, args); captured.push([Model, query]);
      return { select(value) { query.select(value); return this; }, session(value) { query.session(value); return this; }, lean: async () => null };
    };
    try {
      const session = { inTransaction: () => true };
      if (Model === User) await usersRepository.findMfaPrimaryIfCurrent({ userId, expectedGeneration: 3, role: 'user',
        deactivatedAt: now, email: 'synthetic@example.com', method: 'password', passwordHash: 'verified-digest' }, { session });
      else await createRepository(Challenge).findByDigest('a'.repeat(64), { session });
    } finally { Model.findOne = original; }
  }
  for (const [Model, query] of captured) assert.doesNotThrow(() => query.cast(Model));
  assert.equal(captured.length, 2);
});
