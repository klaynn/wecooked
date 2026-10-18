const mongoose = require('mongoose');

// Freeze Mongoose's schema defaults before requiring any model. Migration
// index creation is owned only by the separately authorized apply path.
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { loadEnv } = require('../src/config/env');
const { databaseConnectionOptions, disconnectDatabase } = require('../src/config/database');
const NotificationDelivery = require('../src/modules/notifications/notification-delivery.model');
const PushInstallation = require('../src/modules/push-installations/push-installation.model');
const { createInterface } = require('node:readline/promises');
const { createHash } = require('node:crypto');
const { NOTIFICATION_DELIVERY_REQUIRED_INDEXES, PUSH_INSTALLATION_V3_CENSUS_INDEXES } = require('../src/config/required-indexes');
const CENSUS_INDEXES = PUSH_INSTALLATION_V3_CENSUS_INDEXES;
const V3_APPROVAL_COLLECTIONS = Object.freeze(['notificationdeliveries', 'pushinstallations']);

const MIGRATION_CONNECTION_OPTIONS = Object.freeze({ autoIndex: false, autoCreate: false });

function migrationConnectionOptions(nodeEnv) {
  return { ...databaseConnectionOptions(nodeEnv), ...MIGRATION_CONNECTION_OPTIONS };
}

async function connectMigrationDatabase(uri, nodeEnv = 'development') {
  await mongoose.connect(uri, migrationConnectionOptions(nodeEnv));
  console.log(`[database] connected to MongoDB database "${mongoose.connection.name}"`);
  return mongoose.connection;
}

function sameKey(actual, required) {
  const entries = Object.entries(actual || {});
  return entries.length === required.key.length
    && required.key.every(([field, direction], index) => entries[index]?.[0] === field && entries[index]?.[1] === direction);
}

function exactIndex(actual, required) {
  return actual.name === required.name
    && sameKey(actual.key, required)
    && (actual.unique === true) === required.unique
    && actual.partialFilterExpression == null
    && (actual.expireAfterSeconds ?? null) === required.expireAfterSeconds
    && actual.sparse !== true
    && (actual.collation == null || (actual.collation.locale === 'simple' && Object.keys(actual.collation).length === 1))
    && actual.hidden !== true;
}

async function preflight(collection, requiredIndexes = NOTIFICATION_DELIVERY_REQUIRED_INDEXES) {
  let indexes;
  try {
    indexes = await collection.listIndexes().toArray();
  } catch (error) {
    if (error?.code === 26 || error?.codeName === 'NamespaceNotFound') indexes = [];
    else throw error;
  }
  const states = requiredIndexes.map((required) => ({
    required,
    exists: indexes.some((index) => exactIndex(index, required)),
    drifted: indexes.some((index) =>
      (index.name === required.name || sameKey(index.key, required)) && !exactIndex(index, required)),
  }));
  return states;
}

async function migrateCollection({ collection, requiredIndexes = NOTIFICATION_DELIVERY_REQUIRED_INDEXES, apply = false, logger = console }) {
  const states = await preflight(collection, requiredIndexes);
  const report = {
    mode: apply ? 'apply' : 'dry-run',
    exact: states.filter((state) => state.exists).length,
    missing: states.filter((state) => !state.exists && !state.drifted).map((state) => state.required.name),
    drifted: states.filter((state) => state.drifted).map((state) => state.required.name),
    indexesCreated: 0,
  };
  if (report.drifted.length) throw Object.assign(new Error(`${collection.collectionName} index drift.`), { report });
  if (apply) {
    for (const state of states.filter((entry) => !entry.exists)) {
      const required = state.required;
      await collection.createIndex(Object.fromEntries(required.key), {
        name: required.name,
        collation: { locale: 'simple' },
        ...(required.unique ? { unique: true } : {}),
        ...(required.expireAfterSeconds !== null ? { expireAfterSeconds: required.expireAfterSeconds } : {}),
      });
      report.indexesCreated += 1;
    }
    const final = await preflight(collection, requiredIndexes);
    if (final.some((state) => !state.exists || state.drifted)) {
      throw Object.assign(new Error(`${collection.collectionName} index postcondition failed.`), { report });
    }
    report.exact = final.length;
    report.missing = [];
  }
  logger.log(`[notifications-v3] ${JSON.stringify(report)}`);
  return report;
}

function parseCommandFlags(argv) {
  if (argv.some((argument) => argument !== '--apply') || new Set(argv).size !== argv.length) {
    throw new Error('Usage: npm run migrate:notifications-v3 -- [--apply]');
  }
  return { apply: argv.includes('--apply') };
}

