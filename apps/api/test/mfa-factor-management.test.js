'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../src/modules/users/user.model');
const Session = require('../src/modules/sessions/session.model');
const users = require('../src/modules/users/user.repository');
const sessions = require('../src/modules/sessions/session.repository');
const { encryptSecret } = require('../src/modules/auth/mfa-encryption');
const { generateCodes } = require('../src/modules/auth/recovery-code');
const now = new Date('2026-10-18T00:00:00.000Z');
const transaction = { inTransaction: () => true };
const options = { session: transaction };
const userId = '507f1f77bcf86cd799439011';
const binding = { userId, expectedGeneration: 3, factorVersion: 1, enabled: true, role: 'user', deactivatedAt: null };
const inactive = { ...binding, factorVersion: 0, enabled: false };
const envelope = (purpose = 'totp-active', factorVersion = 2) => encryptSecret({ userId, factorVersion, purpose,
  secret: Buffer.alloc(20, 1), key: Buffer.alloc(32, 2), keyId: 'synthetic-v1' });
const codes = (factorVersion = 2) => generateCodes({ userId, factorVersion, now, pepper: Buffer.alloc(32, 3), keyVersion: 'synthetic-v1' }).records;
const pending = (purpose = 'totp-enroll', version = 0) => ({ ...envelope(purpose, version + 1), purpose,
  tokenDigest: 'a'.repeat(64), createdAt: now, expiresAt: new Date(+now + 300000), attempts: 0,
  expectedGeneration: 3, expectedFactorVersion: version });
function captureWrites(t, model) {
  const calls = [];
  t.mock.method(model, 'findOneAndUpdate', (filter, update, opts) => {
    const call = { filter, update, options: opts }; calls.push(call);
    return { select(value) { call.selection = value; return this; }, lean: async () => ({ _id: userId }) };
  });
  return calls;
}

test('MFA account and session primitives refuse missing transactions before model calls', async (t) => {
  const calls = captureWrites(t, User);
  const sessionCalls = captureWrites(t, Session);
  for (const session of [undefined, {}, { inTransaction: () => false }]) {
    const opts = { session };
    assert.throws(() => users.findMfaStateById(userId, opts), /active transaction/);
    assert.throws(() => users.consumeMfaProof(binding, { type: 'totp', step: 1 }, opts), /active transaction/);
    await assert.rejects(users.stageMfaPending(inactive, pending(), opts), /active transaction/);
    assert.throws(() => users.recordInvalidMfaPendingProof(inactive, 'a'.repeat(64), 'totp-enroll', opts), /active transaction/);
    await assert.rejects(users.activateMfaPending(inactive, {}, opts), /active transaction/);
    assert.throws(() => users.disableMfaFactor(binding, opts), /active transaction/);
    await assert.rejects(users.replaceMfaRecoveryCodes(binding, codes(), opts), /active transaction/);
    assert.throws(() => users.reactivateMfaLogin(binding, opts), /active transaction/);
    assert.throws(() => sessions.fenceMfaManagementSession({}, opts), /active transaction/);
    await assert.rejects(sessions.insertMfaSession({}, opts), /active transaction/);
  }
  assert.equal(calls.length + sessionCalls.length, 0);
});

test('factor state is selected only through explicit transaction-scoped lookup', async (t) => {
  let selected, usedSession, id;
  t.mock.method(User, 'findById', (value) => { id = value; return {
    select(value) { selected = value; return this; }, session(value) { usedSession = value; return this; }, lean: async () => ({}),
  }; });
  await users.findMfaStateById(userId, options);
  assert.equal(id, userId); assert.equal(selected, '+mfa'); assert.equal(usedSession, transaction);
  assert.throws(() => users.findMfaStateById({ $ne: null }, options), /user ID/);
});

test('accepted TOTP writes bind generation/version/account snapshot and database-time window', async (t) => {
  const calls = captureWrites(t, User);
  await users.consumeMfaProof(binding, { type: 'totp', step: 60000000 }, options);
  const call = calls[0];
  assert.deepEqual(call.filter.$and, [{ sessionGeneration: 3 }, { 'mfa.factorVersion': 1 }, { 'mfa.state': 'enabled' }]);
  assert.deepEqual(call.filter.deactivatedAt, { $exists: false });
  assert.equal(call.filter.role, 'user'); assert.equal(call.filter.status, 'active');
  assert.deepEqual(call.filter['mfa.totp.lastAcceptedTotpStep'], { $lt: 60000000 });
  assert.match(JSON.stringify(call.filter.$expr), /\$\$NOW/);
  assert.equal(call.update.$set['mfa.totp.lastAcceptedTotpStep'], 60000000);
  assert.equal(call.options.session, transaction); assert.equal(call.selection, '+mfa');
  for (const change of [{ userId: { $ne: null } }, { expectedGeneration: undefined }, { enabled: undefined },
    { factorVersion: 0 }, { role: { $ne: null } }, { deactivatedAt: undefined }]) {
    assert.throws(() => users.consumeMfaProof({ ...binding, ...change }, { type: 'totp', step: 1 }, options), /binding/);
  }
  assert.equal(calls.length, 1);
});

