process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const LegalAcceptance = require('../src/modules/legal/legal-acceptance.model');
const acceptanceRepository = require('../src/modules/legal/legal-acceptance.repository');
const { createAcceptanceWriter, evidenceId } = require('../src/modules/legal/legal-acceptance.service');

const USER_ID = '507f1f77bcf86cd799439011';
const NOW = new Date('2030-01-03T12:00:00.000Z'); // test fixture only
const pair = {
  terms: { version: 'fixture-t1', digest: 'a'.repeat(64), effectiveAt: new Date('2020-01-02T00:00:00.000Z') },
  privacy: { version: 'fixture-p1', digest: 'b'.repeat(64), effectiveAt: new Date('2020-01-02T00:00:00.000Z') },
};
function activeSession(t) {
  // A real driver ClientSession, created without connecting to MongoDB. Only
  // the model connection's client accessor and persistence call are mocked.
  const client = new mongoose.mongo.MongoClient('mongodb://127.0.0.1:27017/reg_consent_test_unused');
  const session = client.startSession();
  session.startTransaction();
  t.mock.method(LegalAcceptance.db, 'getClient', () => client);
  t.after(async () => { await session.endSession(); await client.close(); });
  return { client, session };
}
const evidence = () => ({
  _id: evidenceId(USER_ID, pair.terms.version, pair.terms.digest, pair.privacy.version, pair.privacy.digest),
  userId: USER_ID,
  termsVersion: pair.terms.version,
  termsDigest: pair.terms.digest,
  privacyVersion: pair.privacy.version,
  privacyDigest: pair.privacy.digest,
  acceptedAt: NOW,
  method: 'password_registration',
});

test('evidence schema validates identity, digest, method, time, and excludes secrets', async () => {
  const doc = new LegalAcceptance(evidence());
  await doc.validate();
  for (const field of ['password', 'passwordHash', 'googleIdToken', 'challenge', 'clientAcceptedAt']) {
    assert.equal(LegalAcceptance.schema.path(field), undefined);
  }
  assert.equal(LegalAcceptance.schema.options.strict, 'throw');
  assert.equal(LegalAcceptance.schema.options.autoIndex, false);
  assert.equal(LegalAcceptance.schema.options.autoCreate, false);
  assert.deepEqual(LegalAcceptance.schema.indexes(), []);
  for (const field of ['_id', 'userId', 'termsVersion', 'termsDigest', 'privacyVersion', 'privacyDigest', 'acceptedAt', 'method']) {
    assert.equal(LegalAcceptance.schema.path(field).options.immutable, true);
  }
  for (const invalid of [
    { userId: 'not-an-id' }, { termsDigest: 'bad' }, { privacyDigest: 'bad' },
    { acceptedAt: undefined }, { method: 'unknown' }, { _id: 'f'.repeat(64) },
  ]) await assert.rejects(() => new LegalAcceptance({ ...evidence(), ...invalid }).validate());
  assert.throws(() => new LegalAcceptance({ ...evidence(), googleIdToken: 'secret' }));
  doc.isNew = false;
  await assert.rejects(() => doc.save(), /append-only/);
  await assert.rejects(() => LegalAcceptance.updateOne({ _id: doc._id }, { $set: { method: 'google_account_creation' } }), /append-only/);
  await assert.rejects(() => LegalAcceptance.deleteOne({ _id: doc._id }), /append-only/);
  await assert.rejects(() => doc.deleteOne(), /append-only/);
  await assert.rejects(() => LegalAcceptance.bulkWrite([{ deleteOne: { filter: { _id: doc._id } } }]), /append-only/);
});

test('driver-backed session passes unchanged through policy read and evidence insert', async (t) => {
  const writes = [];
  const { client, session } = activeSession(t);
  assert.ok(session instanceof mongoose.mongo.ClientSession);
  assert.equal(session.client, client);
  t.mock.method(LegalAcceptance, 'create', async (documents, options) => {
    assert.equal(options.session, session);
    writes.push(documents[0]);
    return documents;
  });
  const writer = createAcceptanceWriter({
    reader: { async getCurrentPublishedPair(observed) { assert.equal(observed, session); return pair; } },
    now: () => NOW,
  });
  const result = await writer.recordInTransaction({
    accountUserId: USER_ID, method: 'password_registration', session,
    acceptedAt: new Date(0), password: 'secret', googleIdToken: 'token', challenge: 'raw',
  });
  assert.deepEqual(result, evidence());
  assert.deepEqual(Object.keys(writes[0]).sort(), Object.keys(evidence()).sort());
  assert.equal(writes[0].acceptedAt, NOW);
});

test('writer and repository refuse missing or inactive transaction sessions', async (t) => {
  let called = false;
  const { client, session: genuineSession } = activeSession(t);
  const writer = createAcceptanceWriter({
    reader: { async getCurrentPublishedPair() { called = true; return pair; } },
    acceptanceRepository: { async insertInTransaction() { called = true; } },
  });
  const forged = { client, explicit: true, hasEnded: false, inTransaction: () => true };
  const inactive = client.startSession();
  inactive.inTransaction = () => true; // Method override cannot fake driver transaction state.
  const ended = client.startSession();
  ended.startTransaction();
  await ended.endSession();
  for (const session of [undefined, {}, forged, inactive, ended]) {
    await assert.rejects(() => writer.recordInTransaction({ accountUserId: USER_ID, method: 'password_registration', session }), /active transaction/);
    await assert.rejects(() => acceptanceRepository.insertInTransaction(evidence(), session), /active transaction/);
  }
  await inactive.endSession();
  assert.equal(called, false);
  t.mock.method(LegalAcceptance, 'create', async (docs, options) => {
    assert.deepEqual(docs, [evidence()]);
    assert.ok(options.session.inTransaction());
    return docs;
  });
  assert.deepEqual(await acceptanceRepository.insertInTransaction(evidence(), genuineSession), evidence());
});

