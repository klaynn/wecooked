'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Challenge = require('../src/modules/auth/mfa-challenge.model');
const { createRepository } = require('../src/modules/auth/mfa-challenge.repository');
const migration = require('../scripts/migrate-mfa-indexes');
const start = new Date('2026-10-18T00:00:00.000Z');
const binding = { challengeDigest: 'a'.repeat(64), userId: '507f1f77bcf86cd799439011', factorVersion: 1,
  expectedGeneration: 3, primaryAuthMethod: 'password', roleSnapshot: 'user', statusSnapshot: 'active',
  deactivatedAtSnapshot: null, clientFamily: 'mobile' };
const input = () => ({ ...binding, _id: binding.challengeDigest, purpose: 'login', createdAt: start,
  expiresAt: new Date(+start + 300_000), state: 'pending', attempts: 0 });
class TestSession { inTransaction() { return true; } }
const session = new TestSession();

test('challenge persistence disables automatic writes and declares only cleanup TTL', async () => {
  const data = input(); delete data.challengeDigest;
  await new Challenge(data).validate();
  assert.equal(Challenge.schema.options.autoCreate, false);
  assert.equal(Challenge.schema.options.autoIndex, false);
  assert.deepEqual(Challenge.schema.indexes(), [[{ expiresAt: 1 }, { name: 'mfa_challenge_expiry_ttl', expireAfterSeconds: 0 }]]);
  for (const changed of [{ expiresAt: new Date(+start + 300_001) }, { attempts: 6 },
    { expectedGeneration: 1.1 }, { factorVersion: 0 }, { statusSnapshot: 'suspended' }, { clientFamily: 'untrusted' }]) {
    await assert.rejects(new Challenge({ ...data, ...changed }).validate());
  }
  for (const forbidden of ['token', 'password', 'email', 'secret', 'refreshToken']) {
    assert.throws(() => new Challenge({ ...data, [forbidden]: 'sensitive' }), /not in schema/);
  }
});

test('every challenge operation is fully bound and fails closed before model work', async () => {
  let calls = 0;
  const model = new Proxy({}, { get() { calls++; throw new Error('must not call model'); } });
  const repo = createRepository(model);
  for (const transaction of [undefined, {}, { inTransaction: () => false }]) {
    await assert.rejects(repo.createChallenge(input(), { session: transaction }), /active transaction/);
    assert.throws(() => repo.consumeChallenge(binding, { session: transaction }), /active transaction/);
    assert.throws(() => repo.recordInvalidProof(binding, { session: transaction }), /active transaction/);
  }
  for (const key of Object.keys(binding)) {
    const missing = { ...binding }; delete missing[key];
    assert.throws(() => repo.findPending(missing, { session }), /explicit MFA challenge binding/);
  }
  assert.throws(() => repo.findPending({ ...binding, challengeDigest: { $ne: null } }, { session }), /binding/);
  assert.throws(() => repo.invalidatePendingForUser({ $ne: null }, { session }), /user ID/);
  assert.equal(calls, 0);
});

test('challenge consume and failed-proof writes carry transaction and database-time expiry', async () => {
  const calls = [];
  const model = {
    findOneAndUpdate: (filter, update, options) => { calls.push({ filter, update, options }); return { lean: async () => null }; },
  };
  const repo = createRepository(model);
  assert.equal(await repo.consumeChallenge(binding, { session }), null);
  assert.equal(await repo.recordInvalidProof(binding, { session }), null);
  for (const call of calls) {
    assert.equal(call.options.session, session);
    assert.equal(call.options.returnDocument, 'after');
    assert.equal(call.options.updatePipeline, true);
    assert.equal(call.filter.purpose, 'login');
    assert.equal(call.filter.expectedGeneration, 3);
    assert.equal(call.filter.factorVersion, 1);
    assert.equal(call.filter.deactivatedAtSnapshot, null);
    assert.equal(call.filter.state, 'pending');
    assert.deepEqual(call.filter.attempts, { $lt: 5 });
    assert.deepEqual(call.filter.$expr, { $and: [{ $lte: ['$createdAt', '$$NOW'] }, { $gt: ['$expiresAt', '$$NOW'] }] });
    assert.equal(call.filter._id, binding.challengeDigest);
    for (const [key, value] of Object.entries(binding)) if (key !== 'challengeDigest') assert.equal(call.filter[key], value);
  }
  assert.deepEqual(calls[0].update, [{ $set: { state: 'consumed', consumedAt: '$$NOW' } }]);
  assert.deepEqual(calls[1].update[0], { $set: { attempts: { $add: ['$attempts', 1] } } });
  assert.deepEqual(calls[1].update[1].$set.state, { $cond: [{ $gte: ['$attempts', 5] }, 'failed', 'pending'] });
});

