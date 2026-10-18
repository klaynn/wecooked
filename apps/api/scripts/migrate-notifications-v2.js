const mongoose = require('mongoose');
const { createInterface } = require('node:readline/promises');

// Freeze Mongoose's schema defaults before requiring any model. This command
// may inspect indexes in dry-run mode, but only its explicit apply path may
// create indexes.
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { loadEnv } = require('../src/config/env');
const { databaseConnectionOptions, disconnectDatabase } = require('../src/config/database');
const PushInstallation = require('../src/modules/push-installations/push-installation.model');
const { PUSH_INSTALLATION_V2_REQUIRED_INDEXES } = require('../src/config/required-indexes');
const notif3Migration = require('./migrate-notifications-v3');

const MIGRATION_CONNECTION_OPTIONS = Object.freeze({ autoIndex: false, autoCreate: false });

function migrationConnectionOptions(nodeEnv) {
  return { ...databaseConnectionOptions(nodeEnv), ...MIGRATION_CONNECTION_OPTIONS };
}

async function connectMigrationDatabase(uri, nodeEnv = 'development') {
  await mongoose.connect(uri, migrationConnectionOptions(nodeEnv));
  console.log(`[database] connected to MongoDB database "${mongoose.connection.name}"`);
  return mongoose.connection;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.keys(value).sort().reduce((result, key) => {
      result[key] = canonicalize(value[key]);
      return result;
    }, {});
  }
  return value;
}

function same(value, expected) {
  return JSON.stringify(canonicalize(value ?? null)) === JSON.stringify(canonicalize(expected ?? null));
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
    && same(actual.partialFilterExpression, required.partialFilterExpression)
    && (actual.expireAfterSeconds ?? null) === required.expireAfterSeconds
    && actual.sparse !== true
    && (actual.collation == null || same(actual.collation, { locale: 'simple' }))
    && actual.hidden !== true;
}

function analyzeIndexes(existing) {
  const blockers = [];
  const states = PUSH_INSTALLATION_V2_REQUIRED_INDEXES.map((required) => {
    const sameName = existing.find((index) => index.name === required.name);
    const sameKeys = existing.filter((index) => sameKey(index.key, required));
    if (sameName && !exactIndex(sameName, required)) blockers.push(required.name);
    if (sameKeys.some((index) => !exactIndex(index, required))) blockers.push(required.name);
    return { required, exists: !!sameName && exactIndex(sameName, required) };
  });
  return { states, blockers: [...new Set(blockers)] };
}

async function preflight(collection) {
  let indexes;
  try {
    indexes = await collection.listIndexes().toArray();
  } catch (error) {
    if (error?.code === 26 || error?.codeName === 'NamespaceNotFound') indexes = [];
    else throw error;
  }
  return analyzeIndexes(indexes);
}

async function migrateCollection({ collection, apply = false, logger = console }) {
  const scan = await preflight(collection);
  const missing = scan.states.filter(({ exists }) => !exists);
  const report = {
    mode: apply ? 'apply' : 'dry-run',
    blockers: scan.blockers.length,
    indexesCreated: 0,
    pending: missing.length,
    exact: PUSH_INSTALLATION_V2_REQUIRED_INDEXES.length - missing.length - scan.blockers.length,
    missing: missing.map(({ required }) => required.name),
    drifted: scan.blockers,
  };
  if (report.blockers) throw Object.assign(new Error('Push installation index preflight failed.'), { report });
  if (!apply) {
    logger.log(`[notifications-v2] ${JSON.stringify(report)}`);
    return report;
  }
  for (const { required } of missing) {
    await collection.createIndex(Object.fromEntries(required.key), {
      name: required.name,
      collation: { locale: 'simple' },
      ...(required.unique ? { unique: true } : {}),
      ...(required.partialFilterExpression ? { partialFilterExpression: required.partialFilterExpression } : {}),
    });
    report.indexesCreated += 1;
  }
  const finalState = await preflight(collection);
  if (finalState.blockers.length || finalState.states.some(({ exists }) => !exists)) {
    throw Object.assign(new Error('Push installation index postcondition failed.'), { report });
  }
  report.pending = 0;
  report.exact = PUSH_INSTALLATION_V2_REQUIRED_INDEXES.length;
  report.missing = [];
  logger.log(`[notifications-v2] ${JSON.stringify(report)}`);
  return report;
}

function parseCommandFlags(argv) {
  if (argv.some((argument) => argument !== '--apply') || new Set(argv).size !== argv.length) {
    throw new Error('Usage: npm run migrate:notifications-v2 -- [--apply]');
  }
  return { apply: argv.includes('--apply') };
}

function databaseName(uri) {
  const match = uri.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i);
  return match ? decodeURIComponent(match[1]) : '';
}

