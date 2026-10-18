process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_notif2_test';
process.env.JWT_ACCESS_SECRET = 'push-migration-secret-at-least-32-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const migration = require('../scripts/migrate-notifications-v2');
const notif3Migration = require('../scripts/migrate-notifications-v3');
const { PUSH_INSTALLATION_V2_REQUIRED_INDEXES } = require('../src/config/required-indexes');

assert.equal(PUSH_INSTALLATION_V2_REQUIRED_INDEXES.length, 3);
assert.equal(PUSH_INSTALLATION_V2_REQUIRED_INDEXES.some((index) =>
  index.name === 'push_installation_recipient_token_census'), false);

test('v2 migration freezes automatic schema creation before models and connection', async () => {
  assert.equal(mongoose.get('autoIndex'), false);
  assert.equal(mongoose.get('autoCreate'), false);
  assert.deepEqual(migration.migrationConnectionOptions('test'), {
    autoIndex: false,
    autoCreate: false,
  });

  const originalConnect = mongoose.connect;
  const originalLog = console.log;
  let captured;
  mongoose.connect = async (uri, options) => {
    captured = { uri, options };
    return mongoose.connection;
  };
  console.log = () => {};
  try {
    await migration.connectMigrationDatabase('mongodb://127.0.0.1/wecooked_notif2_test', 'test');
  } finally {
    mongoose.connect = originalConnect;
    console.log = originalLog;
  }
  assert.deepEqual(captured, {
    uri: 'mongodb://127.0.0.1/wecooked_notif2_test',
    options: { autoIndex: false, autoCreate: false },
  });
});

function collection(initial = [{ name: '_id_', key: { _id: 1 } }], defaultCollation = { locale: 'en', strength: 2 }) {
  const indexes = structuredClone(initial);
  let writes = 0;
  return {
    collectionName: 'pushinstallations',
    listIndexes: () => ({ toArray: async () => structuredClone(indexes) }),
    createIndex: async (key, options) => {
      writes += 1;
      assert.deepEqual(options.collation, { locale: 'simple' });
      indexes.push({ key, ...options, collation: options.collation ?? defaultCollation });
    },
    get writes() { return writes; },
  };
}

test('all three v2 indexes reject hidden and non-simple drift before writes', async () => {
  for (const required of PUSH_INSTALLATION_V2_REQUIRED_INDEXES) {
    for (const drift of [{ hidden: true }, { collation: { locale: 'en', strength: 2 } }]) {
      const target = collection([{ name: required.name, key: Object.fromEntries(required.key),
        unique: required.unique, partialFilterExpression: required.partialFilterExpression, ...drift }]);
      await assert.rejects(migration.migrateCollection({ collection: target, apply: true, logger: { log() {} } }), /preflight/);
      assert.equal(target.writes, 0);
    }
  }
});

test('dry-run writes nothing; apply overrides collection collation exactly; rerun is idempotent', async () => {
  const target = collection();
  const dry = await migration.migrateCollection({ collection: target, logger: { log() {} } });
  assert.equal(dry.pending, 3);
  assert.equal(target.writes, 0);
  const applied = await migration.migrateCollection({ collection: target, apply: true, logger: { log() {} } });
  assert.equal(applied.indexesCreated, 3);
  assert.equal(applied.pending, 0);
  const rerun = await migration.migrateCollection({ collection: target, apply: true, logger: { log() {} } });
  assert.equal(rerun.indexesCreated, 0);
});

test('same-name and same-key drift block without writes and production apply is forbidden', async () => {
  const required = PUSH_INSTALLATION_V2_REQUIRED_INDEXES[0];
  const target = collection([{ name: required.name, key: Object.fromEntries(required.key), unique: false }]);
  await assert.rejects(() => migration.migrateCollection({ collection: target, apply: true, logger: { log() {} } }), /preflight/);
  assert.equal(target.writes, 0);
  assert.throws(() => migration.assertCommandTarget({ nodeEnv: 'production', mongodbUri: 'mongodb://x/wecooked-notif2-test' }, { apply: true }), /production/);
});

