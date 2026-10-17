// Physical acceptance only. No .env loading, index creation, real Expo adapter,
// or automatic live run. Run this file alone with an approved disposable target.
// Operator prerequisites: frozen writers; empty isolated Atlas replica-set DB
// with all required indexes; an exact notif3_qa_writer role scoped to the six
// collections below; and an independent maintainer's current GitHub approval
// comment on the NOTIF3 v3 migration authorization issue. The comment starts
// "NOTIF3_MONGO_QA_APPROVAL\n" and its JSON binds kind, projectId,
// projectName, cluster, database, username, role, roleDatabase, replicaSet,
// hosts, collections, actions, operatorGithubId, reviewerGithubId, notBefore,
// and notAfter. Any index apply needs a separate NOTIF3_V3_APPROVAL comment and
// the guarded migration command; this test file rejects all apply arguments.
// Set NOTIF3_MONGO_QA_RUN=RUN_APPROVED_ISOLATED_NOTIF3_QA, NOTIF3_MONGO_QA_URI,
// NOTIF3_MONGO_QA_ISSUE, NOTIF3_MONGO_QA_APPROVER_ID,
// NOTIF3_MONGO_QA_GITHUB_TOKEN, and NOTIF3_MONGO_QA_ATLAS_TOKEN only for the
// authorized operator run. Tagged fixture records are removed in finally;
// confirm cleanup and writer unfreeze separately after the run.
const LIVE_REQUESTED = process.env.NOTIF3_MONGO_QA_RUN === 'RUN_APPROVED_ISOLATED_NOTIF3_QA';
if (!LIVE_REQUESTED) process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET ||= 'notif3-physical-qa-only-secret-at-least-32-chars';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline/promises');
const mongoose = require('mongoose');

const { fetchAtlasCluster, exactIndex } = require('../scripts/migrate-notifications-v3');
const { NOTIFICATION_REQUIRED_INDEXES, NOTIFICATION_DELIVERY_REQUIRED_INDEXES,
  PUSH_INSTALLATION_REQUIRED_INDEXES, verifyCollectionIndexes } = require('../src/config/required-indexes');
const User = require('../src/modules/users/user.model');
const Session = require('../src/modules/sessions/session.model');
const Follow = require('../src/modules/community/community-follow.model');
const Notification = require('../src/modules/notifications/notification.model');
const Delivery = require('../src/modules/notifications/notification-delivery.model');
const Installation = require('../src/modules/push-installations/push-installation.model');
const community = require('../src/modules/community/community.service');
const delivery = require('../src/modules/notifications/notification-delivery.service');
const jobs = require('../src/modules/notifications/notification-delivery.repository');
const { createPump } = require('../src/modules/notifications/notification-delivery.pump');
const installations = require('../src/modules/push-installations/push-installation.repository');

const COLLECTIONS = Object.freeze(['users', 'sessions', 'communityfollows', 'notifications',
  'notificationdeliveries', 'pushinstallations']);
const ACTIONS = Object.freeze({
  users: ['find', 'insert', 'update', 'remove'],
  sessions: ['find', 'insert', 'update', 'remove'],
  communityfollows: ['find', 'insert', 'remove', 'listIndexes'],
  notifications: ['find', 'insert', 'remove', 'listIndexes'],
  notificationdeliveries: ['find', 'insert', 'update', 'remove', 'listIndexes'],
  pushinstallations: ['find', 'insert', 'update', 'remove', 'listIndexes'],
});
const CENSUS = PUSH_INSTALLATION_REQUIRED_INDEXES.find((index) =>
  index.name === 'push_installation_recipient_token_census');
const RUN = LIVE_REQUESTED;

function refused(message = 'NOTIF3_MONGO_QA_EXTERNAL_APPROVAL_REQUIRED') {
  throw new Error(message);
}

function targetFromUri(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('mongodb+srv://')) refused('NOTIF3_MONGO_QA_TARGET_REQUIRED');
  let parsed;
  try { parsed = new URL(uri); } catch (_) { refused('NOTIF3_MONGO_QA_TARGET_REQUIRED'); }
  const database = decodeURIComponent(parsed.pathname.slice(1));
  if (!/^wecooked[-_]notif3[-_](?:test|isolated)(?:[-_][a-z0-9]+)*$/i.test(database)
    || /prod|shared|dev/i.test(database) || !parsed.username || !parsed.password
    || !/^[a-z0-9.-]+\.mongodb\.net$/i.test(parsed.hostname)
    || parsed.port || parsed.searchParams.get('tls') === 'false'
    || parsed.searchParams.get('authSource') && parsed.searchParams.get('authSource') !== 'admin') {
    refused('NOTIF3_MONGO_QA_TARGET_REQUIRED');
  }
  return { database, srvHost: parsed.hostname.toLowerCase(), username: decodeURIComponent(parsed.username) };
}

function exactSet(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length
    && new Set(actual).size === actual.length
    && expected.every((item) => actual.includes(item));
}

function assertQaApproval(approval, target) {
  const now = Date.now();
  if (!approval || approval.kind !== 'NOTIF3_MONGO_QA_APPROVAL'
    || !/^[0-9a-f]{24}$/i.test(approval.projectId || '')
    || !/^[a-z0-9][a-z0-9 _-]{1,80}$/i.test(approval.projectName || '')
    || !/^[a-z0-9][a-z0-9-]{1,62}$/i.test(approval.cluster || '')
    || !/^[a-z0-9-]+$/i.test(approval.replicaSet || '')
    || !/^[a-z0-9_.@-]+$/i.test(approval.username || '')
    || approval.role !== 'notif3_qa_writer' || approval.roleDatabase !== 'admin'
    || approval.database !== target.database || approval.username !== target.username
    || !/notif3/i.test(approval.projectName) || !/(qa|test|isolated)/i.test(approval.projectName)
    || !/notif3/i.test(approval.cluster) || !/(qa|test|isolated)/i.test(approval.cluster)
    || /prod|shared|dev/i.test(`${approval.projectName} ${approval.cluster}`)
    || !Number.isSafeInteger(approval.operatorGithubId) || approval.operatorGithubId <= 0
    || !Number.isSafeInteger(approval.reviewerGithubId) || approval.reviewerGithubId <= 0
    || approval.operatorGithubId === approval.reviewerGithubId
    || !exactSet(approval.collections, COLLECTIONS)
    || Object.keys(approval.actions || {}).length !== COLLECTIONS.length
    || COLLECTIONS.some((collection) => !exactSet(approval.actions?.[collection], ACTIONS[collection]))
    || !Array.isArray(approval.hosts) || approval.hosts.length === 0
    || !exactSet(approval.hosts, [...new Set(approval.hosts)])
    || approval.hosts.some((host) => !/^[a-z0-9.-]+:[0-9]+$/i.test(host))
    || !Number.isFinite(Date.parse(approval.notBefore))
    || !Number.isFinite(Date.parse(approval.notAfter))
    || Date.parse(approval.notBefore) > now || Date.parse(approval.notAfter) <= now
    || Date.parse(approval.notAfter) - Date.parse(approval.notBefore) > 3600000) refused();
  return approval;
}

