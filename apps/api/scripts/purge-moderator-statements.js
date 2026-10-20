const { loadEnv } = require('../src/config/env');
const { connectDatabase, disconnectDatabase } = require('../src/config/database');
const ModeratorApplication = require('../src/modules/moderator-applications/moderator-application.model');
const { retentionCutoff } = require('../src/modules/moderator-applications/statement-retention');
const { MODERATOR_STATEMENT_RETENTION_DAYS } = require('@wecooked/contracts');

/**
 * Manual run of the Moderator application answer erase. The API already runs this daily
 * on its own; this script exists to see what is due (dry-run, the default) or to erase on
 * demand (--apply). It reports counts only and never prints an answer.
 */

function eligibleFilter(decidedBefore) {
  return {
    status: { $in: ['approved', 'rejected'] },
    reviewedAt: { $lt: decidedBefore },
    statement: { $exists: true },
  };
}

function parseArgs(argv) {
  const usage = 'Usage: node scripts/purge-moderator-statements.js [--apply]';
  const unknown = argv.filter((arg) => arg !== '--apply');
  if (unknown.length || new Set(argv).size !== argv.length) throw new Error(usage);
  return { apply: argv.includes('--apply') };
}

async function runPurge({ collection, now = new Date(), apply = false, logger = console }) {
  const decidedBefore = retentionCutoff(now);
  const filter = eligibleFilter(decidedBefore);
  const eligible = await collection.countDocuments(filter);
  logger.log(`[purge-moderator-statements] mode=${apply ? 'apply' : 'dry-run'}`);
  logger.log(`[purge-moderator-statements] retention=${MODERATOR_STATEMENT_RETENTION_DAYS} days, decided before ${decidedBefore.toISOString()}`);
  logger.log(`[purge-moderator-statements] eligible=${eligible}`);
  if (!apply) return { applied: false, eligible };
  const result = await collection.updateMany(filter, {
    $unset: { statement: 1 },
    $set: { statementErasedAt: now },
  });
  const modified = result.modifiedCount ?? 0;
  logger.log(`[purge-moderator-statements] erased=${modified}`);
  return { applied: true, eligible, modified };
}

async function runCommand({
  argv = process.argv.slice(2),
  loadEnvironment = loadEnv,
  connect = connectDatabase,
  disconnect = disconnectDatabase,
  getCollection = () => ModeratorApplication.collection,
  logger = console,
} = {}) {
  const { apply } = parseArgs(argv);
  const env = loadEnvironment();
  let connected = false;
  try {
    await connect(env.mongodbUri);
    connected = true;
    return await runPurge({ collection: getCollection(), apply, logger });
  } finally {
    if (connected) await disconnect();
  }
}

if (require.main === module) {
  runCommand().catch((error) => {
    console.error(`[purge-moderator-statements] failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { eligibleFilter, parseArgs, runPurge, runCommand };