function assertCommandTarget(env, { apply = false } = {}) {
  const name = databaseName(env.mongodbUri);
  if (env.nodeEnv === 'production' || /prod/i.test(name)) {
    throw new Error('Refusing push installation migration access to a production identity.');
  }
  if (!name) throw new Error('Refusing push installation migration without an explicit database binding.');
  const approvedNotif2Target = /^wecooked[-_]notif2[-_](?:test|isolated)(?:[-_][a-z0-9]+)*$/i.test(name);
  const approvedNotif3Target = name === 'wecooked_notif3_test';
  if (apply && !approvedNotif2Target && !approvedNotif3Target) {
    throw new Error('Refusing push installation migration apply without an isolated non-production database binding.');
  }
  if (apply && approvedNotif3Target && env.nodeEnv !== 'test') {
    throw new Error('NOTIF3 v2 migration apply requires NODE_ENV=test and separate approval.');
  }
}

async function confirmNotif3V2Apply(approval) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('NOTIF3_OPERATOR_CONFIRMATION_REQUIRED');
  const prompt = `APPLY NOTIF3 V2 #${approval.issueNumber} ${approval.database}`;
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await reader.question(`Type exactly "${prompt}" to continue: `)) === prompt;
  } finally { reader.close(); }
}

async function runMigrationCommand({
  argv = process.argv.slice(2), loadEnvironment = loadEnv, connect = connectMigrationDatabase,
  disconnect = disconnectDatabase, collection = PushInstallation.collection, logger = console,
  getApproval = notif3Migration.fetchGithubApproval, confirm = confirmNotif3V2Apply,
  getAtlasCluster = notif3Migration.fetchAtlasCluster,
  atlasAccessToken = process.env.NOTIF3_ATLAS_ADMIN_ACCESS_TOKEN,
  connection = mongoose.connection,
} = {}) {
  const flags = parseCommandFlags(argv);
  const env = loadEnvironment();
  assertCommandTarget(env, flags);
  const notif3Apply = flags.apply && databaseName(env.mongodbUri) === 'wecooked_notif3_test';
  let approval;
  let atlasIdentity;
  if (notif3Apply) {
    approval = await getApproval();
    notif3Migration.assertApproval(approval);
    if (approval.database !== 'wecooked_notif3_test') {
      throw new Error('NOTIF3 v2 approval does not bind the exact QA database.');
    }
    if (!atlasAccessToken) throw new Error('Atlas Admin API token required for apply verification.');
    const evidence = await getAtlasCluster({
      projectId: approval.projectId,
      deployment: approval.deployment,
      accessToken: atlasAccessToken,
    });
    atlasIdentity = notif3Migration.assertApprovedAtlasTarget(env, approval, evidence);
    if (!(await confirm(approval))) throw new Error('NOTIF3_OPERATOR_CONFIRMATION_REQUIRED');
  }
  let connected = false;
  try {
    const connectedDatabase = await connect(env.mongodbUri, env.nodeEnv);
    connected = true;
    if (notif3Apply) {
      const activeConnection = connectedDatabase || connection || mongoose.connection;
      const [hello, status] = await Promise.all([
        activeConnection.db.admin().command({ hello: 1 }),
        activeConnection.db.admin().command({ connectionStatus: 1, showPrivileges: true }),
      ]);
      notif3Migration.assertConnectedIdentity(activeConnection, approval, atlasIdentity, hello, status);
      notif3Migration.assertApproval(approval);
      const currentApproval = await getApproval();
      notif3Migration.assertApproval(currentApproval);
      if (currentApproval.reference !== approval.reference
        || currentApproval.approvalDigest !== approval.approvalDigest) {
        throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
      }
      logger.log(`[notifications-v2] NOTIF3 approval ${JSON.stringify({
        reference: approval.reference,
        digest: approval.approvalDigest,
        operatorGithubId: approval.operatorGithubId,
        reviewerGithubId: approval.reviewerGithubId,
        projectId: approval.projectId,
        deployment: approval.deployment,
        database: approval.database,
        collections: approval.collections,
        operations: approval.operations,
        window: [approval.notBefore, approval.notAfter],
        connectedReplicaSet: hello.setName,
        connectedHosts: hello.hosts,
        role: approval.role,
        roleDatabase: approval.roleDatabase,
      })}`);
    }
    return await migrateCollection({ collection, apply: flags.apply, logger });
  } finally {
    if (connected) await disconnect();
  }
}

if (require.main === module) {
  runMigrationCommand().catch((error) => {
    console.error(`[notifications-v2] failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  sameKey, exactIndex, analyzeIndexes, preflight, migrateCollection, parseCommandFlags,
  databaseName, assertCommandTarget, MIGRATION_CONNECTION_OPTIONS, migrationConnectionOptions,
  connectMigrationDatabase, confirmNotif3V2Apply, runMigrationCommand,
};