test('recovery consumption conditionally removes exactly one full verifier identity', async (t) => {
  const calls = captureWrites(t, User);
  const record = codes(1)[0];
  await users.consumeMfaProof(binding, { type: 'recovery', record }, options);
  const { createdAt, ...match } = record;
  assert.deepEqual(calls[0].filter['mfa.recoveryCodes'], { $elemMatch: match });
  assert.deepEqual(calls[0].update, { $pull: { 'mfa.recoveryCodes': match } });
  assert.throws(() => users.consumeMfaProof(binding, { type: 'recovery', record: { ...record, verifier: { $ne: null } } }, options), /record/);
  assert.equal(calls.length, 1);
});

test('pending initiation validates exact schema and cannot overwrite live pending state', async (t) => {
  const calls = captureWrites(t, User);
  await users.stageMfaPending(inactive, pending(), options);
  await users.stageMfaPending(binding, pending('totp-replace', 1), options);
  assert.equal(calls[0].update.$set['mfa.pending'].purpose, 'totp-enroll');
  assert.equal(calls[1].update.$set['mfa.pending'].purpose, 'totp-replace');
  assert.match(JSON.stringify(calls[1].filter.$and.at(-2)), /expiresAt.*\$\$NOW/);
  assert.deepEqual(calls[0].filter.$and.at(-1).$expr.$and, [
    { $lte: [now, '$$NOW'] }, { $gt: [new Date(+now + 300000), '$$NOW'] },
  ]);
  for (const change of [{ purpose: 'unknown' }, { purpose: 'totp-replace' }, { attempts: 1 },
    { expectedGeneration: 4 }, { expectedFactorVersion: 2 }, { ciphertext: 'plaintext' },
    { expiresAt: new Date(+now + 300001) }, { plaintextSeed: 'forbidden' }]) {
    await assert.rejects(users.stageMfaPending(inactive, { ...pending(), ...change }, options));
  }
  assert.equal(calls.length, 2);
});

test('pending failure and confirmation share purpose/version/generation/expiry/attempt fences', async (t) => {
  const calls = captureWrites(t, User);
  await users.recordInvalidMfaPendingProof(binding, 'a'.repeat(64), 'totp-replace', options);
  await users.activateMfaPending(binding, { tokenDigest: 'a'.repeat(64), purpose: 'totp-replace',
    totp: { ...envelope(), lastAcceptedTotpStep: 60000000 }, recoveryCodes: codes() }, options);
  for (const call of calls) {
    assert.equal(call.filter['mfa.pending.expectedGeneration'], 3);
    assert.equal(call.filter['mfa.pending.expectedFactorVersion'], 1);
    assert.equal(call.filter['mfa.pending.purpose'], 'totp-replace');
    assert.deepEqual(call.filter['mfa.pending.attempts'], { $lt: 5 });
    assert.match(JSON.stringify(call.filter.$expr), /expiresAt.*\$\$NOW/);
  }
  assert.equal(calls[0].options.updatePipeline, true);
  const changed = calls[1].update;
  assert.equal(changed.$inc.sessionGeneration, 1);
  assert.equal(changed.$set.mfa.state, 'enabled');
  assert.equal(changed.$set.mfa.factorVersion, 2);
  assert.equal(changed.$set.mfa.pending, undefined);
  assert.equal(changed.$set.mfa.totp.lastAcceptedTotpStep, 60000000);
  assert.equal(changed.$set.mfa.recoveryCodes.length, 10);
  assert.match(JSON.stringify(calls[1].filter.$expr), /30000/);
  await assert.rejects(users.activateMfaPending(binding, { tokenDigest: 'a'.repeat(64), purpose: 'totp-replace',
    totp: { ...envelope(), lastAcceptedTotpStep: 1 }, recoveryCodes: [] }, options), /Ten/);
});

test('disable and recovery regeneration advance generation and remove pending state', async (t) => {
  const calls = captureWrites(t, User);
  await users.disableMfaFactor(binding, options);
  await users.replaceMfaRecoveryCodes(binding, codes(1), options);
  assert.deepEqual(calls[0].update, { $set: { mfa: { factorVersion: 1 } }, $inc: { sessionGeneration: 1 } });
  assert.deepEqual(calls[1].update.$unset, { 'mfa.pending': 1 });
  assert.equal(calls[1].update.$inc.sessionGeneration, 1);
  assert.equal(calls[1].update.$set['mfa.recoveryCodes'].length, 10);
  const duplicate = codes(1); duplicate[9] = duplicate[0];
  await assert.rejects(users.replaceMfaRecoveryCodes(binding, duplicate, options));
  const unknown = codes(1); unknown[0].plaintextCode = 'forbidden';
  await assert.rejects(users.replaceMfaRecoveryCodes(binding, unknown, options));
  assert.equal(calls.length, 2);
});

