const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const migration = require('../scripts/migrate-notif3-startup-indexes');
const { REQUIRED_INDEXES, MODERATOR_APPLICATION_REQUIRED_INDEXES } = require('../src/config/required-indexes');

function fakeCollection(requiredIndexes, defaultCollation = { locale: 'en', strength: 2 }) {
  const indexes = [];
  const calls = [];
  return {
    indexes,
    calls,
    listIndexes() { return { toArray: async () => indexes.map((index) => ({ ...index, key: { ...index.key } })) }; },
    async createIndex(key, options) {
      calls.push({ key, options });
      indexes.push({ key, ...options, collation: options.collation ?? defaultCollation });
      return options.name;
    },
    seedRequired() {
      for (const required of requiredIndexes) indexes.push({
        name: required.name,
        key: Object.fromEntries(required.key),
        ...(required.unique ? { unique: true } : {}),
        ...(required.partialFilterExpression ? { partialFilterExpression: required.partialFilterExpression } : {}),
        ...(required.expireAfterSeconds !== null ? { expireAfterSeconds: required.expireAfterSeconds } : {}),
      });
    },
  };
}

function makeCollections() {
  return {
    users: fakeCollection(REQUIRED_INDEXES),
    moderatorapplications: fakeCollection(MODERATOR_APPLICATION_REQUIRED_INDEXES),
  };
}

const silentLogger = { log() {} };

test('all startup indexes reject hidden, inherited locale and same-key drift before any write', async () => {
  for (const [name, specs] of [['users', REQUIRED_INDEXES], ['moderatorapplications', MODERATOR_APPLICATION_REQUIRED_INDEXES]]) {
    for (const position of specs.keys()) {
      for (const drift of [{ hidden: true }, { collation: { locale: 'en', strength: 2 } }, { name: 'conflicting_name' }]) {
        const collections = makeCollections();
        collections[name].seedRequired();
        collections[name].indexes[position] = { ...collections[name].indexes[position], ...drift };
        await assert.rejects(migration.migrateStartupIndexes({ collections, apply: true, logger: silentLogger }), /drift/);
        assert.equal(collections.users.calls.length + collections.moderatorapplications.calls.length, 0);
      }
    }
  }
  const collections = makeCollections();
  collections.users.seedRequired();
  collections.users.indexes.push({ ...collections.users.indexes[0], name: 'alternate_locale', collation: { locale: 'en' } });
  await assert.rejects(migration.migrateStartupIndexes({ collections, apply: true, logger: silentLogger }), /drift/);
  assert.equal(collections.users.calls.length + collections.moderatorapplications.calls.length, 0);
});

test('startup index migration disables automatic schema creation before models', () => {
  assert.equal(mongoose.get('autoIndex'), false);
  assert.equal(mongoose.get('autoCreate'), false);
  assert.deepEqual(migration.COLLECTIONS, ['moderatorapplications', 'users']);
  assert.deepEqual(migration.MIGRATION_CONNECTION_OPTIONS, { autoIndex: false, autoCreate: false });
});

test('startup index dry-run reads only and reports all three missing definitions', async () => {
  const collections = makeCollections();
  const report = await migration.migrateStartupIndexes({ collections, logger: silentLogger });
  assert.equal(report.mode, 'dry-run');
  assert.deepEqual(report.reports.map(({ missing }) => missing), [
    ['uniq_auth_identity_provider_subject'],
    ['uniq_pending_moderator_application_per_user', 'moderator_application_queue'],
  ]);
  assert.equal(collections.users.calls.length + collections.moderatorapplications.calls.length, 0);
});

