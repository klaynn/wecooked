const mongoose = require('mongoose');

// Development-only provisioner for the NOTIF3 indexes the API refuses to start
// without. It exists because the guarded notifications-v3 migration (approvals,
// Atlas verification, isolated QA database) intentionally cannot target the
// shared development database. It does NOT replace or weaken that migration:
// it refuses every database except the one approved development target, creates
// only the four named indexes, never drops/repairs/unhides anything and never
// touches application data. The delivery pump is unaffected.
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { loadEnv } = require('../src/config/env');
const { databaseConnectionOptions, disconnectDatabase } = require('../src/config/database');
const {
  PUSH_INSTALLATION_REQUIRED_INDEXES,
  NOTIFICATION_DELIVERY_REQUIRED_INDEXES,
} = require('../src/config/required-indexes');
const { inspectCollection } = require('./migrate-notif3-startup-indexes');

const APPROVED_DATABASE = 'wecooked-dev';
const APPROVED_CLUSTER_SUFFIX = '.9bnfcnk.mongodb.net';
const CREATABLE = Object.freeze(new Set([
  'push_installation_recipient_token_census',
  'uniq_notification_delivery_notification',
  'notification_delivery_due',
  'notification_delivery_expiry_ttl',
]));
const INDEX_SETS = Object.freeze([
  Object.freeze({ collectionName: 'pushinstallations', indexes: PUSH_INSTALLATION_REQUIRED_INDEXES }),
  Object.freeze({ collectionName: 'notificationdeliveries', indexes: NOTIFICATION_DELIVERY_REQUIRED_INDEXES }),
]);

function parseArgs(argv) {
  const usage = 'Usage: node scripts/provision-dev-notif3-indexes.js [--apply --confirm-target=wecooked-dev]';
  const confirms = argv.filter((a) => a.startsWith('--confirm-target='));
  const unknown = argv.filter((a) => a !== '--apply' && !a.startsWith('--confirm-target='));
  const apply = argv.includes('--apply');
  if (unknown.length || confirms.length > 1 || new Set(argv).size !== argv.length) throw new Error(usage);
  if (apply && confirms[0] !== `--confirm-target=${APPROVED_DATABASE}`) {
    throw new Error(`Apply requires the typed target confirmation --confirm-target=${APPROVED_DATABASE}.`);
  }
  if (!apply && confirms.length) throw new Error(usage);
  return { apply };
}

function assertApprovedTarget(env) {
  if (env.nodeEnv !== 'development') throw new Error('Refusing: NODE_ENV must be development.');
  let uri;
  try { uri = new URL(env.mongodbUri.replace(/^mongodb\+srv:/, 'https:').replace(/^mongodb:/, 'http:')); }
  catch { throw new Error('Refusing: unreadable database URI.'); }
  const name = decodeURIComponent(uri.pathname.replace(/^\//, ''));
  if (name !== APPROVED_DATABASE) throw new Error(`Refusing: database must be exactly ${APPROVED_DATABASE}.`);
  if (!env.mongodbUri.startsWith('mongodb+srv://') || !uri.hostname.endsWith(APPROVED_CLUSTER_SUFFIX)) {
    throw new Error('Refusing: cluster is not the approved development cluster.');
  }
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

async function provision({ collections, apply = false, logger = console }) {
  const plans = [];
  for (const set of INDEX_SETS) {
    const collection = collections[set.collectionName];
    if (!collection) throw new Error(`Missing collection ${set.collectionName}.`);
    const states = await inspectCollection({ ...set, collection });
    const missing = states.filter(({ exists }) => !exists).map(({ required }) => required);
    const outside = missing.filter(({ name }) => !CREATABLE.has(name)).map(({ name }) => name);
    if (outside.length) {
      throw Object.assign(new Error(`Refusing to create indexes outside the approved four on ${set.collectionName}.`), { blockers: outside });
    }
    plans.push({ ...set, collection, missing });
  }
  const reports = plans.map(({ collectionName, indexes, missing }) => ({
    collection: collectionName, exact: indexes.length - missing.length, missing: missing.map(({ name }) => name), created: [],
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
      if (final.some(({ exists }) => !exists)) throw new Error(`Postcondition failed on ${plan.collectionName}.`);
      reports[position].exact = final.length;
      reports[position].missing = [];
    }
  }
  const output = { mode: apply ? 'apply' : 'dry-run', database: APPROVED_DATABASE, reports };
  logger.log(`[dev-notif3-indexes] ${JSON.stringify(output)}`);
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
    console.error(`[dev-notif3-indexes] failed: ${error.message}${error.blockers ? ` ${JSON.stringify(error.blockers)}` : ''}`);
    process.exitCode = 1;
  });
}

module.exports = {
  APPROVED_DATABASE, APPROVED_CLUSTER_SUFFIX, CREATABLE, INDEX_SETS,
  parseArgs, assertApprovedTarget, createIndexOptions, provision, runCommand,
};