function databaseName(uri) {
  const match = uri.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i);
  return match ? decodeURIComponent(match[1]) : '';
}

function uriHost(uri) {
  const authority = uri?.match(/^mongodb\+srv:\/\/([^/?]+)(?:[/?]|$)/i)?.[1];
  if (!authority) return null;
  const host = authority.split('@').pop();
  return /^[a-z0-9.-]+$/i.test(host) ? host.toLowerCase() : null;
}

function standardHosts(uri) {
  const authority = uri?.match(/^mongodb:\/\/([^/?]+)(?:[/?]|$)/i)?.[1];
  if (!authority) return [];
  const hosts = authority.split('@').pop().split(',').map((host) => host.toLowerCase());
  return hosts.every((host) => /^[a-z0-9.-]+:[0-9]+$/.test(host)) ? hosts.sort() : [];
}

function sameSet(left, right) {
  return Array.isArray(left) && Array.isArray(right)
    && left.length === right.length
    && new Set(left).size === left.length
    && new Set(right).size === right.length
    && [...left].sort().every((value, index) => value === [...right].sort()[index]);
}

function assertApproval(approval, expectedCollections = V3_APPROVAL_COLLECTIONS) {
  const allowedIndexCollections = new Set([
    'moderatorapplications', 'notificationdeliveries', 'notifications', 'pushinstallations', 'users',
  ]);
  if (!Array.isArray(expectedCollections) || expectedCollections.length === 0
    || expectedCollections.some((name) => !allowedIndexCollections.has(name))
    || new Set(expectedCollections).size !== expectedCollections.length) {
    throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
  }
  if (!approval || approval.kind !== 'independent-owner-approval'
    || !/^https:\/\/github\.com\/klaynn\/wecooked\/issues\/[1-9][0-9]*#issuecomment-[1-9][0-9]*$/.test(approval.reference || '')
    || !Number.isSafeInteger(approval.issueNumber) || approval.issueNumber <= 0
    || !Number.isSafeInteger(approval.commentId) || approval.commentId <= 0
    || approval.reference !== `https://github.com/klaynn/wecooked/issues/${approval.issueNumber}#issuecomment-${approval.commentId}`
    || !/^[0-9a-f]{64}$/.test(approval.approvalDigest || '')
    || !Number.isSafeInteger(approval.operatorGithubId) || approval.operatorGithubId <= 0
    || !Number.isSafeInteger(approval.reviewerGithubId) || approval.reviewerGithubId <= 0
    || approval.operatorGithubId === approval.reviewerGithubId
    || JSON.stringify(approval.operations) !== JSON.stringify(['listIndexes', 'createIndex'])
    || JSON.stringify(approval.collections) !== JSON.stringify(expectedCollections)
    || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(approval.notBefore || '')
    || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(approval.notAfter || '')
    || !Number.isFinite(Date.parse(approval.notBefore))
    || !Number.isFinite(Date.parse(approval.notAfter))
    || Date.parse(approval.notBefore) > Date.now()
    || Date.parse(approval.notAfter) <= Date.now()
    || Date.parse(approval.notAfter) - Date.parse(approval.notBefore) > 60 * 60 * 1000
    || !/^[0-9a-f]{24}$/i.test(approval.projectId || '')
    || !/^[a-z0-9][a-z0-9 _-]{1,80}$/i.test(approval.projectName || '')
    || !/^[a-z0-9][a-z0-9-]{1,62}$/i.test(approval.deployment || '')
    || !/^[a-z0-9_-]+$/i.test(approval.database || '')
    || !/^[a-z0-9_-]+$/i.test(approval.role || '')
    || !/^[a-z0-9_-]+$/i.test(approval.roleDatabase || '')
    || !/^[a-z0-9_.@-]+$/i.test(approval.username || '')
    || !/^[a-z0-9_-]+$/i.test(approval.authDatabase || '')
    || !Array.isArray(approval.hosts) || approval.hosts.length === 0
    || approval.hosts.some((host) => !/^[a-z0-9.-]+:[0-9]+$/i.test(host))
    || !/^[a-z0-9-]+$/i.test(approval.replicaSet || '')) {
    throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
  }
}

