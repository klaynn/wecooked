process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const {
  migrateCollection, assertCommandTarget, parseCommandFlags,
  assertApprovedAtlasTarget, assertConnectedIdentity, runMigrationCommand,
  fetchGithubApproval, assertApproval, migrationConnectionOptions, connectMigrationDatabase,
} = require('../scripts/migrate-notifications-v3');
const {
  NOTIFICATION_DELIVERY_REQUIRED_INDEXES, PUSH_INSTALLATION_REQUIRED_INDEXES,
} = require('../src/config/required-indexes');

test('v3 migration freezes automatic schema creation before models and connection', async () => {
  assert.equal(mongoose.get('autoIndex'), false);
  assert.equal(mongoose.get('autoCreate'), false);
  assert.deepEqual(migrationConnectionOptions('test'), {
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
    await connectMigrationDatabase('mongodb://127.0.0.1/wecooked_notif3_test', 'test');
  } finally {
    mongoose.connect = originalConnect;
    console.log = originalLog;
  }
  assert.deepEqual(captured, {
    uri: 'mongodb://127.0.0.1/wecooked_notif3_test',
    options: { autoIndex: false, autoCreate: false },
  });
});

function index(required) {
  return {
    name: required.name,
    collation: { locale: 'simple' },
    key: Object.fromEntries(required.key),
    ...(required.unique ? { unique: true } : {}),
    ...(required.expireAfterSeconds !== null ? { expireAfterSeconds: required.expireAfterSeconds } : {}),
  };
}

function fakeCollection(initial = [], name = 'notificationdeliveries', defaultCollation = { locale: 'en', strength: 2 }) {
  let indexes = [...initial];
  let writes = 0;
  return {
    collectionName: name,
    listIndexes() { return { toArray: async () => indexes }; },
    async createIndex(key, options) {
      writes += 1;
      assert.deepEqual(options.collation, { locale: 'simple' });
      indexes.push({ key, ...options, collation: options.collation ?? defaultCollation });
    },
    get indexes() { return indexes; },
    get writes() { return writes; },
  };
}

test('v3 census and delivery indexes reject hidden/locale drift before writes', async () => {
  for (const requiredIndexes of [NOTIFICATION_DELIVERY_REQUIRED_INDEXES, [PUSH_INSTALLATION_REQUIRED_INDEXES.at(-1)]]) {
    for (const required of requiredIndexes) {
      for (const drift of [{ hidden: true }, { collation: { locale: 'en', strength: 2 } }]) {
        const collection = fakeCollection([{ ...index(required), ...drift }]);
        await assert.rejects(migrateCollection({ collection, requiredIndexes, apply: true, logger: { log() {} } }), /drift/);
        assert.equal(collection.writes, 0);
      }
    }
  }
});

test('v3 index migration dry-run is read-only, apply is exact, and rerun is idempotent', async () => {
  const collection = fakeCollection();
  const logger = { log() {} };
  const dry = await migrateCollection({ collection, logger });
  assert.equal(dry.missing.length, 3);
  assert.equal(collection.writes, 0);
  const applied = await migrateCollection({ collection, apply: true, logger });
  assert.equal(applied.indexesCreated, 3);
  assert.equal(collection.writes, 3);
  const repeat = await migrateCollection({ collection, apply: true, logger });
  assert.equal(repeat.indexesCreated, 0);
  assert.deepEqual(collection.indexes, NOTIFICATION_DELIVERY_REQUIRED_INDEXES.map(index));
});

test('recipient token census index migration is read-only on dry-run and exact on rerun', async () => {
  const required = PUSH_INSTALLATION_REQUIRED_INDEXES.filter((entry) =>
    entry.name === 'push_installation_recipient_token_census');
  const collection = fakeCollection([], 'pushinstallations');
  const logger = { log() {} };
  const dry = await migrateCollection({ collection, requiredIndexes: required, logger });
  assert.deepEqual(dry.missing, ['push_installation_recipient_token_census']);
  assert.equal(collection.writes, 0);
  await migrateCollection({ collection, requiredIndexes: required, apply: true, logger });
  await migrateCollection({ collection, requiredIndexes: required, apply: true, logger });
  assert.equal(collection.writes, 1);
  assert.deepEqual(collection.indexes, required.map(index));
  collection.indexes[0].key = { expoPushToken: 1, recipientId: 1, provider: 1, status: 1, _id: 1 };
  await assert.rejects(() => migrateCollection({ collection, requiredIndexes: required, apply: true, logger }),
    /index drift/);
});

test('startup verifies all three delivery indexes and rejects drift without writing', async () => {
  const { verifyCollectionIndexes } = require('../src/config/required-indexes');
  const collection = fakeCollection(NOTIFICATION_DELIVERY_REQUIRED_INDEXES.map(index));
  assert.equal(await verifyCollectionIndexes(collection, NOTIFICATION_DELIVERY_REQUIRED_INDEXES), 3);
  assert.equal(collection.writes, 0);
  collection.indexes[0].sparse = true;
  await assert.rejects(
    () => verifyCollectionIndexes(collection, NOTIFICATION_DELIVERY_REQUIRED_INDEXES),
    /must not be sparse/
  );
});

test('v3 migration fails closed on index drift and production or shared target names', async () => {
  const wrong = NOTIFICATION_DELIVERY_REQUIRED_INDEXES.map(index);
  wrong[0].unique = false;
  const collection = fakeCollection(wrong);
  await assert.rejects(() => migrateCollection({ collection, apply: true }), /index drift/);
  assert.equal(collection.writes, 0);
  assert.deepEqual(parseCommandFlags([]), { apply: false });
  assert.deepEqual(parseCommandFlags(['--apply']), { apply: true });
  assert.throws(() => parseCommandFlags(['--force']));
  for (const name of ['wecooked-production', 'wecooked-dev', 'wecooked_notif3_shared']) {
    assert.throws(() => assertCommandTarget({ nodeEnv: 'test', mongodbUri: `mongodb://localhost/${name}` }, { apply: true }));
  }
  assert.doesNotThrow(() => assertCommandTarget({
    nodeEnv: 'test', mongodbUri: 'mongodb://localhost/wecooked_notif3_test',
  }, { apply: true }));
});

function approvedFixture() {
  const hosts = ['n0.notif3.mongodb.net:27017', 'n1.notif3.mongodb.net:27017', 'n2.notif3.mongodb.net:27017'];
  const approval = {
    kind: 'independent-owner-approval', projectId: '507f1f77bcf86cd799439001',
    reference: 'https://github.com/klaynn/wecooked/issues/7#issuecomment-123',
    issueNumber: 7, commentId: 123, approvalDigest: 'a'.repeat(64),
    operatorGithubId: 101, reviewerGithubId: 202,
    operations: ['listIndexes', 'createIndex'],
    collections: ['notificationdeliveries', 'pushinstallations'],
    notBefore: new Date(Date.now() - 30000).toISOString(),
    notAfter: new Date(Date.now() + 30000).toISOString(),
    projectName: 'wecooked-notif3-qa', deployment: 'wecooked-notif3-qa',
    database: 'wecooked_notif3_test', username: 'notif3_index_migrator', authDatabase: 'admin',
    role: 'notif3_index_migrator', roleDatabase: 'admin', replicaSet: 'atlas-notif3-0', hosts,
  };
  const evidence = {
    project: { id: approval.projectId, name: approval.projectName },
    cluster: {
      groupId: approval.projectId, name: approval.deployment,
      clusterType: 'REPLICASET', stateName: 'IDLE',
      connectionStrings: {
        standardSrv: 'mongodb+srv://cluster-notif3.mongodb.net',
        standard: `mongodb://${hosts.join(',')}/?replicaSet=${approval.replicaSet}`,
      },
    },
  };
  const env = {
    nodeEnv: 'test',
    mongodbUri: 'mongodb+srv://user:password@cluster-notif3.mongodb.net/wecooked_notif3_test?tls=true',
  };
  const hello = { setName: approval.replicaSet, hosts };
  const status = { authInfo: {
    authenticatedUsers: [{ user: approval.username, db: 'admin' }],
    authenticatedUserRoles: [{ role: approval.role, db: approval.roleDatabase }],
    authenticatedUserPrivileges: [{
      resource: { db: approval.database, collection: 'notificationdeliveries' },
      actions: ['listIndexes', 'createIndex'],
    }, {
      resource: { db: approval.database, collection: 'pushinstallations' },
      actions: ['listIndexes', 'createIndex'],
    }],
  } };
  const connection = {
    name: approval.database,
    client: { options: { srvHost: 'cluster-notif3.mongodb.net', tls: true } },
    db: { databaseName: approval.database, admin: () => ({ command: async (command) => command.hello ? hello : status }) },
  };
  return { hosts, approval, evidence, env, hello, status, connection };
}

function githubResponses(fixture, { permission = 'write', commentBody, comments,
  issueTitle = 'NOTIF3 v3 migration authorization', issueLabel = 'notif3-v3-migration-authorization',
  approvalPrefix = 'NOTIF3_V3_APPROVAL' } = {}) {
  const payload = { ...fixture.approval };
  for (const field of ['kind', 'reference', 'commentId', 'issueNumber', 'approvalDigest']) delete payload[field];
  const approvalComment = {
    id: 123, html_url: fixture.approval.reference,
    user: { id: 202, login: 'reviewer', type: 'User' },
    body: commentBody || `${approvalPrefix}\n${JSON.stringify(payload)}`,
  };
  const rows = comments || [approvalComment];
  const routes = {
    '/user': { id: 101, login: 'operator' },
    '/repos/klaynn/wecooked/issues/7': {
      number: 7, state: 'open', title: issueTitle,
      labels: [{ name: issueLabel }], comments: rows.length,
    },
    '/repos/klaynn/wecooked/issues/7/comments?per_page=100': rows,
    '/repos/klaynn/wecooked/collaborators/reviewer/permission': {
      permission, user: { id: 202, login: 'reviewer' },
    },
  };
  const request = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer offline-test-token');
    const path = url.replace('https://api.github.com', '');
    return { ok: Object.hasOwn(routes, path), json: async () => routes[path] };
  };
  return { routes, request, approvalComment };
}