test('a real active session from another MongoClient is rejected before policy or persistence', async (t) => {
  const { session: ownerSession } = activeSession(t);
  const foreignClient = new mongoose.mongo.MongoClient('mongodb://127.0.0.1:27017/reg_consent_test_unused');
  const foreignSession = foreignClient.startSession();
  foreignSession.startTransaction();
  t.after(async () => { await foreignSession.endSession(); await foreignClient.close(); });
  let calls = 0;
  const writer = createAcceptanceWriter({
    reader: { async getCurrentPublishedPair() { calls += 1; return pair; } },
    acceptanceRepository: { async insertInTransaction() { calls += 1; } },
  });
  assert.notEqual(foreignSession.client, ownerSession.client);
  await assert.rejects(() => writer.recordInTransaction({
    accountUserId: USER_ID, method: 'password_registration', session: foreignSession,
  }), /active transaction/);
  await assert.rejects(() => acceptanceRepository.insertInTransaction(evidence(), foreignSession), /active transaction/);
  assert.equal(calls, 0);
});

test('a session ended during the policy read cannot reach evidence persistence', async (t) => {
  const { session } = activeSession(t);
  let writes = 0;
  const writer = createAcceptanceWriter({
    reader: { async getCurrentPublishedPair(observed) {
      assert.equal(observed, session);
      await session.endSession();
      return pair;
    } },
    acceptanceRepository: { async insertInTransaction() { writes += 1; } },
  });
  await assert.rejects(() => writer.recordInTransaction({
    accountUserId: USER_ID, method: 'password_registration', session,
  }), /active transaction/);
  assert.equal(writes, 0);
});

test('duplicate user/pair has stable unique _id; duplicate and storage failure never acknowledge success', async (t) => {
  const { session } = activeSession(t);
  const identity = evidenceId(USER_ID, pair.terms.version, pair.terms.digest, pair.privacy.version, pair.privacy.digest);
  assert.equal(identity, evidenceId(USER_ID, pair.terms.version, pair.terms.digest, pair.privacy.version, pair.privacy.digest));
  assert.notEqual(identity, evidenceId('507f1f77bcf86cd799439012', pair.terms.version, pair.terms.digest, pair.privacy.version, pair.privacy.digest));
  assert.notEqual(identity, evidenceId(USER_ID, 'fixture-t2', pair.terms.digest, pair.privacy.version, pair.privacy.digest));
  assert.notEqual(identity, evidenceId(USER_ID, pair.terms.version, pair.terms.digest, pair.privacy.version, 'c'.repeat(64)));
  const writer = (error) => createAcceptanceWriter({
    reader: { async getCurrentPublishedPair() { return pair; } },
    acceptanceRepository: { async insertInTransaction() { throw error; } },
  });
  await assert.rejects(() => writer({ code: 11000 }).recordInTransaction({ accountUserId: USER_ID, method: 'password_registration', session }), { code: 'LEGAL_ACCEPTANCE_DUPLICATE' });
  const outage = new Error('storage outage');
  await assert.rejects(() => writer(outage).recordInTransaction({ accountUserId: USER_ID, method: 'password_registration', session }), (error) => error === outage);
});

test('unpublished policy and invalid acquisition input fail before persistence', async (t) => {
  let writes = 0;
  const { session } = activeSession(t);
  const writer = createAcceptanceWriter({
    reader: { async getCurrentPublishedPair() { throw Object.assign(new Error('unavailable'), { code: 'LEGAL_POLICY_UNAVAILABLE' }); } },
    acceptanceRepository: { async insertInTransaction() { writes += 1; } },
  });
  await assert.rejects(() => writer.recordInTransaction({ accountUserId: USER_ID, method: 'password_registration', session }), { code: 'LEGAL_POLICY_UNAVAILABLE' });
  await assert.rejects(() => writer.recordInTransaction({ accountUserId: 'unknown', method: 'password_registration', session }), TypeError);
  await assert.rejects(() => writer.recordInTransaction({ accountUserId: USER_ID, method: 'google_link', session }), TypeError);
  assert.equal(writes, 0);
});

test('a server clock rollback before policy effect cannot write evidence', async (t) => {
  let writes = 0;
  const { session } = activeSession(t);
  const writer = createAcceptanceWriter({
    reader: { async getCurrentPublishedPair() { return pair; } },
    now: () => new Date('2019-12-31T23:59:59.000Z'),
    acceptanceRepository: { async insertInTransaction() { writes += 1; } },
  });
  await assert.rejects(() => writer.recordInTransaction({
    accountUserId: USER_ID, method: 'password_registration', session,
  }), { code: 'LEGAL_POLICY_UNAVAILABLE' });
  assert.equal(writes, 0);
});
