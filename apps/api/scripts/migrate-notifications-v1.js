const mongoose = require('mongoose');
const { createInterface } = require('node:readline/promises');

// Migration CLIs are separate processes. Freeze Mongoose's schema defaults
// before requiring any model so inspection cannot trigger schema index builds
// or collection creation.
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { loadEnv } = require('../src/config/env');
const { databaseConnectionOptions, disconnectDatabase } = require('../src/config/database');
const notif3Migration = require('./migrate-notifications-v3');
const User = require('../src/modules/users/user.model');
const Notification = require('../src/modules/notifications/notification.model');
const { NOTIFICATION_REQUIRED_INDEXES } = require('../src/config/required-indexes');

const MIGRATION_CONNECTION_OPTIONS = Object.freeze({ autoIndex: false, autoCreate: false });

function migrationConnectionOptions(nodeEnv) {
  return { ...databaseConnectionOptions(nodeEnv), ...MIGRATION_CONNECTION_OPTIONS };
}

async function connectMigrationDatabase(uri, nodeEnv = 'development') {
  await mongoose.connect(uri, migrationConnectionOptions(nodeEnv));
  console.log(`[database] connected to MongoDB database "${mongoose.connection.name}"`);
  return mongoose.connection;
}

const LEAVES = Object.freeze(['enabled', 'push', 'email', 'suggestions', 'digest', 'reminders']);
const DEFAULTS = Object.freeze({ push: true, email: true, suggestions: true, digest: false, reminders: true });
const NOTIF3_V1_INDEX_COLLECTIONS = Object.freeze(['notifications']);
const NOTIF3_V1_APPROVAL = Object.freeze({
  issueTitle: 'NOTIF3 v1 index migration authorization',
  issueLabel: 'notif3-v1-index-migration-authorization',
  approvalPrefix: 'NOTIF3_V1_INDEX_APPROVAL',
  expectedCollections: NOTIF3_V1_INDEX_COLLECTIONS,
});