test('CLI approval is fetched from a distinct maintainer comment and current GitHub permission', async () => {
  const fixture = approvedFixture();
  const github = githubResponses(fixture);
  const approval = await fetchGithubApproval({ issueNumber: '7', reviewerId: '202',
    token: 'offline-test-token', request: github.request });
  assert.equal(approval.reference, fixture.approval.reference);
  assert.equal(approval.operatorGithubId, 101);
  assert.match(approval.approvalDigest, /^[0-9a-f]{64}$/);
});

test('scoped NOTIF3 v1 index approval is bound to its own issue metadata and collection set', async () => {
  const fixture = approvedFixture();
  fixture.approval.collections = ['notifications'];
  const github = githubResponses(fixture, {
    issueTitle: 'NOTIF3 v1 index migration authorization',
    issueLabel: 'notif3-v1-index-migration-authorization',
    approvalPrefix: 'NOTIF3_V1_INDEX_APPROVAL',
  });
  const approval = await fetchGithubApproval({
    issueNumber: '7', reviewerId: '202', token: 'offline-test-token', request: github.request,
    issueTitle: 'NOTIF3 v1 index migration authorization',
    issueLabel: 'notif3-v1-index-migration-authorization',
    approvalPrefix: 'NOTIF3_V1_INDEX_APPROVAL', expectedCollections: ['notifications'],
  });
  assert.deepEqual(approval.collections, ['notifications']);
  assert.throws(() => assertApproval(approval), /NOTIF3_EXTERNAL_APPROVAL_REQUIRED/);
  assert.doesNotThrow(() => assertApproval(approval, ['notifications']));
});