test('creation and invalidation keep caller transaction and fixed initial state', async () => {
  const writes = [];
  const repo = createRepository({ create: async (rows, options) => { writes.push({ rows, options }); return rows; },
    updateMany: async (filter, update, options) => { writes.push({ filter, update, options }); return { modifiedCount: 0 }; } });
  const data = input(); delete data.challengeDigest;
  assert.equal(await repo.createChallenge(data, { session }), data);
  await assert.rejects(repo.createChallenge({ ...data, attempts: 1 }, { session }), /unconsumed/);
  await repo.invalidatePendingForUser(binding.userId, { session });
  assert.equal(writes.length, 2);
  assert.equal(writes[0].options.session, session);
  assert.equal(writes[1].options.session, session);
  assert.deepEqual(writes[1].filter, { userId: binding.userId, state: 'pending' });
});

test('actual Mongoose accepts and casts both update pipelines without database execution', () => {
  const repo = createRepository();
  for (const operation of ['consumeChallenge', 'recordInvalidProof']) {
    // No await, exec(), or connection: construct and cast using the real model
    // so a mock cannot hide unsupported driver/library option combinations.
    const query = repo[operation](binding, { session });
    assert.equal(query.mongooseOptions().updatePipeline, true);
    assert.equal(query.getOptions().session, session);
    assert.ok(Array.isArray(query.getUpdate()));
    const cast = query.cast(Challenge);
    assert.equal(String(cast.userId), binding.userId);
    assert.equal(cast._id, binding.challengeDigest);
    assert.deepEqual(cast.$expr, { $and: [{ $lte: ['$createdAt', '$$NOW'] }, { $gt: ['$expiresAt', '$$NOW'] }] });
  }
});

function migrationCollections() {
  return Object.fromEntries(migration.INDEX_SETS.map((set) => {
    const indexes = [];
    const writes = [];
    return [set.collectionName, { collectionName: set.collectionName, indexes, writes,
      listIndexes: () => ({ toArray: async () => indexes }),
      async createIndex(key, options) {
        writes.push({ key, options });
        indexes.push({ key, ...options, collation: options.collation ?? { locale: 'en', strength: 2 } });
      },
    }];
  }));
}

test('MFA index dry-run is read-only; apply creates only four additive exact indexes and reruns cleanly', async () => {
  const collections = migrationCollections();
  const logger = { log() {} };
  const dry = await migration.migrateIndexes({ collections, logger });
  assert.equal(dry.reports.reduce((sum, row) => sum + row.missing.length, 0), 4);
  assert.equal(Object.values(collections).flatMap((collection) => collection.writes).length, 0);
  await migration.migrateIndexes({ collections, apply: true, logger });
  for (const set of migration.INDEX_SETS) {
    const collection = collections[set.collectionName];
    assert.equal(collection.writes.length, 1);
    assert.equal(migration.exactIndex(collection.indexes[0], set.indexes[0]), true);
    assert.deepEqual(collection.writes[0].options.collation, { locale: 'simple' });
  }
  assert.equal(collections.sessions.indexes[0].sparse, true);
  assert.equal(collections.sessions.indexes[0].unique, true);
  assert.equal(collections.mfasecurityevents.indexes[0].expireAfterSeconds, undefined);
  const repeat = await migration.migrateIndexes({ collections, apply: true, logger });
  assert.ok(repeat.reports.every((row) => row.created.length === 0));
  assert.equal(Object.values(collections).flatMap((collection) => collection.writes).length, 4);
});