async function fetchGithubApproval({
  issueNumber = process.env.NOTIF3_APPROVAL_ISSUE,
  reviewerId = process.env.NOTIF3_APPROVER_GITHUB_ID,
  token = process.env.NOTIF3_GITHUB_TOKEN,
  issueTitle = 'NOTIF3 v3 migration authorization',
  issueLabel = 'notif3-v3-migration-authorization',
  approvalPrefix = 'NOTIF3_V3_APPROVAL',
  expectedCollections = V3_APPROVAL_COLLECTIONS,
  request = fetch,
} = {}) {
  // A designated maintainer comments on the dedicated, profile-specific
  // GitHub Issue with `${approvalPrefix}\n` followed by one JSON object containing projectId,
  // projectName, deployment, database, username, authDatabase, role,
  // roleDatabase, replicaSet, hosts, operations, collections, notBefore,
  // notAfter, operatorGithubId, and reviewerGithubId. The reference and
  // digest come only from GitHub's current comment response. Collection scope
  // is validated exactly for the calling migration profile.
  if (!/^[1-9][0-9]*$/.test(String(issueNumber || ''))
    || !/^[1-9][0-9]*$/.test(String(reviewerId || '')) || !token) {
    throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
  }
  async function read(path) {
    const response = await request(`https://api.github.com${path}`, {
      headers: {
        Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(5000), cache: 'no-store',
    });
    if (!response.ok) throw new Error('GitHub approval verification failed.');
    return response.json();
  }
  const [operator, issue] = await Promise.all([
    read('/user'), read(`/repos/klaynn/wecooked/issues/${issueNumber}`),
  ]);
  if (!Number.isSafeInteger(operator?.id) || operator.id === Number(reviewerId)
    || issue?.number !== Number(issueNumber) || issue?.state !== 'open'
    || issue?.pull_request || issue?.title !== issueTitle
    || !issue?.labels?.some((label) => label.name === issueLabel)
    || !Number.isSafeInteger(issue.comments) || issue.comments < 1 || issue.comments > 100) {
    throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
  }
  const comments = await read(`/repos/klaynn/wecooked/issues/${issueNumber}/comments?per_page=100`);
  if (!Array.isArray(comments) || comments.length !== issue.comments) {
    throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
  }
  const approvalMarker = `${approvalPrefix}\n`;
  const revokedMarker = `${approvalPrefix.replace(/_APPROVAL$/, '')}_REVOKED`;
  const decisions = comments.filter((comment) => comment.user?.id === Number(reviewerId)
    && (comment.body?.startsWith(approvalMarker) || comment.body?.startsWith(revokedMarker)));
  const latest = decisions.at(-1);
  if (!latest?.body?.startsWith(approvalMarker)
    || latest.user?.type !== 'User'
    || !/^[a-z0-9-]{1,39}$/i.test(latest.user.login || '')
    || latest.html_url !== `https://github.com/klaynn/wecooked/issues/${issueNumber}#issuecomment-${latest.id}`) {
    throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
  }
  const reviewer = await read(`/repos/klaynn/wecooked/collaborators/${encodeURIComponent(latest.user.login)}/permission`);
  if (!['write', 'maintain', 'admin'].includes(reviewer?.permission)
    || reviewer?.user?.id !== Number(reviewerId)) {
    throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
  }
  let payload;
  try { payload = JSON.parse(latest.body.slice(approvalMarker.length)); }
  catch (_) { throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || payload.operatorGithubId !== operator.id
    || payload.reviewerGithubId !== Number(reviewerId)) {
    throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
  }
  const approval = {
    ...payload, kind: 'independent-owner-approval', reference: latest.html_url,
    commentId: latest.id, issueNumber: issue.number,
    approvalDigest: createHash('sha256').update(latest.body).digest('hex'),
  };
  assertApproval(approval, expectedCollections);
  return approval;
}

async function confirmApply(approval) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('NOTIF3_OPERATOR_CONFIRMATION_REQUIRED');
  const prompt = `APPLY NOTIF3 V3 #${approval.issueNumber} ${approval.database}`;
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await reader.question(`Type exactly "${prompt}" to continue: `)) === prompt;
  } finally { reader.close(); }
}