async function fetchQaApproval({ issueNumber, reviewerId, token, target, request = fetch }) {
  if (!/^[1-9][0-9]*$/.test(String(issueNumber || ''))
    || !/^[1-9][0-9]*$/.test(String(reviewerId || '')) || !token) refused();
  async function read(path) {
    const response = await request(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28' },
      signal: AbortSignal.timeout(5000), cache: 'no-store',
    });
    if (!response.ok) refused();
    return response.json();
  }
  const [operator, issue] = await Promise.all([
    read('/user'), read(`/repos/klaynn/wecooked/issues/${issueNumber}`),
  ]);
  if (!Number.isSafeInteger(operator?.id) || operator.id === Number(reviewerId)
    || issue?.number !== Number(issueNumber) || issue.state !== 'open' || issue.pull_request
    || issue.title !== 'NOTIF3 v3 migration authorization'
    || !issue.labels?.some((label) => label.name === 'notif3-v3-migration-authorization')
    || !Number.isSafeInteger(issue.comments) || issue.comments < 1 || issue.comments > 100) refused();
  const comments = await read(`/repos/klaynn/wecooked/issues/${issueNumber}/comments?per_page=100`);
  if (!Array.isArray(comments) || comments.length !== issue.comments) refused();
  const decisions = comments.filter((comment) => comment.user?.id === Number(reviewerId)
    && (comment.body?.startsWith('NOTIF3_MONGO_QA_APPROVAL\n')
      || comment.body?.startsWith('NOTIF3_MONGO_QA_REVOKED')));
  const latest = decisions.at(-1);
  if (!latest?.body?.startsWith('NOTIF3_MONGO_QA_APPROVAL\n')
    || latest.user?.type !== 'User' || !/^[a-z0-9-]{1,39}$/i.test(latest.user.login || '')
    || latest.html_url !== `https://github.com/klaynn/wecooked/issues/${issueNumber}#issuecomment-${latest.id}`) refused();
  const permission = await read(`/repos/klaynn/wecooked/collaborators/${encodeURIComponent(latest.user.login)}/permission`);
  if (!['write', 'maintain', 'admin'].includes(permission?.permission)
    || permission.user?.id !== Number(reviewerId)) refused();
  let payload;
  try { payload = JSON.parse(latest.body.slice('NOTIF3_MONGO_QA_APPROVAL\n'.length)); }
  catch (_) { refused(); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || payload.operatorGithubId !== operator.id || payload.reviewerGithubId !== Number(reviewerId)) refused();
  const approval = assertQaApproval(payload, target);
  return { ...approval, reference: latest.html_url,
    digest: createHash('sha256').update(latest.body).digest('hex') };
}

function assertAtlas(approval, target, evidence) {
  const { project, cluster } = evidence || {};
  const standard = cluster?.connectionStrings?.standard;
  const srv = cluster?.connectionStrings?.standardSrv;
  const hosts = standard?.match(/^mongodb:\/\/([^/]+)\//)?.[1]?.split(',')?.map((item) => item.toLowerCase());
  if (project?.id !== approval.projectId || project?.name !== approval.projectName
    || cluster?.groupId !== approval.projectId || cluster?.name !== approval.cluster
    || cluster?.clusterType !== 'REPLICASET' || cluster?.stateName !== 'IDLE'
    || new URL(srv || 'https://invalid.example').hostname.toLowerCase() !== target.srvHost
    || !exactSet(hosts, approval.hosts.map((item) => item.toLowerCase()))
    || new URLSearchParams(standard?.split('?')[1] || '').get('replicaSet') !== approval.replicaSet) {
    refused('NOTIF3_MONGO_QA_ATLAS_MISMATCH');
  }
  return hosts;
}

function assertConnected(connection, approval, target, hosts, hello, status) {
  if (connection.name !== target.database || connection.db?.databaseName !== target.database
    || connection.client?.options?.srvHost?.toLowerCase() !== target.srvHost
    || connection.client?.options?.tls !== true || hello?.msg === 'isdbgrid'
    || hello?.setName !== approval.replicaSet
    || !exactSet(hello?.hosts?.map((item) => item.toLowerCase()), hosts)) {
    refused('NOTIF3_MONGO_QA_CONNECTED_IDENTITY_MISMATCH');
  }
  const auth = status?.authInfo;
  if (!exactSet(auth?.authenticatedUsers?.map((user) => `${user.user}@${user.db}`),
    [`${approval.username}@admin`])
    || !exactSet(auth?.authenticatedUserRoles?.map((role) => `${role.role}@${role.db}`),
      [`${approval.role}@${approval.roleDatabase}`])
    || !Array.isArray(auth?.authenticatedUserPrivileges)
    || auth.authenticatedUserPrivileges.length !== COLLECTIONS.length) {
    refused('NOTIF3_MONGO_QA_PRIVILEGE_MISMATCH');
  }
  const seen = new Set();
  for (const privilege of auth.authenticatedUserPrivileges) {
    const resource = privilege.resource;
    if (resource?.db !== target.database || !COLLECTIONS.includes(resource.collection)
      || seen.has(resource.collection) || !exactSet(privilege.actions, ACTIONS[resource.collection])) {
      refused('NOTIF3_MONGO_QA_PRIVILEGE_MISMATCH');
    }
    seen.add(resource.collection);
  }
  if (!exactSet([...seen], COLLECTIONS)) refused('NOTIF3_MONGO_QA_PRIVILEGE_MISMATCH');
}

function assertNoIndexApply(argv = process.argv.slice(2)) {
  if (argv.length) refused('NOTIF3_EXTERNAL_MIGRATION_APPROVAL_REQUIRED: use the separate v3 migration');
}

async function operatorGate(approval) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) refused('NOTIF3_MONGO_QA_OPERATOR_CONFIRMATION_REQUIRED');
  const phrase = `RUN NOTIF3 MONGO QA #${approval.issueNumber} ${approval.database}`;
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (await reader.question(`Type exactly "${phrase}" after writer freeze: `) !== phrase) {
      refused('NOTIF3_MONGO_QA_OPERATOR_CONFIRMATION_REQUIRED');
    }
  } finally { reader.close(); }
}

