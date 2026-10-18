process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const LegalPolicy = require('../src/modules/legal/legal-policy.model');
const policyRepository = require('../src/modules/legal/legal-policy.repository');
const { createPolicyReader } = require('../src/modules/legal/legal-policy.service');

const EFFECTIVE_AT = new Date('2020-01-02T00:00:00.000Z'); // test fixture only
const fixture = (kind, version, body) => ({
  kind, version, body, digest: LegalPolicy.digestBody(body), effectiveAt: EFFECTIVE_AT,
});
const terms = fixture('terms', 'fixture-t1', 'Test terms fixture.');
const privacy = fixture('privacy', 'fixture-p1', 'Test privacy fixture.');
const approved = (document) => ({
  kind: document.kind, version: document.version, digest: document.digest, effectiveAt: document.effectiveAt,
});

test('exact body digest, identity, immutable fields and no startup indexes', async () => {
  const doc = new LegalPolicy(terms);
  await doc.validate();
  assert.equal(doc._id, LegalPolicy.policyId('terms', 'fixture-t1'));
  assert.deepEqual(LegalPolicy.schema.indexes(), []);
  assert.equal(LegalPolicy.schema.options.autoIndex, false);
  assert.equal(LegalPolicy.schema.options.autoCreate, false);
  for (const name of ['_id', 'kind', 'version', 'body', 'digest', 'effectiveAt']) {
    assert.equal(LegalPolicy.schema.path(name).options.immutable, true);
  }
  doc.isNew = false;
  await assert.rejects(() => doc.save(), /append-only/);
  await assert.rejects(() => LegalPolicy.updateOne({ _id: doc._id }, { $set: { body: 'changed' } }), /append-only/);
  await assert.rejects(() => LegalPolicy.deleteOne({ _id: doc._id }), /append-only/);
  await assert.rejects(() => doc.deleteOne(), /append-only/);
  await assert.rejects(() => LegalPolicy.bulkWrite([{ deleteOne: { filter: { _id: doc._id } } }]), /append-only/);
});

test('digest and identity validation reject altered historical policy bytes', async () => {
  await assert.rejects(() => new LegalPolicy({ ...terms, body: 'Changed' }).validate(), /digest/);
  await assert.rejects(() => new LegalPolicy({ ...terms, digest: 'a'.repeat(64) }).validate(), /digest/);
  await assert.rejects(() => new LegalPolicy({ ...terms, _id: 'b'.repeat(64) }).validate(), /identity/);
  await assert.rejects(() => new LegalPolicy({ ...terms, version: 'bad version' }).validate());
  assert.notEqual(LegalPolicy.digestBody('a\r\nb'), LegalPolicy.digestBody('a\nb'));
});

test('historical lookup and current pair require exact approval and verified stored bytes', async () => {
  const documents = [terms, privacy];
  const calls = [];
  const reader = createPolicyReader({
    approvedDocuments: documents.map(approved),
    currentPair: { terms: approved(terms), privacy: approved(privacy) },
    policyRepository: {
      async findByIdentity(kind, version, session) {
        calls.push({ kind, version, session });
        return documents.find((doc) => doc.kind === kind && doc.version === version);
      },
    },
  });
  const session = { marker: 'transaction' };
  const result = await reader.getCurrentPublishedPair(session);
  assert.equal(result.terms.body, terms.body);
  assert.equal(result.privacy.body, privacy.body);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.session === session));
  await assert.rejects(() => reader.getHistoricalDocument('terms', 'unknown'), { code: 'LEGAL_POLICY_UNAVAILABLE' });
});

test('production reader is unpublished; tampered, missing and unapproved documents fail closed', async () => {
  const productionReader = require('../src/modules/legal/legal-policy.service');
  await assert.rejects(() => productionReader.getCurrentPublishedPair(), { code: 'LEGAL_POLICY_UNAVAILABLE' });
  await assert.rejects(() => productionReader.getHistoricalDocument('terms', 'fixture-t1'), { code: 'LEGAL_POLICY_UNAVAILABLE' });

  for (const stored of [null, { ...terms, body: 'tampered' }, { ...terms, body: undefined }, { ...terms, digest: 'a'.repeat(64) }]) {
    const reader = createPolicyReader({
      approvedDocuments: [approved(terms), approved(privacy)],
      currentPair: { terms: approved(terms), privacy: approved(privacy) },
      policyRepository: { async findByIdentity(kind) { return kind === 'terms' ? stored : privacy; } },
    });
    await assert.rejects(() => reader.getCurrentPublishedPair(), { code: 'LEGAL_POLICY_UNAVAILABLE' });
  }
  const unapprovedPair = createPolicyReader({
    approvedDocuments: [approved(terms)],
    currentPair: { terms: approved(terms), privacy: approved(privacy) },
    policyRepository: { async findByIdentity(kind) { return kind === 'terms' ? terms : privacy; } },
  });
  await assert.rejects(() => unapprovedPair.getCurrentPublishedPair(), { code: 'LEGAL_POLICY_UNAVAILABLE' });
});

test('future effective date and ambiguous approval entries never become current', async () => {
  const store = { async findByIdentity(kind) { return kind === 'terms' ? terms : privacy; } };
  const future = createPolicyReader({
    approvedDocuments: [approved(terms), approved(privacy)],
    currentPair: { terms: approved(terms), privacy: approved(privacy) },
    policyRepository: store,
    now: () => new Date('2019-01-01T00:00:00.000Z'),
  });
  await assert.rejects(() => future.getCurrentPublishedPair(), { code: 'LEGAL_POLICY_UNAVAILABLE' });
  await assert.rejects(() => future.getHistoricalDocument('terms', 'fixture-t1'), { code: 'LEGAL_POLICY_UNAVAILABLE' });
  const ambiguous = createPolicyReader({
    approvedDocuments: [approved(terms), approved(terms), approved(privacy)],
    currentPair: { terms: approved(terms), privacy: approved(privacy) },
    policyRepository: store,
  });
  await assert.rejects(() => ambiguous.getCurrentPublishedPair(), { code: 'LEGAL_POLICY_UNAVAILABLE' });
});

test('repository reads by deterministic identity and passes an optional session', async (t) => {
  let filter; let attached;
  t.mock.method(LegalPolicy, 'findOne', (value) => {
    filter = value;
    return { session(value) { attached = value; return this; }, lean() { return terms; } };
  });
  const session = {};
  assert.equal(await policyRepository.findByIdentity('terms', 'fixture-t1', session), terms);
  assert.deepEqual(filter, {
    _id: LegalPolicy.policyId('terms', 'fixture-t1'), kind: 'terms', version: 'fixture-t1',
  });
  assert.equal(attached, session);
});