test('startup index apply creates exact indexes once and is idempotent', async () => {
  const collections = makeCollections();
  const report = await migration.migrateStartupIndexes({ collections, apply: true, logger: silentLogger });
  assert.equal(report.reports.reduce((sum, item) => sum + item.created.length, 0), 3);
  assert.equal(collections.users.calls.length, 1);
  assert.equal(collections.moderatorapplications.calls.length, 2);
  for (const collection of Object.values(collections)) {
    assert.ok(collection.calls.every(({ options }) => options.collation?.locale === 'simple'));
  }
  const rerun = await migration.migrateStartupIndexes({ collections, apply: true, logger: silentLogger });
  assert.equal(rerun.reports.reduce((sum, item) => sum + item.created.length, 0), 0);
  assert.equal(rerun.reports.every(({ exact, missing }) => missing.length === 0 && exact > 0), true);
});

test('wrong exact index shape blocks every index write for that collection', async () => {
  const collections = makeCollections();
  collections.users.indexes.push({ name: REQUIRED_INDEXES[0].name, key: { wrong: 1 }, unique: true });
  await assert.rejects(() => migration.migrateStartupIndexes({ collections, apply: true, logger: silentLogger }), /drift/);
  assert.equal(collections.users.calls.length, 0);
});

test('drift in the later ModeratorApplication collection blocks earlier auth index writes', async () => {
  const collections = makeCollections();
  collections.moderatorapplications.indexes.push({
    name: MODERATOR_APPLICATION_REQUIRED_INDEXES[0].name,
    key: { userId: 1 },
    unique: false,
    partialFilterExpression: { status: 'pending' },
  });
  await assert.rejects(() => migration.migrateStartupIndexes({ collections, apply: true, logger: silentLogger }), /drift/);
  assert.equal(collections.users.calls.length, 0);
  assert.equal(collections.moderatorapplications.calls.length, 0);
});

test('partial-filter object key order does not create a false drift finding', async () => {
  const collections = makeCollections();
  const required = REQUIRED_INDEXES[0];
  collections.users.indexes.push({
    name: required.name,
    key: Object.fromEntries(required.key),
    unique: true,
    partialFilterExpression: {
      'authIdentities.subject': { $exists: true },
      'authIdentities.provider': { $exists: true },
    },
  });
  const report = await migration.migrateStartupIndexes({ collections, logger: silentLogger });
  assert.deepEqual(report.reports[0].missing, []);
});

test('non-default collation and hidden required indexes fail closed before any index writes', async () => {
  const required = REQUIRED_INDEXES[0];
  for (const incompatible of [
    { collation: { locale: 'en', strength: 2 } },
    { hidden: true },
  ]) {
    const collections = makeCollections();
    collections.users.indexes.push({
      name: required.name,
      key: Object.fromEntries(required.key),
      unique: true,
      partialFilterExpression: required.partialFilterExpression,
      ...incompatible,
    });

    await assert.rejects(
      () => migration.migrateStartupIndexes({ collections, apply: true, logger: silentLogger }),
      /drift/
    );
    assert.equal(collections.users.calls.length, 0);
    assert.equal(collections.moderatorapplications.calls.length, 0);
  }
});

test('an explicit simple collation is equivalent to the frozen default-collation contract', async () => {
  const collections = makeCollections();
  const required = REQUIRED_INDEXES[0];
  collections.users.indexes.push({
    name: required.name,
    key: Object.fromEntries(required.key),
    unique: true,
    partialFilterExpression: required.partialFilterExpression,
    collation: { locale: 'simple' },
  });

  const report = await migration.migrateStartupIndexes({ collections, logger: silentLogger });
  assert.deepEqual(report.reports.find(({ collection }) => collection === 'users').missing, []);
});

test('NOTIF3 apply requires exact reviewer approval before Atlas or Mongo access', async () => {
  let atlasRead = false;
  let connected = false;
  await assert.rejects(() => migration.runMigrationCommand({
    argv: ['--apply'],
    loadEnvironment: () => ({ nodeEnv: 'test', mongodbUri: 'mongodb://x/wecooked_notif3_test' }),
    getApproval: async () => { throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED'); },
    getAtlasCluster: async () => { atlasRead = true; },
    connect: async () => { connected = true; },
  }), /NOTIF3_EXTERNAL_APPROVAL_REQUIRED/);
  assert.equal(atlasRead, false);
  assert.equal(connected, false);
});
