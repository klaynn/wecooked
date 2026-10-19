const mongoose = require('mongoose');

// Development-only provisioner for the two COMM7 community feed snapshot
// indexes the API refuses to start without. Mirrors provision-dev-notif3-indexes:
// refuses every database except wecooked-dev, creates only the two named
// indexes (which also creates the empty collection), never drops/repairs and
// never touches application data. Dry-run by default.
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { loadEnv } = require('../src/config/env');
const { databaseConnectionOptions, disconnectDatabase } = require('../src/config/database');
const { COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES } = require('../src/config/required-indexes');
const { inspectCollection } = require('./migrate-notif3-startup-indexes');
const { APPROVED_DATABASE, parseArgs, assertApprovedTarget, createIndexOptions } = require('./provision-dev-notif3-indexes');

const COLLECTION_NAME = 'communityfeedsnapshots';
const CREATABLE = Object.freeze(new Set(COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES.map(({ name }) => name)));
const INDEX_SET = Object.freeze({ collectionName: COLLECTION_NAME, indexes: COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES });

async function provision({ collection, apply = false, logger = console }) {
  const states = await inspectCollection({ ...INDEX_SET, collection });
  const missing = states.filter(({ exists }) => !exists).map(({ required }) => required);
  const report = { collection: COLLECTION_NAME, exact: states.length - missing.length, missing: missing.map(({ name }) => name), created: [] };
  if (apply) {
    for (const required of missing) {
      await collection.createIndex(Object.fromEntries(required.key), createIndexOptions(required));
      report.created.push(required.name);
    }
    const final = await inspectCollection({ ...INDEX_SET, collection });
    if (final.some(({ exists }) => !exists)) throw new Error(`Postcondition failed on ${COLLECTION_NAME}.`);
    report.exact = final.length;
    report.missing = [];
  }
  const output = { mode: apply ? 'apply' : 'dry-run', database: APPROVED_DATABASE, reports: [report] };
  logger.log(`[dev-comm7-indexes] ${JSON.stringify(output)}`);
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
    return await provision({ collection: active.collection(COLLECTION_NAME), apply: args.apply, logger });
  } finally {
    if (connected) await disconnect();
  }
}

if (require.main === module) {
  runCommand().catch((error) => {
    console.error(`[dev-comm7-indexes] failed: ${error.message}${error.blockers ? ` ${JSON.stringify(error.blockers)}` : ''}`);
    process.exitCode = 1;
  });
}

module.exports = { COLLECTION_NAME, CREATABLE, INDEX_SET, provision, runCommand };