const models = [User, Session, Follow, Notification, Delivery, Installation];

async function preflightIndexes() {
  const followIndex = { name: 'followerId_1_followedUserId_1',
    key: [['followerId', 1], ['followedUserId', 1]], unique: true, expireAfterSeconds: null };
  const follows = await Follow.collection.listIndexes().toArray();
  assert.ok(follows.some((actual) => exactIndex(actual, followIndex)),
    `physical follow uniqueness index missing or drifted: ${Follow.collection.collectionName}`);
  await verifyCollectionIndexes(Notification.collection, NOTIFICATION_REQUIRED_INDEXES);
  await verifyCollectionIndexes(Delivery.collection, NOTIFICATION_DELIVERY_REQUIRED_INDEXES);
  await verifyCollectionIndexes(Installation.collection, PUSH_INSTALLATION_REQUIRED_INDEXES);
}

function token(suffix) { return `ExpoPushToken[notif3qa_${suffix}]`; }
function oid() { return new mongoose.Types.ObjectId(); }
function installationRow(recipientId, sessionId, suffix, extra = {}) {
  return { _id: oid(), installationId: randomUUID(), bindingCredentialHash: 'a'.repeat(64),
    recipientId, sessionId, provider: 'expo', platform: 'android',
    expoPushToken: token(suffix), bindingGeneration: 1, status: 'active', unregisteredAt: null,
    ...extra };
}

async function fixture(fn) {
  const follower = oid();
  const recipient = oid();
  const sessionId = oid();
  const ids = [follower, recipient];
  const marker = randomUUID().replace(/-/g, '');
  try {
    await User.collection.insertMany(ids.map((id, index) => ({ _id: id,
      name: `NOTIF3 QA ${index}`, email: `notif3qa-${marker}-${index}@example.test`,
      passwordHash: 'qa-only', status: 'active', sessionGeneration: 0,
      preferences: { notifications: { enabled: true, push: true } } })));
    await Session.collection.insertOne({ _id: sessionId, userId: recipient,
      refreshTokenHash: `notif3qa-${marker}`, securityGeneration: 0,
      expiresAt: new Date(Date.now() + 3600000), revokedAt: null });
    return await fn({ follower, recipient, sessionId, marker });
  } finally {
    // These predicates are bound to this fixture's random user and session IDs.
    await Delivery.collection.deleteMany({ recipientId: recipient });
    await Notification.collection.deleteMany({ recipientId: recipient });
    await Follow.collection.deleteMany({ followerId: follower });
    await Installation.collection.deleteMany({ recipientId: recipient });
    await Session.collection.deleteMany({ _id: sessionId });
    await User.collection.deleteMany({ _id: { $in: ids } });
  }
}

async function followRows(follower, recipient) {
  const follows = await Follow.collection.find({ followerId: follower, followedUserId: recipient }).toArray();
  const inbox = await Notification.collection.find({ recipientId: recipient, type: 'communityFollow' }).toArray();
  const outbox = await Delivery.collection.find({ recipientId: recipient }).toArray();
  return { follows, inbox, outbox };
}

function injectedProvider(send, receipt = () => { throw new Error('unexpected receipt'); }) {
  return { sendDeliveryBatch: send, getDeliveryReceipts: receipt };
}

async function authorizeAndConnect() {
  assertNoIndexApply();
  const uri = process.env.NOTIF3_MONGO_QA_URI;
  const target = targetFromUri(uri);
  if (process.env.NODE_ENV !== 'test' || !process.env.NOTIF3_MONGO_QA_ATLAS_TOKEN) refused();
  const approvalArgs = { issueNumber: process.env.NOTIF3_MONGO_QA_ISSUE,
    reviewerId: process.env.NOTIF3_MONGO_QA_APPROVER_ID,
    token: process.env.NOTIF3_MONGO_QA_GITHUB_TOKEN, target };
  const approval = await fetchQaApproval(approvalArgs);
  const evidence = await fetchAtlasCluster({ projectId: approval.projectId,
    deployment: approval.cluster, accessToken: process.env.NOTIF3_MONGO_QA_ATLAS_TOKEN });
  const hosts = assertAtlas(approval, target, evidence);
  await operatorGate({ ...approval, issueNumber: Number(approvalArgs.issueNumber) });
  let connected = false;
  try {
    const connection = await mongoose.connect(uri, { autoIndex: false, autoCreate: false,
      monitorCommands: true, serverSelectionTimeoutMS: 5000, dbName: target.database });
    connected = true;
    const [hello, status] = await Promise.all([
      connection.connection.db.admin().command({ hello: 1 }),
      connection.connection.db.admin().command({ connectionStatus: 1, showPrivileges: true }),
    ]);
    assertConnected(connection.connection, approval, target, hosts, hello, status);
    const again = await fetchQaApproval(approvalArgs);
    if (again.reference !== approval.reference || again.digest !== approval.digest) refused();
    for (const model of models) {
      assert.equal(await model.collection.countDocuments({}), 0,
        `approved disposable database must start empty: ${model.collection.name}`);
    }
    await preflightIndexes();
    return connection;
  } catch (error) {
    if (connected) await mongoose.disconnect();
    throw error;
  }
}