function own(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function analyzePreference(raw, present = raw !== undefined) {
  if (present && (!raw || typeof raw !== 'object' || Array.isArray(raw))) {
    return { malformed: true, present, reason: 'non-object' };
  }
  const source = raw || {};
  if (Object.keys(source).some((key) => !LEAVES.includes(key))) {
    return { malformed: true, present, reason: 'unknown-field' };
  }
  if (LEAVES.some((key) => own(source, key) && typeof source[key] !== 'boolean')) {
    return { malformed: true, present, reason: 'non-boolean' };
  }
  if (own(source, 'enabled') && own(source, 'push') && source.enabled !== source.push) {
    return { malformed: true, present, reason: 'contradictory-alias' };
  }

  const push = own(source, 'push') ? source.push : own(source, 'enabled') ? source.enabled : DEFAULTS.push;
  const target = {
    enabled: push,
    push,
    email: own(source, 'email') ? source.email : DEFAULTS.email,
    suggestions: own(source, 'suggestions') ? source.suggestions : DEFAULTS.suggestions,
    digest: own(source, 'digest') ? source.digest : DEFAULTS.digest,
    reminders: own(source, 'reminders') ? source.reminders : DEFAULTS.reminders,
  };
  const canonical = Object.keys(source).length === LEAVES.length
    && LEAVES.every((key) => own(source, key) && source[key] === target[key]);
  return { malformed: false, present, source, target, canonical };
}

function notificationValue(document) {
  const preferences = document?.preferences;
  const present = !!preferences && own(preferences, 'notifications');
  return { present, raw: present ? preferences.notifications : undefined };
}

function observedPredicate(id, analysis) {
  const clauses = [{ _id: id }];
  if (!analysis.present) {
    clauses.push({ 'preferences.notifications': { $exists: false } });
  } else {
    for (const key of LEAVES) {
      const path = `preferences.notifications.${key}`;
      clauses.push(own(analysis.source, key)
        ? { [path]: analysis.source[key] }
        : { [path]: { $exists: false } });
    }
  }
  return { $and: clauses };
}

function sameKey(actual, required) {
  const entries = Object.entries(actual.key || {});
  return entries.length === required.key.length
    && required.key.every(([field, direction], index) => (
      entries[index]?.[0] === field && entries[index]?.[1] === direction
    ));
}

function exactIndex(actual, required) {
  return actual.name === required.name
    && sameKey(actual, required)
    && (actual.unique === true) === required.unique
    && (actual.partialFilterExpression ?? null) === null
    && (actual.expireAfterSeconds ?? null) === (required.expireAfterSeconds ?? null)
    && actual.sparse !== true
    && (actual.collation == null || (actual.collation.locale === 'simple' && Object.keys(actual.collation).length === 1))
    && actual.hidden !== true;
}

function analyzeIndexes(indexes) {
  const states = [];
  const blockers = [];
  for (const required of NOTIFICATION_REQUIRED_INDEXES) {
    const byName = indexes.find((index) => index.name === required.name);
    const byKey = indexes.filter((index) => sameKey(index, required));
    if (byName && !exactIndex(byName, required)) blockers.push(required.name);
    else if (byKey.some((index) => !exactIndex(index, required))) blockers.push(required.name);
    else states.push({ required, exists: !!byName });
  }
  return { states, blockers };
}

async function listIndexes(collection) {
  try {
    return await collection.listIndexes().toArray();
  } catch (error) {
    if (error?.code === 26 || error?.codeName === 'NamespaceNotFound') return [];
    throw error;
  }
}

async function provisionNotificationIndexes({ notificationCollection, apply = false, logger = console }) {
  const indexes = await listIndexes(notificationCollection);
  const initial = analyzeIndexes(indexes);
  if (initial.blockers.length) {
    throw Object.assign(new Error('Notification index preflight found drift.'), {
      report: { blockers: initial.blockers },
    });
  }
  const missing = initial.states.filter(({ exists }) => !exists).map(({ required }) => required);
  const report = { mode: apply ? 'apply' : 'dry-run', exact: initial.states.length - missing.length,
    missing: missing.map(({ name }) => name), created: [] };
  if (!apply) {
    logger.log(`[notifications-v1-indexes] ${JSON.stringify(report)}`);
    return report;
  }

  for (const required of missing) {
    await notificationCollection.createIndex(Object.fromEntries(required.key), {
      name: required.name,
      collation: { locale: 'simple' },
      ...(required.unique ? { unique: true } : {}),
      ...(required.partialFilterExpression ? { partialFilterExpression: required.partialFilterExpression } : {}),
      ...(required.expireAfterSeconds !== null ? { expireAfterSeconds: required.expireAfterSeconds } : {}),
    });
    report.created.push(required.name);
  }
  const final = analyzeIndexes(await listIndexes(notificationCollection));
  if (final.blockers.length || final.states.some(({ exists }) => !exists)) {
    throw Object.assign(new Error('Notification index postcondition failed.'), {
      report: { ...report, blockers: final.blockers },
    });
  }
  report.exact = final.states.length;
  report.missing = [];
  logger.log(`[notifications-v1-indexes] ${JSON.stringify(report)}`);
  return report;
}

async function preflight(userCollection, notificationCollection) {
  const [documents, indexes] = await Promise.all([
    userCollection.find({}, { projection: { _id: 1, 'preferences.notifications': 1 } }).toArray(),
    listIndexes(notificationCollection),
  ]);
  const users = documents.map((document) => {
    const value = notificationValue(document);
    return { id: document._id, analysis: analyzePreference(value.raw, value.present) };
  });
  return { users, indexes: analyzeIndexes(indexes) };
}

function reportFor(scan, apply) {
  const malformed = scan.users.filter(({ analysis }) => analysis.malformed).length;
  const canonical = scan.users.filter(({ analysis }) => analysis.canonical).length;
  const candidates = scan.users.length - malformed - canonical;
  const missingIndexNames = scan.indexes.states
    .filter(({ exists }) => !exists)
    .map(({ required }) => required.name);
  return {
    mode: apply ? 'apply' : 'dry-run',
    scanned: scan.users.length,
    canonical,
    candidates,
    malformed,
    blockers: malformed + scan.indexes.blockers.length,
    matched: 0,
    changed: 0,
    conflicts: 0,
    indexesCreated: 0,
    pending: candidates + missingIndexNames.length,
    indexes: {
      exact: NOTIFICATION_REQUIRED_INDEXES.length - missingIndexNames.length - scan.indexes.blockers.length,
      missing: missingIndexNames.length,
      missingNames: missingIndexNames,
      drifted: scan.indexes.blockers.length,
      driftedNames: [...scan.indexes.blockers],
    },
  };
}

function setDocument(target) {
  return {
    $set: Object.fromEntries(
      LEAVES.map((key) => [`preferences.notifications.${key}`, target[key]])
    ),
  };
}

async function migrateCollections({ userCollection, notificationCollection, apply = false, logger = console }) {
  const initial = await preflight(userCollection, notificationCollection);
  const report = reportFor(initial, apply);
  if (report.blockers > 0) {
    throw Object.assign(new Error(`Notification migration preflight failed with ${report.blockers} blocker(s).`), { report });
  }
  if (!apply) {
    logger.log(`[notifications-v1] ${JSON.stringify(report)}`);
    return report;
  }

  for (const { id, analysis } of initial.users) {
    if (analysis.canonical) continue;
    const result = await userCollection.updateOne(observedPredicate(id, analysis), setDocument(analysis.target));
    report.matched += result.matchedCount ?? 0;
    report.changed += result.modifiedCount ?? 0;
    if ((result.matchedCount ?? 0) === 0) {
      const current = await userCollection.findOne(
        { _id: id },
        { projection: { _id: 1, 'preferences.notifications': 1 } }
      );
      const value = notificationValue(current);
      const reread = analyzePreference(value.raw, value.present);
      if (reread.malformed || !reread.canonical) {
        report.conflicts += 1;
        throw Object.assign(new Error('Notification preference changed during migration.'), { report });
      }
    }
  }

  const afterPreferences = await preflight(userCollection, notificationCollection);
  if (afterPreferences.users.some(({ analysis }) => analysis.malformed || !analysis.canonical)) {
    throw Object.assign(new Error('Notification preference postcondition failed.'), { report });
  }
  if (afterPreferences.indexes.blockers.length > 0) {
    throw Object.assign(new Error('Notification index state changed during migration.'), { report });
  }

  for (const { required, exists } of afterPreferences.indexes.states) {
    if (exists) continue;
    await notificationCollection.createIndex(Object.fromEntries(required.key), {
      name: required.name,
      collation: { locale: 'simple' },
      ...(required.unique ? { unique: true } : {}),
      ...(required.expireAfterSeconds !== null
        ? { expireAfterSeconds: required.expireAfterSeconds }
        : {}),
    });
    report.indexesCreated += 1;
  }

  const finalState = await preflight(userCollection, notificationCollection);
  if (
    finalState.users.some(({ analysis }) => analysis.malformed || !analysis.canonical)
    || finalState.indexes.blockers.length > 0
    || finalState.indexes.states.some(({ exists }) => !exists)
  ) {
    throw Object.assign(new Error('Notification migration final postcondition failed.'), { report });
  }
  report.pending = 0;
  report.indexes = {
    exact: NOTIFICATION_REQUIRED_INDEXES.length,
    missing: 0,
    missingNames: [],
    drifted: 0,
    driftedNames: [],
  };
  logger.log(`[notifications-v1] ${JSON.stringify(report)}`);
  return report;
}

function parseCommandFlags(argv) {
  const allowed = new Set(['--apply', '--allow-shared-dev', '--indexes-only']);
  if (argv.some((argument) => !allowed.has(argument)) || new Set(argv).size !== argv.length) {
    throw new Error('Usage: npm run migrate:notifications-v1 -- [--apply] [--allow-shared-dev]');
  }
  return {
    apply: argv.includes('--apply'),
    allowSharedDev: argv.includes('--allow-shared-dev'),
    indexesOnly: argv.includes('--indexes-only'),
  };
}

function databaseName(uri) {
  const match = uri.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i);
  return match ? decodeURIComponent(match[1]) : '';
}