test('all MFA index drift including the last collection blocks every creation before writes', async () => {
  for (const set of migration.INDEX_SETS) {
    const required = set.indexes[0];
    for (const drift of [{ hidden: true }, { collation: { locale: 'en', strength: 2 } },
      { unique: !required.unique }, { sparse: !required.sparse }, { name: 'other_name' },
      { partialFilterExpression: { active: true } }, { expireAfterSeconds: 99 }]) {
      const collections = migrationCollections();
      collections[set.collectionName].indexes.push({ ...required, ...drift });
      await assert.rejects(migration.migrateIndexes({ collections, apply: true, logger: { log() {} } }), /MFA_INDEX_DRIFT/);
      assert.equal(Object.values(collections).flatMap((collection) => collection.writes).length, 0);
    }
  }
});

test('migration target gate refuses production, credentials, remote hosts and database/replica drift before connection', async () => {
  const good = 'mongodb://127.0.0.1:28119/wecooked_sec2_qa?replicaSet=wc_sec2_acceptance&directConnection=true';
  assert.doesNotThrow(() => migration.assertTarget('test', good));
  for (const bad of [good.replace('127.0.0.1', 'remote.example'), good.replace('wecooked_sec2_qa', 'wecooked_dev'),
    good.replace('wc_sec2_acceptance', 'wc_acceptance'), good.replace('127.0.0.1', 'user:pass@127.0.0.1'),
    good + '&tls=false', good + '&replicaSet=other', good + '#unexpected']) {
    assert.throws(() => migration.assertTarget('test', bad), /ISOLATED_TARGET_REQUIRED/);
  }
  let connected = false;
  await assert.rejects(migration.runMigrationCommand({ argv: ['--apply'], nodeEnv: 'test', uri: good,
    confirm: async () => false, connect: async () => { connected = true; } }), /OPERATOR_CONFIRMATION_REQUIRED/);
  await assert.rejects(migration.runMigrationCommand({ argv: [], nodeEnv: 'production', uri: good,
    connect: async () => { connected = true; } }), /ISOLATED_TARGET_REQUIRED/);
  assert.equal(connected, false);
});

test('optional User factors validate encrypted envelopes without backfill or secret JSON exposure', async () => {
  const User = require('../src/modules/users/user.model');
  const { encryptSecret } = require('../src/modules/auth/mfa-encryption');
  const { generateCodes } = require('../src/modules/auth/recovery-code');
  const userId = '507f1f77bcf86cd799439011';
  const base = { _id: userId, name: 'Synthetic User', email: 'synthetic@example.com', passwordHash: 'synthetic-hash' };
  const encrypted = encryptSecret({ secret: Buffer.alloc(20, 1), keyId: 'development-v1', key: Buffer.alloc(32, 2),
    userId, factorVersion: 1, purpose: 'totp-active' });
  const records = generateCodes({ pepper: Buffer.alloc(32, 3), keyVersion: 'development-pepper-v1',
    userId, factorVersion: 1, now: start }).records;
  const enabled = { factorVersion: 1, state: 'enabled', totp: { ...encrypted, lastAcceptedTotpStep: 1 }, recoveryCodes: records };
  const legacy = new User(base);
  await legacy.validate();
  assert.equal(legacy.mfa, undefined);
  assert.equal(User.schema.path('mfa').options.select, false);
  const enrolled = new User({ ...base, mfa: enabled });
  await enrolled.validate();
  assert.equal(enrolled.toJSON().mfa, undefined);
  assert.equal(enrolled.toObject().mfa.factorVersion, 1);
  for (const changed of [{ factorVersion: 0 }, { totp: undefined }, { recoveryCodes: undefined },
    { state: undefined }, { recoveryCodes: [...records, records[0]] },
    { totp: { ...enabled.totp, nonce: 'invalid' } }, { totp: { ...enabled.totp, lastAcceptedTotpStep: 0.5 } }]) {
    await assert.rejects(new User({ ...base, mfa: { ...enabled, ...changed } }).validate());
  }
  const unknown = new User({ ...base, mfa: { ...enabled, plaintextSeed: 'forbidden' } });
  await assert.rejects(unknown.validate());
  await new User({ ...base, mfa: { factorVersion: 2 } }).validate(); // disabled version is retained
  assert.ok(User.schema.indexes().every(([, options]) => options.expireAfterSeconds === undefined));
});

