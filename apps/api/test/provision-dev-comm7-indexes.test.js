const test = require('node:test');
const assert = require('node:assert/strict');
const provisioner = require('../scripts/provision-dev-comm7-indexes');
const { COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES } = require('../src/config/required-indexes');

const silent = { log() {} };

function fakeCollection({ exists = false } = {}) {
  const indexes = [];
  const calls = [];
  return { indexes, calls,
    listIndexes() {
      return { toArray: async () => {
        if (!exists && !indexes.length) throw Object.assign(new Error('ns does not exist'), { code: 26, codeName: 'NamespaceNotFound' });
        return indexes.map((i) => ({ ...i }));
      } };
    },
    async createIndex(key, options) { calls.push({ key, options }); indexes.push({ key, ...options }); return options.name; } };
}

test('creatable set is exactly the two frozen COMM7 indexes', () => {
  assert.deepEqual([...provisioner.CREATABLE].sort(), COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES.map(({ name }) => name).sort());
  assert.equal(provisioner.CREATABLE.size, 2);
});

test('dry-run on a missing namespace writes nothing; apply creates both with simple collation and is idempotent', async () => {
  const collection = fakeCollection();
  const dry = await provisioner.provision({ collection, logger: silent });
  assert.equal(collection.calls.length, 0);
  assert.equal(dry.reports[0].missing.length, 2);
  await provisioner.provision({ collection, apply: true, logger: silent });
  assert.equal(collection.calls.length, 2);
  const byName = Object.fromEntries(collection.calls.map((c) => [c.options.name, c]));
  for (const call of collection.calls) assert.deepEqual(call.options.collation, { locale: 'simple' });
  assert.equal(byName.expiresAt_1.options.expireAfterSeconds, 0);
  assert.deepEqual(Object.keys(byName['viewerId_1_feedType_1_createdAt_-1__id_-1'].key), ['viewerId', 'feedType', 'createdAt', '_id']);
  await provisioner.provision({ collection, apply: true, logger: silent });
  assert.equal(collection.calls.length, 2);
});

test('drift on a same-named index stops before any write', async () => {
  const collection = fakeCollection({ exists: true });
  collection.indexes.push({ name: 'expiresAt_1', key: { expiresAt: 1 } });
  await assert.rejects(provisioner.provision({ collection, apply: true, logger: silent }), /drift/);
  assert.equal(collection.calls.length, 0);
});

test('refuses non-dev targets and requires typed confirmation', async () => {
  const base = { logger: silent, connect: async () => assert.fail('must not connect') };
  await assert.rejects(provisioner.runCommand({ ...base, argv: ['--apply'], loadEnvironment: () => ({}) }), /confirmation/);
  await assert.rejects(provisioner.runCommand({ ...base, argv: [],
    loadEnvironment: () => ({ nodeEnv: 'development', mongodbUri: 'mongodb+srv://u:p@x.9bnfcnk.mongodb.net/wecooked-production' }) }), /exactly wecooked-dev/);
});