function assertApprovedAtlasTarget(env, approval, evidence, expectedCollections = V3_APPROVAL_COLLECTIONS) {
  assertApproval(approval, expectedCollections);
  const { project, cluster } = evidence || {};
  if (databaseName(env.mongodbUri) !== approval.database
    || !/^wecooked[-_]notif3[-_](?:test|isolated)(?:[-_][a-z0-9]+)*$/i.test(approval.database)
    || /prod|shared|dev/i.test(approval.database)
    || !/notif3/i.test(approval.projectName) || !/(?:test|isolated|qa)/i.test(approval.projectName)
    || !/notif3/i.test(approval.deployment) || !/(?:test|isolated|qa)/i.test(approval.deployment)
    || /prod|shared|dev/i.test(`${approval.projectName} ${approval.deployment}`)
    || project?.id !== approval.projectId
    || project?.name !== approval.projectName
    || cluster?.groupId !== approval.projectId
    || cluster?.name !== approval.deployment
    || cluster?.clusterType !== 'REPLICASET'
    || cluster?.stateName !== 'IDLE') {
    throw new Error('Approved Atlas project, deployment, or database mismatch.');
  }
  const atlasSrvHost = uriHost(cluster.connectionStrings?.standardSrv);
  const atlasHosts = standardHosts(cluster.connectionStrings?.standard);
  if (!atlasSrvHost || uriHost(env.mongodbUri) !== atlasSrvHost
    || atlasHosts.length === 0
    || !sameSet(atlasHosts, approval.hosts.map((host) => host.toLowerCase()))
    || new URLSearchParams(cluster.connectionStrings.standard.split('?')[1] || '').get('replicaSet') !== approval.replicaSet
    || new URLSearchParams(env.mongodbUri.split('?')[1] || '').get('tls') === 'false') {
    throw new Error('Approved Atlas connection identity mismatch.');
  }
  return { atlasHosts, atlasSrvHost };
}

function assertConnectedIdentity(connection, approval, atlasIdentity, hello, status,
  expectedCollections = approval?.collections) {
  if (connection.name !== approval.database
    || connection.db?.databaseName !== approval.database
    || connection.client?.options?.srvHost?.toLowerCase() !== atlasIdentity.atlasSrvHost
    || connection.client?.options?.tls !== true
    || hello?.setName !== approval.replicaSet
    || !sameSet(atlasIdentity.atlasHosts, hello?.hosts?.map((host) => host.toLowerCase()))
    || hello?.msg === 'isdbgrid') {
    throw new Error('Connected Mongo deployment identity mismatch.');
  }
  const auth = status?.authInfo;
  const users = auth?.authenticatedUsers;
  const roles = auth?.authenticatedUserRoles;
  const privileges = auth?.authenticatedUserPrivileges;
  if (!Array.isArray(users) || users.length !== 1 || users[0].user !== approval.username
    || users[0].db !== approval.authDatabase
    || !Array.isArray(roles) || roles.length !== 1
    || roles[0].role !== approval.role || roles[0].db !== approval.roleDatabase
    || !Array.isArray(privileges) || privileges.length === 0) {
    throw new Error('Migration credential identity or role mismatch.');
  }
  if (!Array.isArray(expectedCollections) || expectedCollections.length === 0
    || new Set(expectedCollections).size !== expectedCollections.length) {
    throw new Error('Migration credential has unexpected privileges.');
  }
  const actions = new Map();
  for (const privilege of privileges) {
    if (privilege.resource?.db !== approval.database
      || !expectedCollections.includes(privilege.resource?.collection)
      || !Array.isArray(privilege.actions)
      || privilege.actions.some((action) => !['listIndexes', 'createIndex'].includes(action))) {
      throw new Error('Migration credential has unexpected privileges.');
    }
    const collection = privilege.resource.collection;
    if (actions.has(collection)) throw new Error('Migration credential has duplicated privilege resources.');
    actions.set(collection, new Set(privilege.actions));
  }
  if (actions.size !== expectedCollections.length
    || expectedCollections.some((collection) => !actions.has(collection))
    || [...actions.values()].some((set) =>
    !set.has('listIndexes') || !set.has('createIndex') || set.size !== 2)) {
    throw new Error('Migration credential lacks exact index privileges.');
  }
}

async function fetchAtlasCluster({ projectId, deployment, accessToken }) {
  if (!accessToken) throw new Error('Atlas Admin API token required for apply verification.');
  const base = `https://cloud.mongodb.com/api/atlas/v2/groups/${projectId}`;
  const options = {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/vnd.atlas.2025-03-12+json' },
    signal: AbortSignal.timeout(5000),
  };
  const [projectResponse, clusterResponse] = await Promise.all([
    fetch(base, options), fetch(`${base}/clusters/${encodeURIComponent(deployment)}`, options),
  ]);
  if (!projectResponse.ok || !clusterResponse.ok) throw new Error('Atlas deployment verification failed.');
  const [project, cluster] = await Promise.all([projectResponse.json(), clusterResponse.json()]);
  return { project, cluster };
}

