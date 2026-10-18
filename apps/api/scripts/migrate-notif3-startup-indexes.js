const mongoose = require('mongoose');

// This migration only inspects or creates the three startup indexes that do
// not belong to the notification v1/v2/v3 migrations.
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { createInterface } = require('node:readline/promises');
const { loadEnv } = require('../src/config/env');
const { databaseConnectionOptions, disconnectDatabase } = require('../src/config/database');
const {
  REQUIRED_INDEXES,
  MODERATOR_APPLICATION_REQUIRED_INDEXES,
} = require('../src/config/required-indexes');
const notif3Migration = require('./migrate-notifications-v3');

const COLLECTIONS = Object.freeze(['moderatorapplications', 'users']);
const APPROVAL = Object.freeze({
  issueTitle: 'NOTIF3 startup index migration authorization',
  issueLabel: 'notif3-startup-index-migration-authorization',
  approvalPrefix: 'NOTIF3_STARTUP_INDEX_APPROVAL',
  expectedCollections: COLLECTIONS,
});
const INDEX_SETS = Object.freeze([
  Object.freeze({ collectionName: 'users', indexes: REQUIRED_INDEXES }),
  Object.freeze({ collectionName: 'moderatorapplications', indexes: MODERATOR_APPLICATION_REQUIRED_INDEXES }),
]);
const MIGRATION_CONNECTION_OPTIONS = Object.freeze({ autoIndex: false, autoCreate: false });

function migrationConnectionOptions(nodeEnv) {
  return { ...databaseConnectionOptions(nodeEnv), ...MIGRATION_CONNECTION_OPTIONS };
}

async function connectMigrationDatabase(uri, nodeEnv = 'development') {
  await mongoose.connect(uri, migrationConnectionOptions(nodeEnv));
  return mongoose.connection;
}

function parseCommandFlags(argv) {
  if (argv.some((argument) => argument !== '--apply') || new Set(argv).size !== argv.length) {
    throw new Error('Usage: npm run migrate:notif3-startup-indexes -- [--apply]');
  }
  return { apply: argv.includes('--apply') };
}

function sameKey(actual, required) {
  const entries = Object.entries(actual?.key || {});
  return entries.length === required.key.length
    && required.key.every(([field, direction], index) => (
      entries[index]?.[0] === field && entries[index]?.[1] === direction
    ));
}

function exactIndex(actual, required) {
  return actual.name === required.name
    && sameKey(actual, required)
    && (actual.unique === true) === required.unique
    && sameValue(actual.partialFilterExpression ?? null, required.partialFilterExpression ?? null)
    && (actual.expireAfterSeconds ?? null) === (required.expireAfterSeconds ?? null)
    && actual.sparse !== true
    && isDefaultCollation(actual.collation)
    && actual.hidden !== true;
}

// listIndexes reports the effective index collation. Creation must explicitly
// request simple collation so it cannot inherit a locale-specific default.
function isDefaultCollation(collation) {
  return collation == null || sameValue(collation, { locale: 'simple' });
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

function sameValue(left, right) {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
}

async function readIndexes(collection) {
  try {
    return await collection.listIndexes().toArray();
  } catch (error) {
    if (error?.code === 26 || error?.codeName === 'NamespaceNotFound') return [];
    throw error;
  }
}

async function inspectCollection({ collection, collectionName, indexes }) {
  const existing = await readIndexes(collection);
  const states = indexes.map((required) => {
    const byName = existing.find((index) => index.name === required.name);
    const matches = existing.filter((index) => index.name === required.name || sameKey(index, required));
    return { required, exists: !!byName && exactIndex(byName, required),
      drifted: matches.some((index) => !exactIndex(index, required)) };
  });
  const blockers = states.filter(({ drifted }) => drifted).map(({ required }) => required.name);
  if (blockers.length) throw Object.assign(new Error(`Startup index drift on ${collectionName}.`), { blockers });
  return states;
}

function createIndexOptions(required) {
  return {
    name: required.name,
    collation: { locale: 'simple' },
    ...(required.unique ? { unique: true } : {}),
    ...(required.partialFilterExpression ? { partialFilterExpression: required.partialFilterExpression } : {}),
    ...(required.expireAfterSeconds !== null ? { expireAfterSeconds: required.expireAfterSeconds } : {}),
  };
}

async function migrateStartupIndexes({ collections, apply = false, logger = console }) {
  const plans = [];
  for (const set of INDEX_SETS) {
    const collection = collections[set.collectionName];
    if (!collection) throw new Error(`Missing injected collection ${set.collectionName}.`);
    const states = await inspectCollection({ ...set, collection });
    const missing = states.filter(({ exists }) => !exists).map(({ required }) => required);
    plans.push({ ...set, collection, states, missing });
  }

  const reports = plans.map(({ collectionName, states, missing }) => ({
    collection: collectionName,
    exact: states.length - missing.length,
    missing: missing.map(({ name }) => name),
    created: [],
  }));
  if (apply) {
    for (const [position, plan] of plans.entries()) {
      for (const required of plan.missing) {
        await plan.collection.createIndex(Object.fromEntries(required.key), createIndexOptions(required));
        reports[position].created.push(required.name);
      }
    }
    for (const [position, plan] of plans.entries()) {
      const final = await inspectCollection(plan);
      if (final.some(({ exists }) => !exists)) throw new Error(`Startup index postcondition failed on ${plan.collectionName}.`);
      reports[position].exact = final.length;
      reports[position].missing = [];
    }
  }
  const output = { mode: apply ? 'apply' : 'dry-run', reports };
  logger.log(`[notif3-startup-indexes] ${JSON.stringify(output)}`);
  return output;
}

async function confirmApply(approval) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('NOTIF3_OPERATOR_CONFIRMATION_REQUIRED');
  const prompt = `APPLY NOTIF3 STARTUP INDEXES #${approval.issueNumber} ${approval.database}`;
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await reader.question(`Type exactly "${prompt}" to continue: `)) === prompt;
  } finally { reader.close(); }
}

