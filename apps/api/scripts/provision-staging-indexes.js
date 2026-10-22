const mongoose = require('mongoose');

// Copies the INDEX DEFINITIONS (never any documents) of the development
// database onto a new, empty deployment database on the same Atlas cluster.
//
// Why a script: the API runs with autoIndex off and refuses to start without
// its release-managed indexes, so an empty database cannot boot by itself.
//
// Safety rules, same spirit as the dev provisioners:
//   - dry-run by default; --apply needs --confirm-target=<target database>
//   - reads the source with listIndexes only; writes the target with
//     createIndexes only; never drops, repairs, renames or inserts documents
//   - refuses a target equal to the source, to wecooked-dev, or to
//     wecooked-production
//   - connection strings come from the environment and are never printed
//
//   SOURCE_MONGODB_URI   defaults to MONGODB_URI (wecooked-dev)
//   TARGET_MONGODB_URI   the new database, with its name in the URI path
//
//   node scripts/provision-staging-indexes.js
//   node scripts/provision-staging-indexes.js --apply --confirm-target=wecooked-staging
const PROTECTED_DATABASES = Object.freeze(['wecooked-dev', 'wecooked-production']);
const SPEC_OPTION_KEYS = Object.freeze([
  'unique', 'sparse', 'expireAfterSeconds', 'partialFilterExpression', 'collation',
  'hidden', 'weights', 'default_language', 'language_override', 'textIndexVersion',
]);

function parseArgs(argv) {
  const apply = argv.includes('--apply');
  const confirms = argv.filter((arg) => arg.startsWith('--confirm-target='));
  const unknown = argv.filter((arg) => arg !== '--apply' && !arg.startsWith('--confirm-target='));
  if (unknown.length > 0) throw new Error(`Unknown argument: ${unknown[0]}`);
  if (confirms.length > 1) throw new Error('Pass --confirm-target only once.');
  return { apply, confirmTarget: confirms[0] ? confirms[0].slice('--confirm-target='.length) : null };
}

function assertTargetAllowed({ sourceName, targetName, apply, confirmTarget }) {
  if (!targetName) throw new Error('TARGET_MONGODB_URI must name a database in its path.');
  if (PROTECTED_DATABASES.includes(targetName)) {
    throw new Error(`Refusing: ${targetName} is a protected database.`);
  }
  if (targetName === sourceName) throw new Error('Refusing: target and source are the same database.');
  if (apply && confirmTarget !== targetName) {
    throw new Error(`Apply requires --confirm-target=${targetName}.`);
  }
}

// listIndexes reports a text index as {_fts:'text', _ftsx:1}; createIndexes needs
// the real field list, which lives in `weights`.
function createKeyFor(index) {
  const keys = Object.keys(index.key);
  if (keys.includes('_fts')) {
    if (keys.some((key) => key !== '_fts' && key !== '_ftsx')) {
      throw new Error(`Compound text index "${index.name}" is not supported by this script.`);
    }
    return Object.fromEntries(Object.keys(index.weights || {}).map((field) => [field, 'text']));
  }
  return index.key;
}

function toCreateSpec(index) {
  const spec = { name: index.name, key: createKeyFor(index) };
  for (const option of SPEC_OPTION_KEYS) {
    if (index[option] !== undefined) spec[option] = index[option];
  }
  return spec;
}

// Identity of an index for drift detection: ordered keys plus every option.
function fingerprint(index) {
  const spec = toCreateSpec(index);
  const optionPart = SPEC_OPTION_KEYS.filter((option) => spec[option] !== undefined)
    .map((option) => [option, spec[option]]);
  return JSON.stringify([Object.entries(spec.key), optionPart]);
}

function planCollection(sourceIndexes, targetIndexes) {
  const target = new Map(targetIndexes.filter((i) => i.name !== '_id_').map((i) => [i.name, i]));
  const create = [];
  const present = [];
  const drifted = [];
  for (const index of sourceIndexes.filter((i) => i.name !== '_id_')) {
    const existing = target.get(index.name);
    if (!existing) create.push(index);
    else if (fingerprint(existing) === fingerprint(index)) present.push(index.name);
    else drifted.push(index.name);
  }
  return { create, present, drifted };
}

function planAll(sourceByCollection, targetByCollection) {
  const reports = Object.keys(sourceByCollection).sort().map((collectionName) => ({
    collectionName,
    ...planCollection(sourceByCollection[collectionName], targetByCollection[collectionName] || []),
  }));
  return {
    reports,
    blockers: reports.flatMap((r) => r.drifted.map((name) => `${r.collectionName}.${name} exists in the target with a different definition.`)),
  };
}

async function readIndexes(db) {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name).filter((name) => !name.startsWith('system.'));
  const result = {};
  for (const name of names) result[name] = await db.collection(name).indexes();
  return result;
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const { apply, confirmTarget } = parseArgs(argv);
  const sourceUri = env.SOURCE_MONGODB_URI || env.MONGODB_URI;
  const targetUri = env.TARGET_MONGODB_URI;
  if (!sourceUri || !targetUri) {
    throw new Error('Set TARGET_MONGODB_URI (and SOURCE_MONGODB_URI, or MONGODB_URI for the source).');
  }

  const options = { serverSelectionTimeoutMS: 15000 };
  const source = await mongoose.createConnection(sourceUri, options).asPromise();
  const target = await mongoose.createConnection(targetUri, options).asPromise();
  try {
    const sourceName = source.db.databaseName;
    const targetName = target.db.databaseName;
    assertTargetAllowed({ sourceName, targetName, apply, confirmTarget });

    const plan = planAll(await readIndexes(source.db), await readIndexes(target.db));
    const output = {
      mode: apply ? 'apply' : 'dry-run', source: sourceName, target: targetName,
      blockers: plan.blockers,
      reports: plan.reports.map((r) => ({
        collection: r.collectionName, create: r.create.map((i) => i.name), present: r.present, drifted: r.drifted,
      })),
    };
    if (apply && plan.blockers.length === 0) {
      for (const report of plan.reports) {
        if (report.create.length === 0) continue;
        await target.db.collection(report.collectionName).createIndexes(report.create.map(toCreateSpec));
      }
      const after = planAll(await readIndexes(source.db), await readIndexes(target.db));
      output.verified = after.blockers.length === 0
        && after.reports.every((r) => r.create.length === 0);
    }
    console.log(JSON.stringify(output, null, 2));
    if (plan.blockers.length > 0 || (apply && output.verified === false)) process.exitCode = 1;
  } finally {
    await source.close();
    await target.close();
  }
}

module.exports = {
  PROTECTED_DATABASES, parseArgs, assertTargetAllowed, toCreateSpec, fingerprint,
  planCollection, planAll,
};

if (require.main === module) {
  require('dotenv').config({ quiet: true });
  main().catch((error) => {
    console.error(`provision-staging-indexes failed: ${error.message}`);
    process.exit(1);
  });
}
