const mongoose = require('mongoose');

// Provisions only the seven AI2 assistant-history indexes that startup
// verification (config/required-indexes.js) requires. Schema automation is
// disabled so the explicit, simple-collation definitions below are the only
// creators. Dry-run by default; never drops, repairs or unhides an index.
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { loadEnv } = require('../src/config/env');
const { databaseConnectionOptions, disconnectDatabase } = require('../src/config/database');
const {
  ASSISTANT_CONVERSATION_REQUIRED_INDEXES,
  ASSISTANT_MESSAGE_REQUIRED_INDEXES,
  ASSISTANT_REQUEST_REQUIRED_INDEXES,
} = require('../src/config/required-indexes');
const { inspectCollection } = require('./migrate-notif3-startup-indexes');

const INDEX_SETS = Object.freeze([
  Object.freeze({ collectionName: 'assistantconversations', indexes: ASSISTANT_CONVERSATION_REQUIRED_INDEXES }),
  Object.freeze({ collectionName: 'assistantmessages', indexes: ASSISTANT_MESSAGE_REQUIRED_INDEXES }),
  Object.freeze({ collectionName: 'assistantrequests', indexes: ASSISTANT_REQUEST_REQUIRED_INDEXES }),
]);
const ENVIRONMENTS = Object.freeze(['development', 'test', 'production']);

function parseArgs(argv) {
  const usage = 'Usage: node scripts/migrate-assistant-history-indexes.js '
    + '--environment=<development|test|production> --database=<name> [--apply]';
  const environments = argv.filter((a) => a.startsWith('--environment='));
  const databases = argv.filter((a) => a.startsWith('--database='));
  const unknown = argv.filter((a) => a !== '--apply' && !a.startsWith('--environment=') && !a.startsWith('--database='));
  const environment = environments[0]?.slice('--environment='.length);
  const database = databases[0]?.slice('--database='.length);
  if (unknown.length || environments.length !== 1 || databases.length !== 1 || new Set(argv).size !== argv.length
    || !ENVIRONMENTS.includes(environment) || !database) {
    throw new Error(usage);
  }
  return { environment, database, apply: argv.includes('--apply') };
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

async function provisionAssistantIndexes({ collections, apply = false, logger = console }) {
  // Preflight every collection before the first write.
  const plans = [];
  for (const set of INDEX_SETS) {
    const collection = collections[set.collectionName];
    if (!collection) throw new Error(`Missing collection ${set.collectionName}.`);
    const states = await inspectCollection({ ...set, collection });
    plans.push({ ...set, collection, missing: states.filter(({ exists }) => !exists).map(({ required }) => required) });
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
      if (final.some(({ exists }) => !exists)) {
        throw new Error(`Assistant index postcondition failed on ${plan.collectionName}.`);
      }
      reports[position].exact = final.length;
      reports[position].missing = [];
    }
  }
  const output = { mode: apply ? 'apply' : 'dry-run', reports };
  logger.log(`[assistant-history-indexes] ${JSON.stringify(output)}`);
  return output;
}

async function runCommand({
  argv = process.argv.slice(2), loadEnvironment = loadEnv,
  connect = (uri, nodeEnv) => mongoose.connect(uri, { ...databaseConnectionOptions(nodeEnv), autoIndex: false, autoCreate: false }),
  disconnect = disconnectDatabase, connection = () => mongoose.connection, logger = console,
} = {}) {
  const args = parseArgs(argv);
  const env = loadEnvironment();
  if (env.nodeEnv !== args.environment) {
    throw new Error(`Refusing environment mismatch: requested ${args.environment}, configured ${env.nodeEnv}.`);
  }
  let connected = false;
  try {
    await connect(env.mongodbUri, env.nodeEnv);
    connected = true;
    const active = connection();
    if (active.name !== args.database) {
      throw new Error(`Refusing database mismatch: requested ${args.database}, connected ${active.name}.`);
    }
    const collections = Object.fromEntries(INDEX_SETS.map(({ collectionName }) => [collectionName, active.collection(collectionName)]));
    return await provisionAssistantIndexes({ collections, apply: args.apply, logger });
  } finally {
    if (connected) await disconnect();
  }
}

if (require.main === module) {
  runCommand().catch((error) => {
    console.error(`[assistant-history-indexes] failed: ${error.message}${error.blockers ? ` ${JSON.stringify(error.blockers)}` : ''}`);
    process.exitCode = 1;
  });
}

module.exports = { INDEX_SETS, parseArgs, createIndexOptions, provisionAssistantIndexes, runCommand };
