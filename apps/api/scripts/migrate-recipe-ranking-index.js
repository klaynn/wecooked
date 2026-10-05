const mongoose = require('mongoose');

const Recipe = require('../src/modules/recipes/recipe.model');
const { isPublicHttpsUrl } = require('../src/shared/validation/public-https-url');

const MIGRATION_CONNECTION_OPTIONS = Object.freeze({ autoIndex: false, autoCreate: false });
const DERIVED_FIELD = 'imageUrlIsPublicHttps';
const PRODUCTION_DATABASE_NAME = 'wecooked-production';

const FROZEN_INDEX = Object.freeze({
  key: Object.freeze({ title: 'text', description: 'text' }),
  options: Object.freeze({
    name: 'recipe_title_description_text_v1',
    weights: Object.freeze({ title: 10, description: 1 }),
    default_language: 'english',
    language_override: 'language',
  }),
});

class MigrationConflictError extends Error {
  constructor(report) {
    super('Recipe ranking migration stopped on a stale Recipe snapshot.');
    this.name = 'MigrationConflictError';
    this.code = 'RECIPE_RANKING_MIGRATION_STALE_SNAPSHOT';
    this.report = report;
  }
}

class MigrationWriteError extends Error {
  constructor(report, cause) {
    super('Recipe ranking derived-field write failed.', { cause });
    this.name = 'MigrationWriteError';
    this.code = 'RECIPE_RANKING_MIGRATION_WRITE_FAILED';
    this.report = report;
  }
}