test('pending factor lifetime, purpose and expected version are bound to active state', async () => {
  const User = require('../src/modules/users/user.model');
  const { encryptSecret } = require('../src/modules/auth/mfa-encryption');
  const userId = '507f1f77bcf86cd799439011';
  const envelope = encryptSecret({ secret: Buffer.alloc(20, 1), keyId: 'development-v1', key: Buffer.alloc(32, 2),
    userId, factorVersion: 1, purpose: 'totp-enroll' });
  const base = { _id: userId, name: 'Synthetic User', email: 'synthetic@example.com', passwordHash: 'synthetic-hash' };
  const pending = { ...envelope, purpose: 'totp-enroll', tokenDigest: 'a'.repeat(64), createdAt: start,
    expiresAt: new Date(+start + 300000), attempts: 0, expectedGeneration: 0, expectedFactorVersion: 0 };
  await new User({ ...base, mfa: { factorVersion: 0, pending } }).validate();
  for (const changed of [{ purpose: 'totp-replace' }, { expectedFactorVersion: 1 }, { attempts: 6 },
    { expiresAt: new Date(+start + 300001) }, { lastAcceptedTotpStep: 1.5 }]) {
    await assert.rejects(new User({ ...base, mfa: { factorVersion: 0, pending: { ...pending, ...changed } } }).validate());
  }
});

test('Session keeps legacy shape; challenge identity is optional, hidden and migration-owned', async () => {
  const Session = require('../src/modules/sessions/session.model');
  const base = { userId: binding.userId, refreshTokenHash: 'synthetic-hash', securityGeneration: 0,
    expiresAt: new Date(+start + 1000000) };
  await new Session(base).validate();
  assert.equal(new Session(base).mfaChallengeId, undefined);
  await new Session({ ...base, mfaChallengeId: 'a'.repeat(64), primaryAuthenticatedAt: start }).validate();
  for (const value of [null, '', 'invalid', 'a'.repeat(63)]) {
    await assert.rejects(new Session({ ...base, mfaChallengeId: value }).validate());
  }
  assert.equal(Session.schema.path('mfaChallengeId').options.select, false);
  assert.equal(Session.schema.path('primaryAuthenticatedAt').options.immutable, true);
  assert.ok(!Session.schema.indexes().some(([key]) => key.mfaChallengeId));
});