test('offline safety gates reject protected targets, index apply and excessive privileges', () => {
  for (const uri of [
    'mongodb+srv://qa:pw@cluster.mongodb.net/wecooked-production?tls=true',
    'mongodb+srv://qa:pw@cluster.mongodb.net/wecooked_notif3_dev?tls=true',
    'mongodb+srv://qa:pw@cluster.mongodb.net/wecooked_notif3_shared?tls=true',
  ]) assert.throws(() => targetFromUri(uri), /TARGET_REQUIRED/);
  assert.throws(() => assertNoIndexApply(['--apply-indexes']), /MIGRATION_APPROVAL_REQUIRED/);
  const target = targetFromUri('mongodb+srv://qa:pw@cluster.mongodb.net/wecooked_notif3_test?tls=true');
  const approval = { username: 'qa', role: 'notif3_qa_writer', roleDatabase: 'admin' };
  const hosts = ['n0.mongodb.net:27017'];
  const connection = { name: target.database, db: { databaseName: target.database },
    client: { options: { srvHost: target.srvHost, tls: true } } };
  const hello = { setName: 'qa-rs', hosts };
  const status = { authInfo: { authenticatedUsers: [{ user: 'qa', db: 'admin' }],
    authenticatedUserRoles: [{ role: 'notif3_qa_writer', db: 'admin' }],
    authenticatedUserPrivileges: COLLECTIONS.map((collection) => ({
      resource: { db: target.database, collection }, actions: [...ACTIONS[collection]],
    })) } };
  assert.doesNotThrow(() => assertConnected(connection, { ...approval, replicaSet: 'qa-rs' },
    target, hosts, hello, status));
  status.authInfo.authenticatedUserPrivileges[0].actions.push('dropDatabase');
  assert.throws(() => assertConnected(connection, { ...approval, replicaSet: 'qa-rs' },
    target, hosts, hello, status), /PRIVILEGE_MISMATCH/);
});

test('offline Atlas and independent approval gates reject identity drift before connection', async () => {
  const target = targetFromUri('mongodb+srv://qa:pw@cluster-notif3.mongodb.net/wecooked_notif3_test?tls=true');
  const approval = { kind: 'NOTIF3_MONGO_QA_APPROVAL', projectId: '507f1f77bcf86cd799439001',
    projectName: 'wecooked-notif3-qa', cluster: 'wecooked-notif3-qa',
    database: target.database, username: target.username, role: 'notif3_qa_writer',
    roleDatabase: 'admin', replicaSet: 'atlas-notif3-0', hosts: ['n0.notif3.mongodb.net:27017'],
    collections: [...COLLECTIONS], actions: ACTIONS,
    operatorGithubId: 101, reviewerGithubId: 202,
    notBefore: new Date(Date.now() - 1000).toISOString(),
    notAfter: new Date(Date.now() + 30000).toISOString() };
  const evidence = { project: { id: approval.projectId, name: approval.projectName },
    cluster: { groupId: approval.projectId, name: approval.cluster,
      clusterType: 'REPLICASET', stateName: 'IDLE', connectionStrings: {
        standardSrv: 'mongodb+srv://cluster-notif3.mongodb.net',
        standard: `mongodb://${approval.hosts[0]}/?replicaSet=${approval.replicaSet}`,
      } } };
  assert.doesNotThrow(() => assertQaApproval(approval, target));
  assert.deepEqual(assertAtlas(approval, target, evidence), approval.hosts);
  assert.throws(() => assertAtlas(approval, target,
    { ...evidence, project: { ...evidence.project, id: '507f1f77bcf86cd799439099' } }),
  /ATLAS_MISMATCH/);
  assert.throws(() => assertAtlas(approval, target,
    { ...evidence, cluster: { ...evidence.cluster, name: 'wrong-cluster' } }),
  /ATLAS_MISMATCH/);
  assert.throws(() => assertQaApproval({ ...approval, database: 'wecooked_notif3_other' }, target),
    /EXTERNAL_APPROVAL_REQUIRED/);
  const body = `NOTIF3_MONGO_QA_APPROVAL\n${JSON.stringify(approval)}`;
  const comment = { id: 123, html_url: 'https://github.com/klaynn/wecooked/issues/7#issuecomment-123',
    user: { id: 202, login: 'reviewer', type: 'User' }, body };
  const routes = {
    '/user': { id: 101 },
    '/repos/klaynn/wecooked/issues/7': { number: 7, state: 'open',
      title: 'NOTIF3 v3 migration authorization',
      labels: [{ name: 'notif3-v3-migration-authorization' }], comments: 1 },
    '/repos/klaynn/wecooked/issues/7/comments?per_page=100': [comment],
    '/repos/klaynn/wecooked/collaborators/reviewer/permission': {
      permission: 'write', user: { id: 202 },
    },
  };
  const request = async (url) => {
    const path = url.replace('https://api.github.com', '');
    return { ok: Object.hasOwn(routes, path), json: async () => routes[path] };
  };
  const fetched = await fetchQaApproval({ issueNumber: '7', reviewerId: '202',
    token: 'offline-only-token', target, request });
  assert.equal(fetched.reference, comment.html_url);
  assert.match(fetched.digest, /^[0-9a-f]{64}$/);
  comment.body = 'NOTIF3_MONGO_QA_REVOKED';
  await assert.rejects(() => fetchQaApproval({ issueNumber: '7', reviewerId: '202',
    token: 'offline-only-token', target, request }), /EXTERNAL_APPROVAL_REQUIRED/);
  let requests = 0;
  await assert.rejects(() => fetchQaApproval({ target, request: async () => { requests += 1; } }),
    /EXTERNAL_APPROVAL_REQUIRED/);
  assert.equal(requests, 0);
});