test('NOTIF2 targets remain valid and NOTIF3 v2 apply is limited to its exact test database', () => {
  assert.doesNotThrow(() => migration.assertCommandTarget({
    nodeEnv: 'development', mongodbUri: 'mongodb://x/wecooked-notif2-isolated-alpha',
  }, { apply: true }));
  assert.doesNotThrow(() => migration.assertCommandTarget({
    nodeEnv: 'test', mongodbUri: 'mongodb://x/wecooked_notif3_test',
  }, { apply: true }));
  assert.throws(() => migration.assertCommandTarget({
    nodeEnv: 'development', mongodbUri: 'mongodb://x/wecooked_notif3_test',
  }, { apply: true }), /NODE_ENV=test/);
  assert.throws(() => migration.assertCommandTarget({
    nodeEnv: 'test', mongodbUri: 'mongodb://x/wecooked_notif3_isolated',
  }, { apply: true }), /isolated non-production/);
});

function notif3Approval() {
  const now = Date.now();
  return {
    kind: 'independent-owner-approval',
    reference: 'https://github.com/klaynn/wecooked/issues/7#issuecomment-9',
    issueNumber: 7,
    commentId: 9,
    approvalDigest: 'a'.repeat(64),
    operatorGithubId: 202,
    reviewerGithubId: 303,
    operations: ['listIndexes', 'createIndex'],
    collections: ['notificationdeliveries', 'pushinstallations'],
    notBefore: new Date(now - 1000).toISOString(),
    notAfter: new Date(now + 10 * 60 * 1000).toISOString(),
    projectId: '507f1f77bcf86cd799439001',
    projectName: 'WeCooked-NOTIF3-QA',
    deployment: 'wecooked-notif3-qa',
    database: 'wecooked_notif3_test',
    username: 'notif3-migrator',
    authDatabase: 'admin',
    role: 'notif3IndexMigrator',
    roleDatabase: 'admin',
    replicaSet: 'atlas-notif3-qa-shard-0',
    hosts: ['n0.example.mongodb.net:27017', 'n1.example.mongodb.net:27017', 'n2.example.mongodb.net:27017'],
  };
}

function notif3AtlasEvidence(approval) {
  return {
    project: { id: approval.projectId, name: approval.projectName },
    cluster: {
      groupId: approval.projectId,
      name: approval.deployment,
      clusterType: 'REPLICASET',
      stateName: 'IDLE',
      connectionStrings: {
        standardSrv: 'mongodb+srv://wecooked-notif3-qa.luk3dpw.mongodb.net',
        standard: 'mongodb://n0.example.mongodb.net:27017,n1.example.mongodb.net:27017,n2.example.mongodb.net:27017/?replicaSet=atlas-notif3-qa-shard-0&tls=true',
      },
    },
  };
}

function notif3Connection(approval, { replicaSet = approval.replicaSet } = {}) {
  const actions = ['listIndexes', 'createIndex'];
  const status = { authInfo: {
    authenticatedUsers: [{ user: approval.username, db: approval.authDatabase }],
    authenticatedUserRoles: [{ role: approval.role, db: approval.roleDatabase }],
    authenticatedUserPrivileges: ['notificationdeliveries', 'pushinstallations'].map((collection) => ({
      resource: { db: approval.database, collection }, actions,
    })),
  } };
  return {
    name: approval.database,
    db: {
      databaseName: approval.database,
      admin: () => ({ command: async (command) => command.hello
        ? { setName: replicaSet, hosts: approval.hosts }
        : status }),
    },
    client: { options: { srvHost: 'wecooked-notif3-qa.luk3dpw.mongodb.net', tls: true } },
  };
}