test('CLI rejects self approval, revoked approval, read-only reviewer and expired window', async () => {
  const fixture = approvedFixture();
  const cases = [
    (g) => { g.routes['/user'].id = 202; },
    (g) => { g.routes['/repos/klaynn/wecooked/issues/7/comments?per_page=100'].push({
      id: 124, user: { id: 202 }, body: 'NOTIF3_V3_REVOKED',
    }); g.routes['/repos/klaynn/wecooked/issues/7'].comments = 2; },
    (g) => { g.routes['/repos/klaynn/wecooked/collaborators/reviewer/permission'].permission = 'read'; },
    (g) => { const payload = JSON.parse(g.approvalComment.body.split('\n')[1]);
      payload.notAfter = new Date(Date.now() - 1000).toISOString();
      g.approvalComment.body = `NOTIF3_V3_APPROVAL\n${JSON.stringify(payload)}`; },
  ];
  for (const mutate of cases) {
    const github = githubResponses(fixture);
    mutate(github);
    await assert.rejects(() => fetchGithubApproval({ issueNumber: '7', reviewerId: '202',
      token: 'offline-test-token', request: github.request }), /NOTIF3_EXTERNAL_APPROVAL_REQUIRED/);
  }
});

test('operator must explicitly confirm after Atlas verification and before Mongo connection', async () => {
  const fixture = approvedFixture();
  let connected = false;
  await assert.rejects(() => runMigrationCommand({
    argv: ['--apply'], loadEnvironment: () => fixture.env,
    getApproval: async () => fixture.approval, getAtlasCluster: async () => fixture.evidence,
    confirm: async () => false, connect: async () => { connected = true; },
  }), /NOTIF3_OPERATOR_CONFIRMATION_REQUIRED/);
  assert.equal(connected, false);
});