function own(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function deriveImageUrlIsPublicHttps(imageUrl) {
  return typeof imageUrl === 'string' && isPublicHttpsUrl(imageUrl.trim());
}

function isTextIndex(index) {
  return Object.values(index.key || {}).includes('text')
    || index.key?._fts === 'text'
    || (index.weights && Object.keys(index.weights).length > 0);
}

function exactWeights(weights) {
  return !!weights
    && Object.keys(weights).length === 2
    && weights.title === 10
    && weights.description === 1;
}

function exactPhysicalIndex(index) {
  const physicalTextKey = index.key?._fts === 'text'
    && index.key?._ftsx === 1
    && Object.keys(index.key).length === 2;
  const declaredTextKey = Object.entries(index.key || {}).length === 2
    && Object.entries(FROZEN_INDEX.key).every(([field, type], position) => {
      const entry = Object.entries(index.key || {})[position];
      return entry?.[0] === field && entry?.[1] === type;
    });

  return index.name === FROZEN_INDEX.options.name
    && (physicalTextKey || declaredTextKey)
    && exactWeights(index.weights)
    && index.default_language === 'english'
    && index.language_override === 'language'
    && index.unique !== true
    && index.sparse !== true
    && index.hidden !== true
    && !own(index, 'expireAfterSeconds')
    && !own(index, 'partialFilterExpression');
}

function analyzeIndexes(indexes) {
  const exact = indexes.filter(exactPhysicalIndex);
  const blockers = indexes.filter((index) => (
    (index.name === FROZEN_INDEX.options.name || isTextIndex(index))
    && !exactPhysicalIndex(index)
  ));
  return {
    exact: exact.length === 1,
    missing: exact.length === 0 && blockers.length === 0,
    blockers: blockers.map((index) => index.name || '(unnamed)'),
  };
}

async function readCatalogue(collection) {
  try {
    return await collection.listIndexes().toArray();
  } catch (error) {
    if (error?.code === 26 || error?.codeName === 'NamespaceNotFound') return [];
    throw error;
  }
}

async function readRecipeDocuments(collection) {
  try {
    return await collection.find({}, {
      projection: { _id: 1, imageUrl: 1, [DERIVED_FIELD]: 1 },
    }).toArray();
  } catch (error) {
    if (error?.code === 26 || error?.codeName === 'NamespaceNotFound') return [];
    throw error;
  }
}

function analyzeDerivedDocuments(documents) {
  const pending = [];
  const counts = {
    totalRecipeCount: documents.length,
    publicHttpsImageCount: 0,
    invalidImageCount: 0,
    absentImageCount: 0,
    alignedDerivedCount: 0,
    missingDerivedCount: 0,
    staleDerivedCount: 0,
  };

  for (const document of documents) {
    const expected = deriveImageUrlIsPublicHttps(document.imageUrl);
    if (expected) counts.publicHttpsImageCount += 1;
    else if (document.imageUrl == null) counts.absentImageCount += 1;
    else counts.invalidImageCount += 1;

    if (!own(document, DERIVED_FIELD)) {
      counts.missingDerivedCount += 1;
      pending.push({ document, expected });
    } else if (document[DERIVED_FIELD] !== expected) {
      counts.staleDerivedCount += 1;
      pending.push({ document, expected });
    } else {
      counts.alignedDerivedCount += 1;
    }
  }

  return { ...counts, wouldModifyCount: pending.length, pending };
}

function exactFieldSnapshot(field, document) {
  if (!own(document, field)) return { [field]: { $exists: false } };
  return {
    $and: [
      { [field]: { $exists: true } },
      { [field]: document[field] },
    ],
  };
}

function derivedFieldUpdateFilter(document) {
  return {
    _id: document._id,
    $and: [
      exactFieldSnapshot('imageUrl', document),
      exactFieldSnapshot(DERIVED_FIELD, document),
    ],
  };
}

function applyDerivedReport(report, analysis) {
  for (const field of [
    'totalRecipeCount',
    'publicHttpsImageCount',
    'invalidImageCount',
    'absentImageCount',
    'alignedDerivedCount',
    'missingDerivedCount',
    'staleDerivedCount',
    'wouldModifyCount',
  ]) {
    report[field] = analysis[field];
  }
}

async function migrateRecipeRankingIndex({ collection, apply = false, logger = console }) {
  const beforeIndex = analyzeIndexes(await readCatalogue(collection));
  const beforeDerived = analyzeDerivedDocuments(await readRecipeDocuments(collection));
  const report = {
    mode: apply ? 'apply' : 'dry-run',
    exact: beforeIndex.exact,
    wouldCreate: beforeIndex.missing,
    created: 0,
    blockers: beforeIndex.blockers,
    plannedModifyCount: beforeDerived.wouldModifyCount,
    modifiedCount: 0,
    partialApply: false,
    derivedAligned: beforeDerived.wouldModifyCount === 0,
  };
  applyDerivedReport(report, beforeDerived);

  if (beforeIndex.blockers.length > 0) {
    throw Object.assign(new Error('Recipe ranking index preflight failed.'), { report });
  }
  if (!apply) {
    logger.log(`[recipe-ranking-index] ${JSON.stringify(report)}`);
    return report;
  }

  for (const { document, expected } of beforeDerived.pending) {
    let result;
    try {
      result = await collection.updateOne(
        derivedFieldUpdateFilter(document),
        { $set: { [DERIVED_FIELD]: expected } }
      );
    } catch (cause) {
      report.partialApply = report.modifiedCount > 0;
      throw new MigrationWriteError(report, cause);
    }
    if (result?.matchedCount !== 1 || result?.modifiedCount !== 1) {
      report.partialApply = report.modifiedCount > 0;
      throw new MigrationConflictError(report);
    }
    report.modifiedCount += 1;
  }

  if (beforeIndex.missing) {
    try {
      await collection.createIndex(FROZEN_INDEX.key, FROZEN_INDEX.options);
      report.created = 1;
    } catch (cause) {
      report.partialApply = report.modifiedCount > 0;
      throw Object.assign(new Error('Recipe ranking index creation failed.', { cause }), {
        code: 'RECIPE_RANKING_INDEX_WRITE_FAILED',
        report,
      });
    }
  }

  const afterIndex = analyzeIndexes(await readCatalogue(collection));
  if (!afterIndex.exact || afterIndex.blockers.length > 0) {
    report.blockers = afterIndex.blockers;
    report.partialApply = report.modifiedCount > 0;
    throw Object.assign(new Error('Recipe ranking index postcondition failed.'), { report });
  }

  const afterDerived = analyzeDerivedDocuments(await readRecipeDocuments(collection));
  applyDerivedReport(report, afterDerived);
  if (afterDerived.wouldModifyCount > 0) {
    report.partialApply = report.modifiedCount > 0;
    throw Object.assign(new Error('Recipe ranking derived-field postcondition failed.'), { report });
  }

  report.exact = true;
  report.wouldCreate = false;
  report.derivedAligned = true;
  logger.log(`[recipe-ranking-index] ${JSON.stringify(report)}`);
  return report;
}

function parseCommandFlags(argv) {
  const allowed = new Set(['--apply', '--allow-production']);
  if (argv.some((argument) => !allowed.has(argument)) || new Set(argv).size !== argv.length) {
    throw new Error(
      'Usage: npm run migrate:recipe-ranking-index -- [--apply] [--allow-production]'
    );
  }
  return {
    apply: argv.includes('--apply'),
    allowProduction: argv.includes('--allow-production'),
  };
}

function databaseName(uri) {
  const match = String(uri || '').match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i);
  return match ? decodeURIComponent(match[1]) : '';
}