async function runMigrationCommand({
  argv = process.argv.slice(2), loadEnvironment = loadEnv,
  connect = connectMigrationDatabase, disconnect = disconnectDatabase,
  collections = {
    users: require('../src/modules/users/user.model').collection,
    moderatorapplications: require('../src/modules/moderator-applications/moderator-application.model').collection,
  },
  getApproval = () => notif3Migration.fetchGithubApproval(APPROVAL),
  confirm = confirmApply, getAtlasCluster = notif3Migration.fetchAtlasCluster,
  atlasAccessToken = process.env.NOTIF3_ATLAS_ADMIN_ACCESS_TOKEN, connection = mongoose.connection,
  logger = console,
} = {}) {
  const flags = parseCommandFlags(argv);
  const env = loadEnvironment();
  notif3Migration.assertCommandTarget(env, flags);
  const notif3Apply = flags.apply && notif3Migration.databaseName(env.mongodbUri) === 'wecooked_notif3_test';
  let approval;
  let atlasIdentity;
  if (notif3Apply) {
    approval = await getApproval();
    notif3Migration.assertApproval(approval, COLLECTIONS);
    if (approval.database !== 'wecooked_notif3_test') throw new Error('NOTIF3 startup index approval target mismatch.');
    if (!atlasAccessToken) throw new Error('Atlas Admin API token required for apply verification.');
    const evidence = await getAtlasCluster({ projectId: approval.projectId,
      deployment: approval.deployment, accessToken: atlasAccessToken });
    atlasIdentity = notif3Migration.assertApprovedAtlasTarget(env, approval, evidence, COLLECTIONS);
    if (!(await confirm(approval))) throw new Error('NOTIF3_OPERATOR_CONFIRMATION_REQUIRED');
  }
  let connected = false;
  try {
    const connectedDatabase = await connect(env.mongodbUri, env.nodeEnv);
    connected = true;
    if (notif3Apply) {
      const active = connectedDatabase || connection || mongoose.connection;
      const [hello, status] = await Promise.all([
        active.db.admin().command({ hello: 1 }),
        active.db.admin().command({ connectionStatus: 1, showPrivileges: true }),
      ]);
      notif3Migration.assertConnectedIdentity(active, approval, atlasIdentity, hello, status, COLLECTIONS);
      notif3Migration.assertApproval(approval, COLLECTIONS);
      const current = await getApproval();
      notif3Migration.assertApproval(current, COLLECTIONS);
      if (current.reference !== approval.reference || current.approvalDigest !== approval.approvalDigest) {
        throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
      }
    }
    return await migrateStartupIndexes({ collections, apply: flags.apply, logger });
  } finally {
    if (connected) await disconnect();
  }
}

if (require.main === module) {
  runMigrationCommand().catch((error) => {
    console.error(`[notif3-startup-indexes] failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  COLLECTIONS, APPROVAL, INDEX_SETS, MIGRATION_CONNECTION_OPTIONS,
  migrationConnectionOptions, connectMigrationDatabase, parseCommandFlags,
  sameKey, exactIndex, inspectCollection, migrateStartupIndexes, confirmApply,
  runMigrationCommand,
};
