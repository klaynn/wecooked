const mongoose = require('mongoose');

// Development-only provisioner for the four SEC2 (MFA) indexes the API verifies when
// MFA_ROLLOUT_ENABLED=true. The MFA models turn off automatic index creation on purpose, and
// the guarded SEC2 migration only targets an isolated QA database, so this exists for the one
// approved development database (same target guards as provision-dev-notif3-indexes.js).
// Dry-run by default. It creates only the four named indexes, never drops, repairs or unhides
// anything, and never touches application data.
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { loadEnv } = require('../src/config/env');
const { databaseConnectionOptions, disconnectDatabase } = require('../src/config/database');
const { MFA_REQUIRED_INDEXES } = require('../src/config/required-indexes');
const { APPROVED_DATABASE, parseArgs, assertApprovedTarget } = require('./provision-dev-notif3-indexes');

const INDEX_SETS = Object.freeze([
  { collectionName: 'mfachallenges', indexes: MFA_REQUIRED_INDEXES.challenge },
  { collectionName: 'mfaratelimitbuckets', indexes: MFA_REQUIRED_INDEXES.rateLimit },
  { collectionName: 'mfasecurityevents', indexes: MFA_REQUIRED_INDEXES.event },
  { collectionName: 'sessions', indexes: MFA_REQUIRED_INDEXES.session },
]);

const keyOf = (pairs) => JSON.stringify(pairs.map(([field, direction]) => [field, direction]));

async function listIndexes(collection) {
  try { return await collection.listIndexes().toArray(); }
  catch (error) {
    if (error.code === 26 || error.codeName === 'NamespaceNotFound') return [];
    throw error;
  }
}

function matchesExactly(actual, required) {
  return keyOf(Object.entries(actual.key)) === keyOf(required.key)
    && (actual.unique === true) === required.unique
    && (actual.sparse === true) === required.sparse
    && (actual.expireAfterSeconds ?? null) === required.expireAfterSeconds
    && actual.partialFilterExpression == null && actual.hidden !== true
    && (actual.collation == null || (actual.collation.locale === 'simple' && Object.keys(actual.collation).length === 1));
}

async function inspect(collection, required) {
  const existing = await listIndexes(collection);
  const clash = existing.filter((index) => index.name === required.name || keyOf(Object.entries(index.key)) === keyOf(required.key));
  if (clash.some((index) => !matchesExactly(index, required))) {
    throw Object.assign(new Error('Index drift: refusing to repair.'), { blockers: [required.name] });
  }
  return clash.length > 0;
}

function createOptions(required) {
  return {
    name: required.name,
    collation: { locale: 'simple' },
    ...(required.unique ? { unique: true } : {}),
    ...(required.sparse ? { sparse: true } : {}),
    ...(required.expireAfterSeconds !== null ? { expireAfterSeconds: required.expireAfterSeconds } : {}),
  };
}

async function provision({ collections, apply = false, logger = console }) {
  const reports = [];
  for (const { collectionName, indexes } of INDEX_SETS) {
    const collection = collections[collectionName];
    if (!collection) throw new Error(`Missing collection ${collectionName}.`);
    const missing = [];
    for (const required of indexes) if (!(await inspect(collection, required))) missing.push(required);
    const created = [];
    if (apply) {
      for (const required of missing) {
        await collection.createIndex(Object.fromEntries(required.key), createOptions(required));
        created.push(required.name);
      }
      for (const required of indexes) {
        if (!(await inspect(collection, required))) throw new Error(`Postcondition failed on ${collectionName}.`);
      }
    }
    reports.push({ collection: collectionName, missing: apply ? [] : missing.map(({ name }) => name), created });
  }
  const output = { mode: apply ? 'apply' : 'dry-run', database: APPROVED_DATABASE, reports };
  logger.log(`[dev-mfa-indexes] ${JSON.stringify(output)}`);
  return output;
}

async function runCommand({
  argv = process.argv.slice(2), loadEnvironment = loadEnv,
  connect = (uri, nodeEnv) => mongoose.connect(uri, { ...databaseConnectionOptions(nodeEnv), autoIndex: false, autoCreate: false }),
  disconnect = disconnectDatabase, connection = () => mongoose.connection, logger = console,
} = {}) {
  const args = parseArgs(argv);
  const env = loadEnvironment();
  assertApprovedTarget(env);
  let connected = false;
  try {
    await connect(env.mongodbUri, env.nodeEnv);
    connected = true;
    const active = connection();
    if (active.name !== APPROVED_DATABASE) throw new Error(`Refusing: connected database is not ${APPROVED_DATABASE}.`);
    const collections = Object.fromEntries(INDEX_SETS.map(({ collectionName }) => [collectionName, active.collection(collectionName)]));
    return await provision({ collections, apply: args.apply, logger });
  } finally {
    if (connected) await disconnect();
  }
}

if (require.main === module) {
  runCommand().catch((error) => {
    console.error(`[dev-mfa-indexes] failed: ${error.message}${error.blockers ? ` ${JSON.stringify(error.blockers)}` : ''}`);
    process.exitCode = 1;
  });
}

module.exports = { INDEX_SETS, createOptions, provision, runCommand };