function assertDatabaseTarget(name, {
  apply = false,
  allowProduction = false,
  nodeEnv = process.env.NODE_ENV,
} = {}) {
  if (allowProduction) {
    if (nodeEnv !== 'production') {
      throw new Error('Refusing production recipe ranking migration unless NODE_ENV=production.');
    }
    if (name !== PRODUCTION_DATABASE_NAME) {
      throw new Error(`Refusing production recipe ranking migration outside ${PRODUCTION_DATABASE_NAME}.`);
    }
    return;
  }

  if (!name || /prod(?:uction)?/i.test(name)) {
    throw new Error('Refusing recipe ranking migration access without a non-production database binding.');
  }
  if (apply && (!/rank1/i.test(name) || !/(?:test|isolated)/i.test(name))) {
    throw new Error('Refusing recipe ranking index apply outside an isolated RANK1 test database.');
  }
}

function assertCommandTarget(uri, options = {}) {
  const name = databaseName(uri);
  assertDatabaseTarget(name, options);
  return name;
}

async function runMigrationCommand({
  argv = process.argv.slice(2),
  uri = process.env.RECIPE_RANKING_MONGO_URI,
  connect = (value, options) => mongoose.connect(value, options),
  disconnect = () => mongoose.disconnect(),
  getCollection = () => Recipe.collection,
  getConnectedDatabaseName = () => mongoose.connection.db?.databaseName,
  nodeEnv = process.env.NODE_ENV,
  logger = console,
} = {}) {
  const flags = parseCommandFlags(argv);
  const options = { ...flags, nodeEnv };
  const selectedDatabaseName = assertCommandTarget(uri, options);
  let connected = false;
  try {
    await connect(uri, MIGRATION_CONNECTION_OPTIONS);
    connected = true;
    const connectedDatabaseName = getConnectedDatabaseName();
    assertDatabaseTarget(connectedDatabaseName, options);
    if (connectedDatabaseName !== selectedDatabaseName) {
      throw new Error('Refusing recipe ranking migration because the connected database differs from the selected database.');
    }
    logger.log(`[recipe-ranking-index] connectedDatabase=${connectedDatabaseName}`);
    return await migrateRecipeRankingIndex({ collection: getCollection(), apply: flags.apply, logger });
  } finally {
    if (connected) await disconnect();
  }
}

function secretSafeErrorMessage() {
  return 'Recipe ranking migration failed.';
}

function logCommandFailure(error, logger = console) {
  logger.error(`[recipe-ranking-index] failed: ${secretSafeErrorMessage(error)}`);
}

if (require.main === module) {
  runMigrationCommand().catch((error) => {
    logCommandFailure(error);
    process.exitCode = 1;
  });
}

module.exports = {
  DERIVED_FIELD,
  FROZEN_INDEX,
  MIGRATION_CONNECTION_OPTIONS,
  PRODUCTION_DATABASE_NAME,
  MigrationConflictError,
  MigrationWriteError,
  deriveImageUrlIsPublicHttps,
  isTextIndex,
  exactPhysicalIndex,
  analyzeIndexes,
  analyzeDerivedDocuments,
  derivedFieldUpdateFilter,
  migrateRecipeRankingIndex,
  parseCommandFlags,
  databaseName,
  assertDatabaseTarget,
  assertCommandTarget,
  runMigrationCommand,
  secretSafeErrorMessage,
  logCommandFailure,
};
