const test = require('node:test');
const assert = require('node:assert/strict');
const provisioner = require('../scripts/provision-dev-notif3-indexes');
const { PUSH_INSTALLATION_REQUIRED_INDEXES, NOTIFICATION_DELIVERY_REQUIRED_INDEXES } = require('../src/config/required-indexes');

const silent = { log() {} };
const DEV_URI = 'mongodb+srv://u:p@wecooked-dev.9bnfcnk.mongodb.net/wecooked-dev?retryWrites=true';

function fakeCollection(seed = []) {
  const indexes = seed.map((spec) => ({
    name: spec.name, key: Object.fromEntries(spec.key),
    ...(spec.unique ? { unique: true } : {}),
    ...(spec.partialFilterExpression ? { partialFilterExpression: spec.partialFilterExpression } : {}),
    ...(spec.expireAfterSeconds !== null ? { expireAfterSeconds: spec.expireAfterSeconds } : {}),
  }));
  const calls = [];
  return { indexes, calls,
    listIndexes() { return { toArray: async () => indexes.map((i) => ({ ...i })) }; },
    async createIndex(key, options) { calls.push({ key, options }); indexes.push({ key, ...options }); return options.name; } };
}
const devCollections = () => ({
  // Mirrors the observed dev state: the V2 push indexes exist, the census and all delivery indexes do not.
  pushinstallations: fakeCollection(PUSH_INSTALLATION_REQUIRED_INDEXES.filter(({ name }) => name !== 'push_installation_recipient_token_census')),
  notificationdeliveries: fakeCollection([]),
});
const writes = (c) => c.pushinstallations.calls.length + c.notificationdeliveries.calls.length;

test('the creatable set is exactly the four approved indexes and each exists in the source definitions', () => {
  const all = [...PUSH_INSTALLATION_REQUIRED_INDEXES, ...NOTIFICATION_DELIVERY_REQUIRED_INDEXES].map(({ name }) => name);
  assert.equal(provisioner.CREATABLE.size, 4);
  for (const name of provisioner.CREATABLE) assert.ok(all.includes(name), name);
});

test('dry-run writes nothing; apply creates exactly the four with explicit simple collation and is idempotent', async () => {
  const collections = devCollections();
  const dry = await provisioner.provision({ collections, logger: silent });
  assert.equal(writes(collections), 0);
  assert.deepEqual(dry.reports.flatMap((r) => r.missing).sort(), [...provisioner.CREATABLE].sort());
  await provisioner.provision({ collections, apply: true, logger: silent });
  assert.equal(writes(collections), 4);
  for (const c of Object.values(collections)) for (const call of c.calls) assert.deepEqual(call.options.collation, { locale: 'simple' });
  const delivery = Object.fromEntries(collections.notificationdeliveries.calls.map((c) => [c.options.name, c]));
  assert.equal(delivery.uniq_notification_delivery_notification.options.unique, true);
  assert.equal(delivery.notification_delivery_expiry_ttl.options.expireAfterSeconds, 0);
  assert.deepEqual(Object.keys(delivery.notification_delivery_due.key), ['status', 'nextAttemptAt', 'leaseUntil', '_id']);
  await provisioner.provision({ collections, apply: true, logger: silent });
  assert.equal(writes(collections), 4);
});

test('drift or a missing index outside the approved four stops before any write', async () => {
  const drifted = devCollections();
  drifted.pushinstallations.indexes.push({ name: 'conflicting', key: { recipientId: 1, provider: 1, status: 1, expoPushToken: 1, _id: 1 }, collation: { locale: 'en' } });
  await assert.rejects(provisioner.provision({ collections: drifted, apply: true, logger: silent }), /drift/);
  assert.equal(writes(drifted), 0);
  const outside = devCollections();
  outside.pushinstallations.indexes.splice(0, outside.pushinstallations.indexes.length);
  await assert.rejects(provisioner.provision({ collections: outside, apply: true, logger: silent }), /outside the approved four/);
  assert.equal(writes(outside), 0);
});

test('apply requires the typed target confirmation and unknown flags are rejected', () => {
  assert.deepEqual(provisioner.parseArgs([]), { apply: false });
  assert.deepEqual(provisioner.parseArgs(['--apply', '--confirm-target=wecooked-dev']), { apply: true });
  for (const bad of [['--apply'], ['--apply', '--confirm-target=wecooked-prod'], ['--confirm-target=wecooked-dev'], ['--force'],
    ['--apply', '--apply', '--confirm-target=wecooked-dev']]) {
    assert.throws(() => provisioner.parseArgs(bad));
  }
});

test('only the approved development database on the approved cluster is accepted', () => {
  provisioner.assertApprovedTarget({ nodeEnv: 'development', mongodbUri: DEV_URI });
  for (const env of [
    { nodeEnv: 'production', mongodbUri: DEV_URI },
    { nodeEnv: 'test', mongodbUri: DEV_URI },
    { nodeEnv: 'development', mongodbUri: DEV_URI.replace('/wecooked-dev?', '/wecooked-production?') },
    { nodeEnv: 'development', mongodbUri: DEV_URI.replace('/wecooked-dev?', '/wecooked_notif3_test?') },
    { nodeEnv: 'development', mongodbUri: DEV_URI.replace('.9bnfcnk.', '.other.') },
    { nodeEnv: 'development', mongodbUri: 'mongodb://127.0.0.1:27017/wecooked-dev' },
  ]) assert.throws(() => provisioner.assertApprovedTarget(env), /Refusing/);
});

test('the command refuses a connection whose database name differs before touching collections', async () => {
  await assert.rejects(provisioner.runCommand({
    argv: [], loadEnvironment: () => ({ nodeEnv: 'development', mongodbUri: DEV_URI }),
    connect: async () => {}, disconnect: async () => {}, connection: () => ({ name: 'other' }), logger: silent,
  }), /connected database/);
});
