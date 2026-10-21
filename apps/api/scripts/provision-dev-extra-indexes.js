const mongoose = require('mongoose');

// Development-only provisioner for four supporting indexes (speed and safety;
// none changes what the app can do). Same rules as the other dev provisioners:
// dry-run by default, refuses every database except wecooked-dev, creates only
// the named indexes, never drops or repairs, never touches application data.
//
//   node scripts/provision-dev-extra-indexes.js
//   node scripts/provision-dev-extra-indexes.js --apply --confirm-target=wecooked-dev
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { loadEnv } = require('../src/config/env');
const { databaseConnectionOptions, disconnectDatabase } = require('../src/config/database');
const { inspectCollection } = require('./migrate-notif3-startup-indexes');
const {
  APPROVED_DATABASE, parseArgs, assertApprovedTarget, createIndexOptions,
} = require('./provision-dev-notif3-indexes');

const index = (name, key, extra = {}) => Object.freeze({
  name,
  key: Object.freeze(key.map((pair) => Object.freeze(pair))),
  unique: false,
  partialFilterExpression: null,
  expireAfterSeconds: null,
  ...extra,
});

const INDEX_SETS = Object.freeze([
  Object.freeze({
    collectionName: 'substitutionlookupmisses',
    // One tally row per ingredient per day; the TTL drops rows after 90 days.
    indexes: Object.freeze([
      index('substitution_lookup_miss_ingredient_day', [['ingredientId', 1], ['day', 1]], { unique: true }),
      index('substitution_lookup_miss_ttl', [['day', 1]], { expireAfterSeconds: 90 * 24 * 60 * 60 }),
    ]),
  }),
  Object.freeze({
    collectionName: 'cookhistories',
    // Serves the "already marked cooked in the last 5 minutes?" check.
    indexes: Object.freeze([
      index('cook_history_user_recipe_completed', [['userId', 1], ['recipeId', 1], ['completedAt', -1]]),
    ]),
  }),
  Object.freeze({
    collectionName: 'communityposts',
    // Posts that mention a recipe; most posts have none, so index only those.
    indexes: Object.freeze([
      index('community_post_recipe_created', [['recipeId', 1], ['createdAt', -1], ['_id', -1]], {
        partialFilterExpression: { recipeId: { $exists: true } },
      }),
    ]),
  }),
  Object.freeze({
    collectionName: 'sessions',
    // Serves the refresh-token reuse check; only rotated sessions carry the field.
    indexes: Object.freeze([
      index('session_previous_refresh_hash', [['previousRefreshTokenHash', 1]], {
        partialFilterExpression: { previousRefreshTokenHash: { $exists: true } },
      }),
    ]),
  }),
]);

// The unique index would fail on existing duplicates, so look first and report them.
async function findDuplicateLookupMisses(collection) {
  const rows = await collection.aggregate([
    { $group: { _id: { ingredientId: '$ingredientId', day: '$day' }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $limit: 5 },
  ]).toArray();
  return rows.length;
}

async function provision({ collections, apply = false, logger = console }) {
  const plans = [];
  for (const set of INDEX_SETS) {
    const collection = collections[set.collectionName];
    if (!collection) throw new Error(`Missing collection ${set.collectionName}.`);
    const states = await inspectCollection({ ...set, collection });
    plans.push({ ...set, collection, states, missing: states.filter(({ exists }) => !exists).map(({ required }) => required) });
  }

  const blockers = [];
  const lookup = plans.find(({ collectionName }) => collectionName === 'substitutionlookupmisses');
  if (lookup.missing.some(({ unique }) => unique) && await findDuplicateLookupMisses(lookup.collection) > 0) {
    blockers.push('substitutionlookupmisses has duplicate (ingredientId, day) rows; merge them before the unique index.');
  }

  const reports = plans.map(({ collectionName, states, missing }) => ({
    collection: collectionName, exact: states.length - missing.length, missing: missing.map(({ name }) => name), created: [],
  }));

  if (apply) {
    if (blockers.length) throw Object.assign(new Error('Blocked: nothing was created.'), { blockers });
    for (const [position, plan] of plans.entries()) {
      for (const required of plan.missing) {
        await plan.collection.createIndex(Object.fromEntries(required.key), createIndexOptions(required));
        reports[position].created.push(required.name);
      }
      const final = await inspectCollection({ collectionName: plan.collectionName, indexes: plan.indexes, collection: plan.collection });
      if (final.some(({ exists }) => !exists)) throw new Error(`Postcondition failed on ${plan.collectionName}.`);
      reports[position].exact = final.length;
      reports[position].missing = [];
    }
  }

  const output = { mode: apply ? 'apply' : 'dry-run', database: APPROVED_DATABASE, blockers, reports };
  logger.log(`[dev-extra-indexes] ${JSON.stringify(output)}`);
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
    console.error(`[dev-extra-indexes] failed: ${error.message}${error.blockers ? ` ${JSON.stringify(error.blockers)}` : ''}`);
    process.exitCode = 1;
  });
}

module.exports = { INDEX_SETS, findDuplicateLookupMisses, provision, runCommand };