test('MFA flags default off, reject truthy strings and require index rollout for enrollment', () => {
  const { parseEnv } = require('../src/config/env');
  const source = { NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:28119/not-connected', JWT_ACCESS_SECRET: 'x'.repeat(32) };
  assert.deepEqual(parseEnv(source).mfa, { rolloutEnabled: false, enrollmentEnabled: false });
  assert.deepEqual(parseEnv({ ...source, MFA_ROLLOUT_ENABLED: 'true', MFA_ENROLLMENT_ENABLED: 'false' }).mfa,
    { rolloutEnabled: true, enrollmentEnabled: false });
  assert.deepEqual(parseEnv({ ...source, MFA_ROLLOUT_ENABLED: 'true', MFA_ENROLLMENT_ENABLED: 'true' }).mfa,
    { rolloutEnabled: true, enrollmentEnabled: true });
  for (const flag of ['1', 'yes', 'TRUE', '', true]) {
    assert.throws(() => parseEnv({ ...source, MFA_ROLLOUT_ENABLED: flag }), /Invalid environment/);
  }
  assert.throws(() => parseEnv({ ...source, MFA_ENROLLMENT_ENABLED: 'true' }), /index rollout gate/);
});

test('shared startup verifies all23prior plus4MFA indexes with rollout; gate off reads no MFA catalogues', async (t) => {
  const config = require('../src/config/required-indexes');
  const sets = [
    ['users/user.model', config.REQUIRED_INDEXES],
    ['moderator-applications/moderator-application.model', config.MODERATOR_APPLICATION_REQUIRED_INDEXES],
    ['notifications/notification.model', config.NOTIFICATION_REQUIRED_INDEXES],
    ['push-installations/push-installation.model', config.PUSH_INSTALLATION_REQUIRED_INDEXES],
    ['notifications/notification-delivery.model', config.NOTIFICATION_DELIVERY_REQUIRED_INDEXES],
    ['assistant/assistant-conversation.model', config.ASSISTANT_CONVERSATION_REQUIRED_INDEXES],
    ['assistant/assistant-message.model', config.ASSISTANT_MESSAGE_REQUIRED_INDEXES],
    ['assistant/assistant-request.model', config.ASSISTANT_REQUEST_REQUIRED_INDEXES],
    ['community/community-feed-snapshot.model', config.COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES],
    ['auth/mfa-challenge.model', config.MFA_REQUIRED_INDEXES.challenge],
    ['auth/mfa-rate-limit.model', config.MFA_REQUIRED_INDEXES.rateLimit],
    ['auth/mfa-security-event.model', config.MFA_REQUIRED_INDEXES.event],
    ['sessions/session.model', config.MFA_REQUIRED_INDEXES.session],
  ];
  const reads = [];
  for (const [path, specs] of sets) {
    const collection = require(`../src/modules/${path}`).collection;
    t.mock.method(collection, 'listIndexes', () => { reads.push(collection.collectionName); return { toArray: async () => specs.map((index) => ({
      ...index, key: Object.fromEntries(index.key),
    })) }; });
    for (const method of ['createIndex', 'dropIndex']) t.mock.method(collection, method, () => { throw new Error('forbidden index write'); });
  }
  const logs = [];
  await config.verifyRequiredIndexes({ mfaRolloutEnabled: true, logger: { log: (line) => logs.push(line) } });
  assert.equal(reads.length, 13);
  assert.match(logs[0], /verified 27 required/);
  reads.length = 0;
  await config.verifyRequiredIndexes({ mfaRolloutEnabled: false, logger: { log() {} } });
  assert.equal(reads.length, 9);
  assert.ok(!reads.includes('mfachallenges'));
  await assert.rejects(config.verifyRequiredIndexes({ mfaRolloutEnabled: 'false' }), /explicit boolean/);
});

test('startup MFA expectations match reviewed migration and reject sparse/TTL/visibility/collation drift', async () => {
  const config = require('../src/config/required-indexes');
  const keys = ['challenge', 'rateLimit', 'event', 'session'];
  for (const [i, set] of migration.INDEX_SETS.entries()) {
    const required = config.MFA_REQUIRED_INDEXES[keys[i]][0];
    assert.deepEqual(Object.fromEntries(required.key), set.indexes[0].key);
    assert.equal(required.name, set.indexes[0].name);
    const good = { ...required, key: Object.fromEntries(required.key) };
    const collection = (index) => ({ collectionName: set.collectionName, listIndexes: () => ({ toArray: async () => index ? [index] : [] }) });
    await config.verifyCollectionIndexes(collection(good), [required]);
    for (const drift of [{ sparse: !required.sparse }, { unique: !required.unique }, { hidden: true },
      { expireAfterSeconds: 999 }, { collation: { locale: 'en' } }, { name: 'wrong' },
      { partialFilterExpression: { enabled: true } }]) {
      await assert.rejects(config.verifyCollectionIndexes(collection({ ...good, ...drift }), [required]), /Required SEC2 index/);
    }
    await assert.rejects(config.verifyCollectionIndexes(collection(null), [required]), /Required SEC2 index/);
  }
});