test('NOTIF3 v2 apply requires the current independent approval and Atlas target before connecting', async () => {
  let connects = 0;
  await assert.rejects(() => migration.runMigrationCommand({
    argv: ['--apply'],
    loadEnvironment: () => ({
      nodeEnv: 'test',
      mongodbUri: 'mongodb+srv://user:password@wecooked-notif3-qa.luk3dpw.mongodb.net/wecooked_notif3_test?tls=true',
    }),
    getApproval: async () => { throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED'); },
    connect: async () => { connects += 1; },
  }), /NOTIF3_EXTERNAL_APPROVAL_REQUIRED/);
  assert.equal(connects, 0);

  const approval = notif3Approval();
  await assert.rejects(() => migration.runMigrationCommand({
    argv: ['--apply'],
    loadEnvironment: () => ({
      nodeEnv: 'test',
      mongodbUri: 'mongodb+srv://user:password@wecooked-notif3-qa.luk3dpw.mongodb.net/wecooked_notif3_test?tls=true',
    }),
    getApproval: async () => approval,
    getAtlasCluster: async () => notif3AtlasEvidence(approval),
    confirm: async () => true,
    connect: async () => { connects += 1; },
  }), /NOTIF3_ATLAS_ADMIN_ACCESS_TOKEN|required/i);
  assert.equal(connects, 0);
});

test('NOTIF3 v2 apply rechecks reviewer approval and connected Atlas identity before index writes', async () => {
  const approval = notif3Approval();
  const target = collection();
  const events = [];
  const connection = notif3Connection(approval);
  let approvalReads = 0;
  const result = await migration.runMigrationCommand({
    argv: ['--apply'],
    loadEnvironment: () => ({
      nodeEnv: 'test',
      mongodbUri: 'mongodb+srv://user:password@wecooked-notif3-qa.luk3dpw.mongodb.net/wecooked_notif3_test?tls=true',
    }),
    getApproval: async () => { events.push('approval'); approvalReads += 1; return approval; },
    getAtlasCluster: async () => { events.push('atlas'); return notif3AtlasEvidence(approval); },
    atlasAccessToken: 'offline-test-atlas-token',
    confirm: async () => { events.push('confirm'); return true; },
    connect: async () => { events.push('connect'); return connection; },
    disconnect: async () => { events.push('disconnect'); },
    collection: target,
    logger: { log() {} },
  });
  assert.equal(approvalReads, 2);
  assert.equal(result.indexesCreated, 3);
  assert.equal(target.writes, 3);
  assert.deepEqual(events.slice(0, 4), ['approval', 'atlas', 'confirm', 'connect']);
  assert.equal(events.at(-1), 'disconnect');

  const wrongIdentityTarget = collection();
  await assert.rejects(() => migration.runMigrationCommand({
    argv: ['--apply'],
    loadEnvironment: () => ({
      nodeEnv: 'test',
      mongodbUri: 'mongodb+srv://user:password@wecooked-notif3-qa.luk3dpw.mongodb.net/wecooked_notif3_test?tls=true',
    }),
    getApproval: async () => approval,
    getAtlasCluster: async () => notif3AtlasEvidence(approval),
    atlasAccessToken: 'offline-test-atlas-token',
    confirm: async () => true,
    connect: async () => notif3Connection(approval, { replicaSet: 'unexpected-replica-set' }),
    disconnect: async () => {},
    collection: wrongIdentityTarget,
    logger: { log() {} },
  }), /Connected Mongo deployment identity mismatch/);
  assert.equal(wrongIdentityTarget.writes, 0);
});

test('NOTIF3 v2 apply stops without writes if independent approval changes after connection', async () => {
  const approval = notif3Approval();
  const target = collection();
  let approvalReads = 0;
  await assert.rejects(() => migration.runMigrationCommand({
    argv: ['--apply'],
    loadEnvironment: () => ({
      nodeEnv: 'test',
      mongodbUri: 'mongodb+srv://user:password@wecooked-notif3-qa.luk3dpw.mongodb.net/wecooked_notif3_test?tls=true',
    }),
    getApproval: async () => {
      approvalReads += 1;
      return approvalReads === 1 ? approval : { ...approval, approvalDigest: 'b'.repeat(64) };
    },
    getAtlasCluster: async () => notif3AtlasEvidence(approval),
    atlasAccessToken: 'offline-test-atlas-token',
    confirm: async () => true,
    connect: async () => notif3Connection(approval),
    disconnect: async () => {},
    collection: target,
    logger: { log() {} },
  }), /NOTIF3_EXTERNAL_APPROVAL_REQUIRED/);
  assert.equal(approvalReads, 2);
  assert.equal(target.writes, 0);
});