async function confirmNotif3V1IndexApply(approval) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('NOTIF3_OPERATOR_CONFIRMATION_REQUIRED');
  const prompt = `APPLY NOTIF3 V1 INDEXES #${approval.issueNumber} ${approval.database}`;
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await reader.question(`Type exactly "${prompt}" to continue: `)) === prompt;
  } finally { reader.close(); }
}

function assertCommandTarget(env, { apply = false, allowSharedDev = false, indexesOnly = false } = {}) {
  const name = databaseName(env.mongodbUri);
  const productionIdentity = /prod/i;
  const sharedIdentity = /(?:^|[-_])(?:prod|production|dev|development)(?:[-_]|$)/i;
  const isolatedNotif1Test = /^wecooked[-_]notif1[-_](?:test|isolated)(?:[-_][a-z0-9]+)*$/i;

  // Production is forbidden before connection for every command mode and flag
  // combination. Keep this check ahead of all shared-development exceptions.
  if (env.nodeEnv === 'production' || productionIdentity.test(name)) {
    throw new Error('Refusing notification migration access to a production identity.');
  }
  if (!name) {
    throw new Error('Refusing notification migration without an explicit database binding.');
  }
  if (allowSharedDev && (env.nodeEnv !== 'development' || name !== 'wecooked-dev')) {
    throw new Error('Refusing shared-development acknowledgement outside exact development database wecooked-dev.');
  }
  if (apply && name === 'wecooked_notif3_test') {
    if (env.nodeEnv !== 'test' || !indexesOnly || allowSharedDev) {
      throw new Error('NOTIF3 v1 apply requires --indexes-only, NODE_ENV=test, and separate approval.');
    }
    return;
  }
  if (indexesOnly && apply && !isolatedNotif1Test.test(name) && !allowSharedDev) {
    throw new Error('Refusing notification index apply without an isolated non-production database binding.');
  }
  if (!apply) return;
  if (allowSharedDev) return;
  if (sharedIdentity.test(name) || !isolatedNotif1Test.test(name)) {
    throw new Error('Refusing notification migration apply without an isolated non-production database binding.');
  }
}