test('apply requires independent approval before any Atlas or Mongo connection', async () => {
  const fixture = approvedFixture();
  let networkCalls = 0;
  await assert.rejects(() => runMigrationCommand({
    argv: ['--apply'], loadEnvironment: () => fixture.env,
    getAtlasCluster: async () => { networkCalls += 1; },
    connect: async () => { networkCalls += 1; },
  }), /NOTIF3_EXTERNAL_APPROVAL_REQUIRED/);
  assert.equal(networkCalls, 0);
});

test('apply rejects wrong Atlas project, deployment, or protected project before Mongo connection', async () => {
  for (const mutate of [
    ({ evidence }) => { evidence.project.id = '507f1f77bcf86cd799439099'; },
    ({ evidence }) => { evidence.cluster.name = 'wrong-deployment'; },
    ({ env }) => { env.mongodbUri = env.mongodbUri.replace('wecooked_notif3_test?', 'wecooked_notif3_test_other?'); },
    ({ env }) => { env.mongodbUri = env.mongodbUri.replace('cluster-notif3.mongodb.net', 'wrong.mongodb.net'); },
    ({ approval, evidence }) => {
      approval.projectName = 'wecooked-prod'; evidence.project.name = approval.projectName;
    },
  ]) {
    const fixture = approvedFixture();
    mutate(fixture);
    let connections = 0;
    await assert.rejects(() => runMigrationCommand({
      argv: ['--apply'], loadEnvironment: () => fixture.env,
      getApproval: async () => fixture.approval, confirm: async () => true,
      getAtlasCluster: async () => fixture.evidence,
      connect: async () => { connections += 1; },
    }), /mismatch/);
    assert.equal(connections, 0);
  }
});