test('enrolled reactivation is a state/generation/factor CAS and advances generation', async (t) => {
  const calls = captureWrites(t, User);
  await users.reactivateMfaLogin({ ...binding, deactivatedAt: now }, options);
  assert.equal(calls[0].filter.deactivatedAt, now);
  assert.deepEqual(calls[0].update, { $unset: { deactivatedAt: 1 }, $inc: { sessionGeneration: 1 } });
  assert.throws(() => users.reactivateMfaLogin(binding, options), /deactivated/);
});

test('management session fencing checks DB time, generation, revocation and recent full auth', async (t) => {
  const calls = captureWrites(t, Session);
  const input = { sessionId: userId, userId, securityGeneration: 3, requireRecent: true };
  await sessions.fenceMfaManagementSession(input, options);
  const call = calls[0];
  assert.equal(call.filter.userId, userId); assert.equal(call.filter.revokedAt, null);
  assert.deepEqual(call.filter.$or, [{ securityGeneration: 3 }]);
  assert.match(JSON.stringify(call.filter.$expr), /primaryAuthenticatedAt.*300000/);
  assert.deepEqual(call.update, { $currentDate: { lastUsedAt: true } });
  await sessions.fenceMfaManagementSession({ ...input, requireRecent: false, securityGeneration: 0 }, options);
  assert.equal(calls[1].filter.$expr.$and.length, 1);
  assert.deepEqual(calls[1].filter.$or, [{ securityGeneration: 0 }, { securityGeneration: { $exists: false } }]);
});

test('new MFA sessions insert once then stamp DB full-auth time inside same transaction', async (t) => {
  let inserted;
  t.mock.method(Session, 'create', async (data, opts) => { inserted = { data, options: opts }; });
  const calls = captureWrites(t, Session);
  const data = { _id: userId, userId, securityGeneration: 3, mfaChallengeId: 'a'.repeat(64),
    refreshTokenHash: 'b'.repeat(64), expiresAt: new Date(+now + 1000000) };
  await sessions.insertMfaSession(data, options);
  assert.deepEqual(inserted.data, [data]); assert.equal(inserted.options.session, transaction);
  assert.equal(calls[0].options.session, transaction);
  assert.equal(calls[0].options.upsert, undefined);
  assert.equal(calls[0].options.updatePipeline, true);
  assert.deepEqual(calls[0].update[0].$set, { securityIssuedAt: '$$NOW', primaryAuthenticatedAt: '$$NOW' });
  await assert.rejects(sessions.insertMfaSession({ ...data, primaryAuthenticatedAt: now }, options), /preallocated/);
});

test('real Mongoose constructs and casts all new conditional queries without DB execution', async () => {
  for (const Model of [User, Session]) {
    const original = Model.findOneAndUpdate;
    const queries = [];
    Model.findOneAndUpdate = function (...args) {
      const query = original.apply(this, args); queries.push(query);
      return { select(value) { query.select(value); return this; }, lean: async () => ({}) };
    };
    const create = Model.create;
    if (Model === Session) Model.create = async () => [];
    try {
      if (Model === User) {
        await users.consumeMfaProof(binding, { type: 'totp', step: 60000000 }, options);
        await users.consumeMfaProof(binding, { type: 'recovery', record: codes(1)[0] }, options);
        await users.stageMfaPending(inactive, pending(), options);
        await users.recordInvalidMfaPendingProof(inactive, 'a'.repeat(64), 'totp-enroll', options);
        await users.activateMfaPending(inactive, { tokenDigest: 'a'.repeat(64), purpose: 'totp-enroll',
          totp: { ...envelope('totp-active', 1), lastAcceptedTotpStep: 60000000 }, recoveryCodes: codes(1) }, options);
        await users.disableMfaFactor(binding, options);
        await users.replaceMfaRecoveryCodes(binding, codes(1), options);
        await users.reactivateMfaLogin({ ...binding, deactivatedAt: now }, options);
      } else {
        await sessions.fenceMfaManagementSession({ sessionId: userId, userId, securityGeneration: 3, requireRecent: true }, options);
        await sessions.insertMfaSession({ _id: userId, userId, refreshTokenHash: 'b'.repeat(64), mfaChallengeId: 'a'.repeat(64),
          securityGeneration: 3, expiresAt: new Date(+now + 1000000) }, options);
      }
      for (const query of queries) { query.cast(Model); query._castUpdate(query.getUpdate()); }
      assert.equal(queries.length, Model === User ? 8 : 2);
    } finally { Model.findOneAndUpdate = original; Model.create = create; }
  }
});

test('no MFA key resolver is configured by default, so server startup can refuse enrollment without custody', () => {
  const authService = require('../src/modules/auth/auth.service');
  assert.equal(typeof authService.hasMfaKeyResolver, 'function');
  assert.equal(authService.hasMfaKeyResolver(), false);
});