function assertCommandTarget(env, { apply = false } = {}) {
  const name = databaseName(env.mongodbUri);
  if (env.nodeEnv === 'production' || /prod/i.test(name)) {
    throw new Error('Refusing notification delivery migration access to a production identity.');
  }
  if (!name || !/^wecooked[-_]notif3[-_](?:test|isolated)(?:[-_][a-z0-9]+)*$/i.test(name)) {
    throw new Error('Notification delivery migration requires an isolated NOTIF3 database binding.');
  }
  if (apply && env.nodeEnv !== 'test') {
    throw new Error('Notification delivery migration apply requires NODE_ENV=test and separate approval.');
  }
}

async function runMigrationCommand({
  argv = process.argv.slice(2), loadEnvironment = loadEnv, connect = connectMigrationDatabase,
  disconnect = disconnectDatabase, collection = NotificationDelivery.collection,
  installationCollection = PushInstallation.collection, logger = console,
  getApproval = fetchGithubApproval, confirm = confirmApply,
  getAtlasCluster = fetchAtlasCluster, atlasAccessToken = process.env.NOTIF3_ATLAS_ADMIN_ACCESS_TOKEN,
} = {}) {
  const flags = parseCommandFlags(argv);
  const env = loadEnvironment();
  assertCommandTarget(env, flags);
  const approval = flags.apply ? await getApproval() : null;
  if (flags.apply) assertApproval(approval);
  const atlasCluster = flags.apply
    ? await getAtlasCluster({ projectId: approval.projectId, deployment: approval.deployment, accessToken: atlasAccessToken })
    : null;
  const atlasIdentity = flags.apply ? assertApprovedAtlasTarget(env, approval, atlasCluster) : null;
  if (flags.apply && !(await confirm(approval))) throw new Error('NOTIF3_OPERATOR_CONFIRMATION_REQUIRED');
  let connected = false;
  try {
    const connection = await connect(env.mongodbUri, env.nodeEnv);
    connected = true;
    if (connection.name !== databaseName(env.mongodbUri)
      || connection.db?.databaseName !== connection.name
      || collection.conn !== connection || installationCollection.conn !== connection) {
      throw new Error('Connected database identity differs from the isolated NOTIF3 target.');
    }
    if (flags.apply) {
      const [hello, status] = await Promise.all([
        connection.db.admin().command({ hello: 1 }),
        connection.db.admin().command({ connectionStatus: 1, showPrivileges: true }),
      ]);
      assertConnectedIdentity(connection, approval, atlasIdentity, hello, status);
      assertApproval(approval);
      const currentApproval = await getApproval();
      if (currentApproval.reference !== approval.reference
        || currentApproval.approvalDigest !== approval.approvalDigest) {
        throw new Error('GitHub migration approval changed after connection.');
      }
      assertApproval(currentApproval);
      logger.log(`[notifications-v3] approval ${JSON.stringify({
        reference: approval.reference, digest: approval.approvalDigest,
        operatorGithubId: approval.operatorGithubId, reviewerGithubId: approval.reviewerGithubId,
        projectId: approval.projectId, deployment: approval.deployment, database: approval.database,
        collections: approval.collections, operations: approval.operations,
        window: [approval.notBefore, approval.notAfter],
        connectedReplicaSet: hello.setName, connectedHosts: hello.hosts,
        role: approval.role, roleDatabase: approval.roleDatabase,
      })}`);
    }
    // Inspect both collections before the first write. A delivery drift must
    // not leave a newly created census index behind on a rejected operation.
    for (const [target, requiredIndexes] of [
      [installationCollection, CENSUS_INDEXES],
      [collection, NOTIFICATION_DELIVERY_REQUIRED_INDEXES],
    ]) {
      const states = await preflight(target, requiredIndexes);
      if (states.some((state) => state.drifted)) {
        throw new Error(`${target.collectionName} index drift.`);
      }
    }
    const installation = await migrateCollection({
      collection: installationCollection, requiredIndexes: CENSUS_INDEXES,
      apply: flags.apply, logger,
    });
    const delivery = await migrateCollection({ collection, apply: flags.apply, logger });
    return { installation, delivery };
  } finally {
    if (connected) await disconnect();
  }
}

if (require.main === module) {
  runMigrationCommand().catch((error) => {
    console.error(`[notifications-v3] failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  sameKey, exactIndex, preflight, migrateCollection, parseCommandFlags, databaseName,
  uriHost, standardHosts, assertCommandTarget, assertApprovedAtlasTarget,
  assertApproval, assertConnectedIdentity, fetchAtlasCluster, runMigrationCommand,
  fetchGithubApproval, confirmApply, MIGRATION_CONNECTION_OPTIONS, migrationConnectionOptions,
  connectMigrationDatabase, V3_APPROVAL_COLLECTIONS,
};