test('apply rejects wrong connected host, role and extra privileges before index writes', async () => {
  for (const mutate of [
    ({ connection }) => { connection.client.options.srvHost = 'wrong.mongodb.net'; },
    ({ connection }) => { connection.db.databaseName = 'wecooked_notif3_test_other'; },
    ({ status }) => { status.authInfo.authenticatedUserRoles[0].role = 'dbOwner'; },
    ({ status }) => { status.authInfo.authenticatedUserRoles[0].db = 'wrong'; },
    ({ status }) => { status.authInfo.authenticatedUserPrivileges[0].actions.push('dropDatabase'); },
  ]) {
    const fixture = approvedFixture();
    mutate(fixture);
    const collection = fakeCollection();
    collection.conn = fixture.connection;
    const installationCollection = fakeCollection([], 'pushinstallations');
    installationCollection.conn = fixture.connection;
    let disconnected = false;
    await assert.rejects(() => runMigrationCommand({
      argv: ['--apply'], loadEnvironment: () => fixture.env,
      getApproval: async () => fixture.approval, confirm: async () => true,
      getAtlasCluster: async () => fixture.evidence,
      connect: async () => fixture.connection, disconnect: async () => { disconnected = true; },
      collection, installationCollection, logger: { log() {} },
    }), /mismatch|privileges|differs/);
    assert.equal(collection.writes, 0);
    assert.equal(disconnected, true);
  }
});

test('offline guarded v3 command rejects later collection drift before creating the census index', async () => {
  for (const drift of [{ hidden: true }, { collation: { locale: 'en', strength: 2 } }]) {
    const fixture = approvedFixture();
    const collection = fakeCollection([{ ...index(NOTIFICATION_DELIVERY_REQUIRED_INDEXES[0]), ...drift }]);
    const installationCollection = fakeCollection([], 'pushinstallations');
    collection.conn = fixture.connection;
    installationCollection.conn = fixture.connection;
    let disconnected = false;
    await assert.rejects(runMigrationCommand({
      argv: ['--apply'], loadEnvironment: () => fixture.env,
      getApproval: async () => fixture.approval, confirm: async () => true,
      getAtlasCluster: async () => fixture.evidence,
      connect: async () => fixture.connection, disconnect: async () => { disconnected = true; },
      collection, installationCollection, logger: { log() {} },
    }), /index drift/);
    assert.equal(collection.writes, 0);
    assert.equal(installationCollection.writes, 0);
    assert.equal(disconnected, true);
  }
});

test('approved project, deployment, connected identity and exact role permit only guarded index creation', async () => {
  const fixture = approvedFixture();
  const github = githubResponses(fixture);
  const atlasIdentity = assertApprovedAtlasTarget(fixture.env, fixture.approval, fixture.evidence);
  assert.doesNotThrow(() => assertConnectedIdentity(
    fixture.connection, fixture.approval, atlasIdentity, fixture.hello, fixture.status
  ));
  const collection = fakeCollection();
  collection.conn = fixture.connection;
  const installationCollection = fakeCollection([], 'pushinstallations');
  installationCollection.conn = fixture.connection;
  const lines = [];
  await runMigrationCommand({
    argv: ['--apply'], loadEnvironment: () => fixture.env,
    getApproval: () => fetchGithubApproval({ issueNumber: '7', reviewerId: '202',
      token: 'offline-test-token', request: github.request }),
    confirm: async () => true,
    getAtlasCluster: async () => fixture.evidence,
    connect: async () => fixture.connection, disconnect: async () => {},
    collection, installationCollection, logger: { log: (line) => lines.push(line) },
  });
  assert.equal(collection.writes, 3);
  assert.equal(installationCollection.writes, 1);
  assert.deepEqual(installationCollection.indexes[0], index(PUSH_INSTALLATION_REQUIRED_INDEXES.at(-1)));
  assert.ok(lines.some((line) => line.includes(fixture.approval.reference)));
  assert.ok(lines.every((line) => !line.includes('offline-test-token') && !line.includes('password')));
});