async function runMigrationCommand({
  argv = process.argv.slice(2),
  loadEnvironment = loadEnv,
  connect = connectMigrationDatabase,
  disconnect = disconnectDatabase,
  getCollections = () => ({
    userCollection: User.collection,
    notificationCollection: Notification.collection,
  }),
  getApproval = () => notif3Migration.fetchGithubApproval(NOTIF3_V1_APPROVAL),
  confirm = confirmNotif3V1IndexApply,
  getAtlasCluster = notif3Migration.fetchAtlasCluster,
  atlasAccessToken = process.env.NOTIF3_ATLAS_ADMIN_ACCESS_TOKEN,
  connection = mongoose.connection,
  logger = console,
} = {}) {
  const flags = parseCommandFlags(argv);
  const env = loadEnvironment();
  assertCommandTarget(env, flags);
  const notif3Apply = flags.apply && flags.indexesOnly && databaseName(env.mongodbUri) === 'wecooked_notif3_test';
  let approval;
  let atlasIdentity;
  if (notif3Apply) {
    approval = await getApproval();
    notif3Migration.assertApproval(approval, NOTIF3_V1_INDEX_COLLECTIONS);
    if (approval.database !== 'wecooked_notif3_test') {
      throw new Error('NOTIF3 v1 index approval does not bind the exact QA database.');
    }
    if (!atlasAccessToken) throw new Error('Atlas Admin API token required for apply verification.');
    const evidence = await getAtlasCluster({
      projectId: approval.projectId, deployment: approval.deployment, accessToken: atlasAccessToken,
    });
    atlasIdentity = notif3Migration.assertApprovedAtlasTarget(
      env, approval, evidence, NOTIF3_V1_INDEX_COLLECTIONS
    );
    if (!(await confirm(approval))) throw new Error('NOTIF3_OPERATOR_CONFIRMATION_REQUIRED');
  }
  let connected = false;
  try {
    const connectedDatabase = await connect(env.mongodbUri, env.nodeEnv);
    connected = true;
    const { notificationCollection } = getCollections();
    if (notif3Apply) {
      const activeConnection = connectedDatabase || connection || mongoose.connection;
      const [hello, status] = await Promise.all([
        activeConnection.db.admin().command({ hello: 1 }),
        activeConnection.db.admin().command({ connectionStatus: 1, showPrivileges: true }),
      ]);
      notif3Migration.assertConnectedIdentity(
        activeConnection, approval, atlasIdentity, hello, status, NOTIF3_V1_INDEX_COLLECTIONS
      );
      notif3Migration.assertApproval(approval, NOTIF3_V1_INDEX_COLLECTIONS);
      const currentApproval = await getApproval();
      notif3Migration.assertApproval(currentApproval, NOTIF3_V1_INDEX_COLLECTIONS);
      if (currentApproval.reference !== approval.reference
        || currentApproval.approvalDigest !== approval.approvalDigest) {
        throw new Error('NOTIF3_EXTERNAL_APPROVAL_REQUIRED');
      }
    }
    if (flags.indexesOnly) {
      return await provisionNotificationIndexes({ notificationCollection, apply: flags.apply, logger });
    }
    return await migrateCollections({ ...getCollections(), apply: flags.apply, logger });
  } finally {
    if (connected) await disconnect();
  }
}

if (require.main === module) {
  runMigrationCommand().catch((error) => {
    console.error(`[notifications-v1] failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  LEAVES,
  DEFAULTS,
  analyzePreference,
  observedPredicate,
  sameKey,
  exactIndex,
  analyzeIndexes,
  preflight,
  migrateCollections,
  provisionNotificationIndexes,
  parseCommandFlags,
  databaseName,
  assertCommandTarget,
  MIGRATION_CONNECTION_OPTIONS,
  migrationConnectionOptions,
  connectMigrationDatabase,
  NOTIF3_V1_INDEX_COLLECTIONS,
  NOTIF3_V1_APPROVAL,
  confirmNotif3V1IndexApply,
  runMigrationCommand,
};