test('NOTIF3 isolated replica-set physical acceptance', { skip: !RUN }, async (t) => {
  const connection = await authorizeAndConnect();
  try {
    await t.test('transaction, rollback, duplicate follows, refollow and unknown commit', async () => {
      await fixture(async ({ follower, recipient }) => {
        const original = jobs.createDelivery;
        jobs.createDelivery = async () => { throw new Error('injected rollback'); };
        try { await assert.rejects(() => community.followUser(follower, recipient), /injected rollback/); }
        finally { jobs.createDelivery = original; }
        assert.deepEqual(Object.values(await followRows(follower, recipient)).map((rows) => rows.length), [0, 0, 0]);
        const concurrent = await Promise.allSettled(Array.from({ length: 4 }, () =>
          community.followUser(follower, recipient)));
        assert.ok(concurrent.every((result) => result.status === 'fulfilled'),
          'all duplicate follows must resolve idempotently');
        let rows = await followRows(follower, recipient);
        assert.deepEqual([rows.follows.length, rows.inbox.length, rows.outbox.length], [1, 1, 1]);
        await community.unfollowUser(follower, recipient);
        await community.followUser(follower, recipient);
        rows = await followRows(follower, recipient);
        assert.deepEqual([rows.follows.length, rows.inbox.length, rows.outbox.length], [1, 2, 2]);
        const race = await Promise.allSettled([
          community.unfollowUser(follower, recipient),
          community.followUser(follower, recipient),
        ]);
        assert.ok(race.every((result) => result.status === 'fulfilled'));
        rows = await followRows(follower, recipient);
        assert.ok(rows.follows.length <= 1);
        assert.equal(rows.inbox.length, rows.outbox.length);
        assert.ok(rows.outbox.every((job) => rows.inbox.some((inbox) =>
          String(inbox._id) === String(job.notificationId))));
      });
      await fixture(async ({ follower, recipient }) => {
        const original = mongoose.startSession;
        mongoose.startSession = async (...args) => {
          const session = await original.apply(mongoose, args);
          const commit = session.commitTransaction.bind(session);
          session.commitTransaction = async (...options) => {
            await commit(...options);
            throw Object.assign(new Error('injected unknown commit'), {
              hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult',
            });
          };
          return session;
        };
        try { assert.deepEqual(await community.followUser(follower, recipient), { following: true }); }
        finally { mongoose.startSession = original; }
        const rows = await followRows(follower, recipient);
        assert.deepEqual([rows.follows.length, rows.inbox.length, rows.outbox.length], [1, 1, 1]);
      });
    });

    await t.test('500/501 distinct token census, invalid rows, cross-recipient isolation and bounded plan', async () => {
      await fixture(async ({ follower, recipient, sessionId }) => {
        const other = oid();
        try {
          const rows = Array.from({ length: 500 }, (_, index) =>
            installationRow(recipient, sessionId, `valid_${index}`));
          rows.unshift(installationRow(recipient, sessionId, 'invalid',
            { expoPushToken: '!invalid-token' }));
          await Installation.collection.insertMany(rows, { ordered: true });
          await Installation.collection.insertMany(Array.from({ length: 1000 }, (_, index) =>
            installationRow(other, sessionId, `other_${index}`)));
          await assert.rejects(() => Installation.collection.insertOne(
            installationRow(recipient, sessionId, 'valid_0')), (error) => error.code === 11000);
          const plan = await Installation.collection.find({ recipientId: recipient,
            provider: 'expo', status: 'active', expoPushToken: { $type: 'string' } })
            .hint(CENSUS.name).sort({ expoPushToken: 1, _id: 1 }).limit(64).explain('executionStats');
          const planText = JSON.stringify(plan.queryPlanner.winningPlan);
          assert.match(planText, /IXSCAN/);
          assert.match(planText, /push_installation_recipient_token_census/);
          assert.doesNotMatch(planText, /COLLSCAN/);
          assert.ok(plan.executionStats.nReturned <= 64);
          assert.ok(plan.executionStats.totalKeysExamined < 256);
          const commands = [];
          const observe = (event) => {
            if (event.command?.find === 'pushinstallations'
              || event.command?.getMore && event.command?.collection === 'pushinstallations') {
              commands.push(event.command);
            }
          };
          connection.connection.client.on('commandStarted', observe);
          let targets;
          try {
            targets = await installations.censusFollowTargets({ recipientId: recipient,
              generation: 0, now: new Date(), session: null, deadline: Date.now() + 5000 });
          } finally { connection.connection.client.off('commandStarted', observe); }
          assert.equal(targets.length, 500);
          assert.ok(commands.filter((command) => command.find).length >= 8);
          assert.ok(commands.filter((command) => command.find).every((command) => command.limit === 64));
          assert.ok(commands.every((command) => !command.getMore));
          await community.followUser(follower, recipient);
          let work = await Delivery.collection.findOne({ recipientId: recipient });
          assert.equal(work.targets.length, 500);
          assert.equal(new Set(work.targets.map((item) => item.token)).size, 500);
          await community.unfollowUser(follower, recipient);
          await Installation.collection.insertOne(installationRow(recipient, sessionId, 'valid_500'));
          await community.followUser(follower, recipient);
          work = await Delivery.collection.find({ recipientId: recipient }).sort({ createdAt: -1 }).limit(1).next();
          assert.equal(work.status, 'dead');
          assert.equal(work.code, 'FANOUT_LIMIT_EXCEEDED');
          assert.equal(work.targets.length, 0);
        } finally {
          await Installation.collection.deleteMany({ recipientId: other });
        }
      });
    });

    await t.test('atomic claims, fencing, expired reservation and accepted ticket durability', async () => {
      await fixture(async ({ follower, recipient, sessionId }) => {
        const row = installationRow(recipient, sessionId, 'lease');
        await Installation.collection.insertOne(row);
        await community.followUser(follower, recipient);
        const claims = await Promise.all([jobs.claimDue(), jobs.claimDue()]);
        assert.equal(claims.filter(Boolean).length, 1);
        const first = claims.find(Boolean);
        const reserved = await jobs.reserveBatch(first, [row.installationId]);
        assert.equal(reserved.targets[0].status, 'sending');
        assert.equal(reserved.targets[0].sendAttempts, 1);
        await Delivery.collection.updateOne({ _id: first._id, leaseToken: first.leaseToken },
          { $set: { leaseUntil: new Date(Date.now() - 1000) } });
        const second = await jobs.claimDue();
        assert.ok(second);
        assert.notEqual(second.leaseToken, first.leaseToken);
        assert.equal(await jobs.saveDuringLease(first, first.targets), false);
        assert.equal(await jobs.saveLeased(first, first.targets, { status: 'done' }), false);
        let calls = 0;
        await delivery.processClaimedJob(second, { provider: injectedProvider(() => { calls += 1; }),
          deadline: Date.now() + 20000 });
        assert.equal(calls, 0);
        let work = await Delivery.collection.findOne({ _id: first._id });
        assert.equal(work.targets[0].sendAttempts, 1);
        assert.equal(work.targets[0].status, 'pendingSend');
        await Delivery.collection.updateOne({ _id: first._id }, { $set: { nextAttemptAt: new Date(0) } });
        const third = await jobs.claimDue();
        assert.ok(third);
        const ticket = `qa-ticket-${randomUUID()}`;
        await delivery.processClaimedJob(third, { provider: injectedProvider((_inbox, targets) => {
          calls += 1;
          return targets.map((target) => ({ token: target.token, status: 'accepted', receiptId: ticket }));
        }), deadline: Date.now() + 20000 });
        work = await Delivery.collection.findOne({ _id: first._id });
        assert.equal(calls, 1);
        assert.equal(work.targets[0].status, 'waitingReceipt');
        assert.equal(work.targets[0].ticketId, ticket);
        assert.equal(work.targets[0].sendAttempts, 2);
      });
    });

    await t.test('physical delivery TTL expiry leaves the owner inbox intact', async (ttl) => {
      await fixture(async ({ follower, recipient }) => {
        await community.followUser(follower, recipient);
        const before = await followRows(follower, recipient);
        assert.equal(before.outbox.length, 1);
        assert.equal(before.inbox.length, 1);
        const deliveryId = before.outbox[0]._id;
        const inboxId = before.inbox[0]._id;
        const ttlStartedAt = Date.now();
        await Delivery.collection.updateOne({ _id: deliveryId },
          { $set: { expiresAt: new Date(Date.now() - 60000) } });
        const until = Date.now() + 180000;
        while (await Delivery.collection.countDocuments({ _id: deliveryId })) {
          assert.ok(Date.now() < until, 'physical Mongo TTL monitor did not remove expired delivery');
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        assert.equal(await Notification.collection.countDocuments({ _id: inboxId }), 1);
        ttl.diagnostic(`expired delivery removed after ${Date.now() - ttlStartedAt} ms; inbox retained`);
      });
    });

    await t.test('cross-batch tickets persist before the next claim and never resend', async () => {
      await fixture(async ({ follower, recipient, sessionId }) => {
        await Installation.collection.insertMany(Array.from({ length: 101 }, (_, index) =>
          installationRow(recipient, sessionId, `cross_batch_${index}`)));
        await community.followUser(follower, recipient);
        const first = await jobs.claimDue();
        assert.ok(first);
        const sent = [];
        const provider = injectedProvider((_inbox, targets) => {
          sent.push(targets.map((target) => target.token));
          return targets.map((target) => ({ token: target.token, status: 'accepted',
            receiptId: `cross-${randomUUID()}` }));
        });
        await delivery.processClaimedJob(first, { provider, deadline: Date.now() + 20000 });
        assert.equal(sent[0].length, 100);
        let work = await Delivery.collection.findOne({ _id: first._id });
        const accepted = work.targets.filter((target) => target.status === 'waitingReceipt');
        assert.equal(accepted.length, 100);
        assert.equal(work.targets.filter((target) => target.status === 'pendingSend').length, 1);
        assert.ok(accepted.every((target) => target.ticketId && target.acceptedAt && target.nextReceiptAt));
        const firstTickets = new Map(accepted.map((target) => [target.installationId, target.ticketId]));

        await Delivery.collection.updateOne({ _id: first._id },
          { $set: { nextAttemptAt: new Date(0) } });
        const second = await jobs.claimDue();
        assert.ok(second);
        assert.notEqual(second.leaseToken, first.leaseToken);
        await delivery.processClaimedJob(second, { deadline: Date.now() + 20000,
          provider: injectedProvider(async (_inbox, targets) => {
            const durable = await Delivery.collection.findOne({ _id: first._id });
            for (const target of durable.targets.filter((item) => firstTickets.has(item.installationId))) {
              assert.equal(target.status, 'waitingReceipt');
              assert.equal(target.ticketId, firstTickets.get(target.installationId));
            }
            sent.push(targets.map((target) => target.token));
            return targets.map((target) => ({ token: target.token, status: 'accepted',
              receiptId: `cross-${randomUUID()}` }));
          }) });
        assert.deepEqual(sent.map((batch) => batch.length), [100, 1]);
        assert.equal(new Set(sent.flat()).size, 101);
        work = await Delivery.collection.findOne({ _id: first._id });
        assert.equal(work.targets.filter((target) => target.status === 'waitingReceipt').length, 101);
        assert.equal(new Set(work.targets.map((target) => target.ticketId)).size, 101);
        for (const target of work.targets.filter((item) => firstTickets.has(item.installationId))) {
          assert.equal(target.ticketId, firstTickets.get(target.installationId));
          assert.equal(target.sendAttempts, 1);
        }
      });
    });

    await t.test('physical claims obey two-job and 20-second pump slice bounds', async () => {
      for (const [limit, expected] of [['jobs', 2], ['time', 1]]) {
        await fixture(async ({ follower, recipient, sessionId }) => {
          await Installation.collection.insertOne(installationRow(recipient, sessionId, `slice_${limit}`));
          for (let index = 0; index < 3; index += 1) {
            await community.followUser(follower, recipient);
            if (index < 2) await community.unfollowUser(follower, recipient);
          }
          assert.equal(await Delivery.collection.countDocuments({ recipientId: recipient,
            status: 'pending' }), 3);
          const now = Date.now();
          let claims = 0;
          const processed = [];
          const pump = createPump({ enabled: true,
            clock: limit === 'time' ? Date.now : () => now,
            jobs: { claimDue: async (options) => { claims += 1; return jobs.claimDue(options); } },
            processor: async (job) => {
              processed.push(String(job._id));
              const result = await delivery.processClaimedJob(job, {
                deadline: Date.now() + 20000,
                provider: injectedProvider((_inbox, targets) => targets.map((target) => ({
                  token: target.token, status: 'rejected', code: 'InvalidCredentials',
                }))),
              });
              if (limit === 'time') await new Promise((resolve) => setTimeout(resolve, 18000));
              return result;
            },
            logger: { info() {}, warn() {}, error() {} },
          });
          const startedAt = Date.now();
          const result = await pump.runOnce();
          if (limit === 'time') assert.ok(Date.now() - startedAt >= 18000);
          assert.equal(result.jobs, expected);
          assert.equal(claims, expected);
          assert.equal(new Set(processed).size, expected);
          assert.equal(await Delivery.collection.countDocuments({ recipientId: recipient,
            status: 'pending' }), 3 - expected);
        });
      }
    });

    await t.test('concurrent session and account changes suppress unsent delivery', async () => {
      for (const change of ['session', 'account']) {
        await fixture(async ({ follower, recipient, sessionId }) => {
          const row = installationRow(recipient, sessionId, `race_${change}`);
          await Installation.collection.insertOne(row);
          await community.followUser(follower, recipient);
          const claimed = await jobs.claimDue();
          const original = installations.findExactSnapshotBindings;
          let sends = 0;
          if (change === 'account') {
            await User.collection.updateOne({ _id: recipient },
              { $set: { 'preferences.notifications.push': false } });
          } else {
            installations.findExactSnapshotBindings = async (...args) => {
              await Session.collection.updateOne({ _id: sessionId },
                { $set: { revokedAt: new Date() } });
              return original(...args);
            };
          }
          try {
            await delivery.processClaimedJob(claimed, { provider: injectedProvider(() => {
              sends += 1;
              throw new Error('revoked target must not send');
            }), deadline: Date.now() + 20000 });
          } finally { installations.findExactSnapshotBindings = original; }
          assert.equal(sends, 0);
          const work = await Delivery.collection.findOne({ _id: claimed._id });
          assert.equal(work.targets[0].status, 'suppressed');
        });
      }
    });

    await t.test('same-ID changed follower and legacy missing follower suppress before provider I/O', async () => {
      for (const legacy of [false, true]) {
        await fixture(async ({ follower, recipient, sessionId }) => {
          await Installation.collection.insertOne(installationRow(recipient, sessionId,
            legacy ? 'legacy_lineage' : 'changed_follower'));
          await community.followUser(follower, recipient);
          const rows = await followRows(follower, recipient);
          assert.equal(rows.follows.length, 1);
          assert.equal(rows.outbox.length, 1);
          assert.equal(String(rows.outbox[0].followerId), String(follower));
          try {
            if (legacy) {
              await Delivery.collection.updateOne({ _id: rows.outbox[0]._id },
                { $unset: { followerId: '' } });
            } else {
              const source = rows.follows[0];
              const replacementFollower = oid();
              await Follow.collection.deleteOne({ _id: source._id });
              await Follow.collection.insertOne({ ...source, followerId: replacementFollower });
              const replacement = await Follow.collection.findOne({ _id: source._id });
              assert.equal(String(replacement._id), String(source._id));
              assert.equal(String(replacement.followerId), String(replacementFollower));
              assert.notEqual(String(replacement.followerId), String(follower));
            }
            const claimed = await jobs.claimDue();
            assert.ok(claimed);
            assert.equal(String(claimed.sourceFollowId), String(rows.follows[0]._id));
            let sends = 0;
            await delivery.processClaimedJob(claimed, { provider: injectedProvider(() => {
              sends += 1;
              throw new Error('mismatched source must not send');
            }), deadline: Date.now() + 20000 });
            assert.equal(sends, 0);
            const work = await Delivery.collection.findOne({ _id: claimed._id });
            assert.equal(work.targets[0].status, 'suppressed');
          } finally {
            if (!legacy) await Follow.collection.deleteOne({ _id: rows.follows[0]._id });
          }
        });
      }
    });

    await t.test('receipt mapping, duplicate quarantine, deferred and exact-token cleanup', async () => {
      await fixture(async ({ follower, recipient, sessionId }) => {
        const rows = [installationRow(recipient, sessionId, 'barrier_a'),
          installationRow(recipient, sessionId, 'barrier_b')];
        await Installation.collection.insertMany(rows);
        await community.followUser(follower, recipient);
        const first = await jobs.claimDue();
        await delivery.processClaimedJob(first, { provider: injectedProvider((_inbox, targets) =>
          targets.map((target, index) => index === 0
            ? { token: target.token, status: 'deviceNotRegistered' }
            : { token: target.token, status: 'rejected', code: 'MessageRateExceeded' })),
        deadline: Date.now() + 20000 });
        let work = await Delivery.collection.findOne({ _id: first._id });
        assert.equal(work.targets[0].cleanupPending, true);
        assert.equal(await Installation.collection.countDocuments({ installationId: rows[0].installationId,
          status: 'active' }), 1);
        await Delivery.collection.updateOne({ _id: first._id },
          { $set: { nextAttemptAt: new Date(0) } });
        const second = await jobs.claimDue();
        await delivery.processClaimedJob(second, { provider: injectedProvider((_inbox, targets) =>
          targets.map((target) => ({ token: target.token, status: 'rejected',
            code: 'InvalidCredentials' }))), deadline: Date.now() + 20000 });
        work = await Delivery.collection.findOne({ _id: first._id });
        assert.equal(work.targets[0].cleanupPending, false);
        assert.equal(await Installation.collection.countDocuments({ installationId: rows[0].installationId,
          status: 'unregistered', expoPushToken: null }), 1);
        assert.equal(await Installation.collection.countDocuments({ installationId: rows[1].installationId,
          status: 'active' }), 1);
      });
      await fixture(async ({ follower, recipient, sessionId }) => {
        const rows = [installationRow(recipient, sessionId, 'receipt_a'),
          installationRow(recipient, sessionId, 'receipt_b')];
        await Installation.collection.insertMany(rows);
        await community.followUser(follower, recipient);
        const claimed = await jobs.claimDue();
        const duplicate = `duplicate-${randomUUID()}`;
        await delivery.processClaimedJob(claimed, { provider: injectedProvider((_inbox, targets) =>
          targets.map((target) => ({ token: target.token, status: 'accepted', receiptId: duplicate }))),
        deadline: Date.now() + 20000 });
        const work = await Delivery.collection.findOne({ _id: claimed._id });
        assert.deepEqual(work.targets.map((target) => target.code),
          ['DUPLICATE_TICKET_ID', 'DUPLICATE_TICKET_ID']);
        assert.ok(work.targets.every((target) => target.status === 'unknown' && !target.cleanupPending));
        assert.equal(await Installation.collection.countDocuments({ recipientId: recipient, status: 'active' }), 2);
      });
      await fixture(async ({ follower, recipient, sessionId }) => {
        const row = installationRow(recipient, sessionId, 'cleanup');
        await Installation.collection.insertOne(row);
        await community.followUser(follower, recipient);
        const claimed = await jobs.claimDue();
        const ticket = `ticket-${randomUUID()}`;
        await delivery.processClaimedJob(claimed, { provider: injectedProvider((_inbox, targets) =>
          targets.map((target) => ({ token: target.token, status: 'accepted', receiptId: ticket }))),
        deadline: Date.now() + 20000 });
        assert.equal(await Installation.collection.countDocuments({ installationId: row.installationId,
          status: 'active' }), 1);
        await Delivery.collection.updateOne({ _id: claimed._id }, { $set: {
          status: 'leased', leaseToken: 'crashed-after-ticket-persistence',
          leaseUntil: new Date(0), nextAttemptAt: new Date(0),
          'targets.0.nextReceiptAt': new Date(0) } });
        const pendingClaim = await jobs.claimDue();
        await delivery.processClaimedJob(pendingClaim, { provider: injectedProvider(() => {
          throw new Error('accepted ticket must never resend');
        }, (probes) => probes.map((probe) => ({ ...probe, status: 'pending' }))),
        deadline: Date.now() + 20000 });
        assert.equal(await Installation.collection.countDocuments({ installationId: row.installationId,
          status: 'active' }), 1);
        await Delivery.collection.updateOne({ _id: claimed._id }, { $set: {
          nextAttemptAt: new Date(0), 'targets.0.nextReceiptAt': new Date(0) } });
        const receiptClaim = await jobs.claimDue();
        await delivery.processClaimedJob(receiptClaim, { provider: injectedProvider(() => {
          throw new Error('accepted ticket must never resend');
        }, (probes) => probes.map((probe) => ({ ...probe, status: 'deviceNotRegistered' }))),
        deadline: Date.now() + 20000 });
        const final = await Delivery.collection.findOne({ _id: claimed._id });
        assert.equal(final.targets[0].ticketId, ticket);
        assert.equal(final.targets[0].status, 'providerRejected');
        assert.equal(final.targets[0].cleanupPending, false);
        assert.equal(await Installation.collection.countDocuments({ installationId: row.installationId,
          status: 'unregistered', expoPushToken: null }), 1);
      });
    });

    await t.test('cleanup rollback, changed binding, and uncertain commit remain fenced', async () => {
      await fixture(async ({ follower, recipient, sessionId }) => {
        const row = installationRow(recipient, sessionId, 'rollback');
        await Installation.collection.insertOne(row);
        await community.followUser(follower, recipient);
        const claim = await jobs.claimDue();
        const target = { ...claim.targets[0], status: 'providerRejected',
          code: 'DEVICE_NOT_REGISTERED', cleanupPending: true };
        assert.equal(await jobs.saveDuringLease(claim, [target]), true);
        const original = installations.unregisterExactSnapshot;
        installations.unregisterExactSnapshot = async () => { throw new Error('injected cleanup rollback'); };
        try { await assert.rejects(() => jobs.cleanupExactLeased(claim, target, installations,
          new Date()), /injected cleanup rollback/); }
        finally { installations.unregisterExactSnapshot = original; }
        assert.equal(await Installation.collection.countDocuments({ installationId: row.installationId,
          status: 'active' }), 1);
        await Installation.collection.updateOne({ installationId: row.installationId },
          { $set: { expoPushToken: token('new_account'), bindingGeneration: 2 } });
        assert.equal(await jobs.cleanupExactLeased(claim, target, installations, new Date()), true);
        assert.equal(await Installation.collection.countDocuments({ installationId: row.installationId,
          status: 'active', bindingGeneration: 2 }), 1);
        await Installation.collection.updateOne({ installationId: row.installationId },
          { $set: { expoPushToken: row.expoPushToken, bindingGeneration: 1 } });
        const start = Delivery.db.startSession;
        Delivery.db.startSession = async (...args) => {
          const session = await start.call(Delivery.db, ...args);
          const commit = session.commitTransaction.bind(session);
          session.commitTransaction = async (...options) => {
            await commit(...options);
            throw Object.assign(new Error('injected uncertain cleanup commit'), {
              hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult',
            });
          };
          return session;
        };
        try { await assert.rejects(() => jobs.cleanupExactLeased(claim, target, installations,
          new Date()), /uncertain cleanup commit/); }
        finally { Delivery.db.startSession = start; }
        assert.equal(await Installation.collection.countDocuments({ installationId: row.installationId,
          status: 'unregistered', expoPushToken: null }), 1);
      });
    });
  } finally {
    await mongoose.disconnect();
  }
});
