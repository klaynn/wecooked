'use strict';

// Isolated SEC2 QA only. No .env load, provider request, data migration,
// schema auto-creation, repair/drop/unhide, or automatic application startup.
const mongoose = require('mongoose');
const { createInterface } = require('node:readline/promises');
const QA_DATABASE = 'wecooked_sec2_qa';
const QA_REPLICA_SET = 'wc_sec2_acceptance';
const INDEX_SETS = Object.freeze([
  { collectionName: 'mfachallenges', indexes: [
    { name: 'mfa_challenge_expiry_ttl', key: { expiresAt: 1 }, unique: false, sparse: false, expireAfterSeconds: 0 },
  ] },
  { collectionName: 'mfaratelimitbuckets', indexes: [
    { name: 'mfa_rate_limit_expiry_ttl', key: { expiresAt: 1 }, unique: false, sparse: false, expireAfterSeconds: 0 },
  ] },
  { collectionName: 'mfasecurityevents', indexes: [
    { name: 'mfa_security_event_user_time', key: { userId: 1, createdAt: -1, _id: -1 }, unique: false, sparse: false, expireAfterSeconds: null },
  ] },
  { collectionName: 'sessions', indexes: [
    { name: 'uniq_mfa_session_challenge', key: { mfaChallengeId: 1 }, unique: true, sparse: true, expireAfterSeconds: null },
  ] },
].map((set) => Object.freeze({ collectionName: set.collectionName,
  indexes: Object.freeze(set.indexes.map((index) => Object.freeze({ ...index, key: Object.freeze(index.key) }))) })));

function sameKey(left, right) {
  return JSON.stringify(Object.entries(left || {})) === JSON.stringify(Object.entries(right || {}));
}

function exactIndex(actual, required) {
  return actual.name === required.name && sameKey(actual.key, required.key)
    && (actual.unique === true) === required.unique && (actual.sparse === true) === required.sparse
    && actual.partialFilterExpression == null && (actual.expireAfterSeconds ?? null) === required.expireAfterSeconds
    && actual.hidden !== true && (actual.collation == null
      || actual.collation.locale === 'simple' && Object.keys(actual.collation).length === 1);
}

async function readIndexes(collection) {
  try { return await collection.listIndexes().toArray(); }
  catch (error) {
    if (error.code === 26 || error.codeName === 'NamespaceNotFound') return [];
    throw new Error('MFA_INDEX_CATALOGUE_UNAVAILABLE');
  }
}

async function inspect(collections) {
  const plans = [];
  for (const set of INDEX_SETS) {
    const collection = collections[set.collectionName];
    if (!collection || collection.collectionName !== set.collectionName) throw new Error('MFA_INDEX_COLLECTION_MISMATCH');
    const existing = await readIndexes(collection);
    const missing = [];
    for (const required of set.indexes) {
      const matches = existing.filter((index) => index.name === required.name || sameKey(index.key, required.key));
      if (matches.some((index) => !exactIndex(index, required))) throw new Error(`MFA_INDEX_DRIFT:${set.collectionName}:${required.name}`);
      if (!matches.some((index) => exactIndex(index, required))) missing.push(required);
    }
    plans.push({ ...set, collection, missing });
  }
  return plans;
}

async function migrateIndexes({ collections, apply = false, logger = console }) {
  const plans = await inspect(collections); // All four collections before first write.
  const reports = [];
  for (const plan of plans) {
    const created = [];
    if (apply) {
      for (const required of plan.missing) {
        await plan.collection.createIndex(required.key, { name: required.name, collation: { locale: 'simple' },
          ...(required.unique ? { unique: true } : {}), ...(required.sparse ? { sparse: true } : {}),
          ...(required.expireAfterSeconds !== null ? { expireAfterSeconds: required.expireAfterSeconds } : {}) });
        created.push(required.name);
      }
    }
    reports.push({ collection: plan.collectionName, missing: apply ? [] : plan.missing.map(({ name }) => name), created });
  }
  if (apply && (await inspect(collections)).some((plan) => plan.missing.length)) throw new Error('MFA_INDEX_POSTCONDITION_FAILED');
  const report = { mode: apply ? 'apply' : 'dry-run', reports };
  logger.log(`[mfa-indexes] ${JSON.stringify(report)}`);
  return report;
}

function assertTarget(nodeEnv, uri) {
  let parsed;
  try { parsed = new URL(uri); } catch (_) { throw new Error('MFA_INDEX_ISOLATED_TARGET_REQUIRED'); }
  if (nodeEnv !== 'test' || parsed.protocol !== 'mongodb:' || parsed.username || parsed.password
    || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
    || parsed.pathname !== `/${QA_DATABASE}` || parsed.hash
    || parsed.searchParams.get('replicaSet') !== QA_REPLICA_SET
    || Array.from(parsed.searchParams.keys()).some((key) => !['replicaSet', 'directConnection'].includes(key))
    || Array.from(parsed.searchParams.keys()).some((key) => parsed.searchParams.getAll(key).length !== 1)
    || parsed.searchParams.has('directConnection') && parsed.searchParams.get('directConnection') !== 'true') {
    throw new Error('MFA_INDEX_ISOLATED_TARGET_REQUIRED');
  }
  return { uri, host: `${parsed.hostname}:${parsed.port || '27017'}` };
}

async function confirmApply() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('MFA_INDEX_OPERATOR_CONFIRMATION_REQUIRED');
  const phrase = `APPLY MFA INDEXES ${QA_DATABASE}`;
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try { return await reader.question(`Type exactly "${phrase}" to continue: `) === phrase; }
  finally { reader.close(); }
}

async function runMigrationCommand({ argv = process.argv.slice(2), nodeEnv = process.env.NODE_ENV,
  uri = process.env.MFA_INDEX_QA_MONGODB_URI, confirm = confirmApply, logger = console,
  connect = (target) => mongoose.createConnection(target, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 }).asPromise(),
} = {}) {
  if (argv.some((arg) => arg !== '--apply') || new Set(argv).size !== argv.length) throw new Error('Usage: node scripts/migrate-mfa-indexes.js [--apply]');
  const target = assertTarget(nodeEnv, uri);
  const apply = argv.includes('--apply');
  if (apply && !(await confirm())) throw new Error('MFA_INDEX_OPERATOR_CONFIRMATION_REQUIRED');
  let connection;
  try {
    connection = await connect(target.uri);
    const hello = await connection.db.admin().command({ hello: 1 });
    if (connection.name !== QA_DATABASE || connection.db.databaseName !== QA_DATABASE
      || hello.setName !== QA_REPLICA_SET || !hello.isWritablePrimary
      || hello.hosts?.length !== 1 || hello.hosts[0] !== target.host) throw new Error('MFA_INDEX_CONNECTED_TARGET_MISMATCH');
    const collections = Object.fromEntries(INDEX_SETS.map((set) => [set.collectionName, connection.db.collection(set.collectionName)]));
    return await migrateIndexes({ collections, apply, logger });
  } finally { if (connection) await connection.close(); }
}

if (require.main === module) {
  runMigrationCommand().catch(() => { console.error('MFA_INDEX_OPERATION_FAILED'); process.exitCode = 1; });
}
module.exports = { QA_DATABASE, QA_REPLICA_SET, INDEX_SETS, exactIndex, migrateIndexes, assertTarget, runMigrationCommand };
