const User = require('../modules/users/user.model');
const ModeratorApplication = require('../modules/moderator-applications/moderator-application.model');
const Notification = require('../modules/notifications/notification.model');
const PushInstallation = require('../modules/push-installations/push-installation.model');
const NotificationDelivery = require('../modules/notifications/notification-delivery.model');
const AssistantConversation = require('../modules/assistant/assistant-conversation.model');
const AssistantMessage = require('../modules/assistant/assistant-message.model');
const AssistantRequest = require('../modules/assistant/assistant-request.model');
const Session = require('../modules/sessions/session.model');
const MfaChallenge = require('../modules/auth/mfa-challenge.model');
const MfaRateLimitBucket = require('../modules/auth/mfa-rate-limit.model');
const MfaSecurityEvent = require('../modules/auth/mfa-security-event.model');
const CommunityFeedSnapshot = require('../modules/community/community-feed-snapshot.model');

const MFA_REQUIRED_INDEXES = Object.freeze({
  challenge: Object.freeze([Object.freeze({ name: 'mfa_challenge_expiry_ttl', key: Object.freeze([Object.freeze(['expiresAt', 1])]),
    unique: false, sparse: false, partialFilterExpression: null, expireAfterSeconds: 0 })]),
  rateLimit: Object.freeze([Object.freeze({ name: 'mfa_rate_limit_expiry_ttl', key: Object.freeze([Object.freeze(['expiresAt', 1])]),
    unique: false, sparse: false, partialFilterExpression: null, expireAfterSeconds: 0 })]),
  event: Object.freeze([Object.freeze({ name: 'mfa_security_event_user_time',
    key: Object.freeze([Object.freeze(['userId', 1]), Object.freeze(['createdAt', -1]), Object.freeze(['_id', -1])]),
    unique: false, sparse: false, partialFilterExpression: null, expireAfterSeconds: null })]),
  session: Object.freeze([Object.freeze({ name: 'uniq_mfa_session_challenge', key: Object.freeze([Object.freeze(['mfaChallengeId', 1])]),
    unique: true, sparse: true, partialFilterExpression: null, expireAfterSeconds: null })]),
});

// AI2's frozen ownership, pagination and fixed-retention indexes. Keep these
// independent of schema declarations so startup detects schema/database drift.
const ASSISTANT_CONVERSATION_REQUIRED_INDEXES = Object.freeze([
  Object.freeze({ name: 'userId_1_createRequestId_1',
    key: Object.freeze([Object.freeze(['userId', 1]), Object.freeze(['createRequestId', 1])]),
    unique: true, partialFilterExpression: null, expireAfterSeconds: null }),
  Object.freeze({ name: 'userId_1_createdAt_-1__id_-1',
    key: Object.freeze([Object.freeze(['userId', 1]), Object.freeze(['createdAt', -1]), Object.freeze(['_id', -1])]),
    unique: false, partialFilterExpression: null, expireAfterSeconds: null }),
  Object.freeze({ name: 'expiresAt_1', key: Object.freeze([Object.freeze(['expiresAt', 1])]),
    unique: false, partialFilterExpression: null, expireAfterSeconds: 0 }),
]);
const ASSISTANT_MESSAGE_REQUIRED_INDEXES = Object.freeze([
  Object.freeze({ name: 'userId_1_conversationId_1_sequence_1',
    key: Object.freeze([Object.freeze(['userId', 1]), Object.freeze(['conversationId', 1]), Object.freeze(['sequence', 1])]),
    unique: true, partialFilterExpression: null, expireAfterSeconds: null }),
  Object.freeze({ name: 'expiresAt_1', key: Object.freeze([Object.freeze(['expiresAt', 1])]),
    unique: false, partialFilterExpression: null, expireAfterSeconds: 0 }),
]);
const ASSISTANT_REQUEST_REQUIRED_INDEXES = Object.freeze([
  Object.freeze({ name: 'userId_1_conversationId_1_requestId_1',
    key: Object.freeze([Object.freeze(['userId', 1]), Object.freeze(['conversationId', 1]), Object.freeze(['requestId', 1])]),
    unique: true, partialFilterExpression: null, expireAfterSeconds: null }),
  Object.freeze({ name: 'expiresAt_1', key: Object.freeze([Object.freeze(['expiresAt', 1])]),
    unique: false, partialFilterExpression: null, expireAfterSeconds: 0 }),
]);

const COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES = Object.freeze([
  Object.freeze({ name: 'expiresAt_1',
    key: Object.freeze([Object.freeze(['expiresAt', 1])]),
    unique: false, partialFilterExpression: null, expireAfterSeconds: 0 }),
  Object.freeze({ name: 'viewerId_1_feedType_1_createdAt_-1__id_-1',
    key: Object.freeze([Object.freeze(['viewerId', 1]), Object.freeze(['feedType', 1]),
      Object.freeze(['createdAt', -1]), Object.freeze(['_id', -1])]),
    unique: false, partialFilterExpression: null, expireAfterSeconds: null }),
]);

/**
 * Read-only startup verification of required database indexes the API refuses
 * to run without.
 *
 * Scope of the guarantee, stated precisely: THIS MODULE never creates, drops,
 * repairs, or rebuilds required indexes. It only reads the live index
 * catalogue and refuses to start when a required index is missing or drifted.
 * `scripts/migrate-auth-identities.js` owns auth data normalization; the
 * guarded NOTIF3 startup-index migration provisions the required auth index
 * without applying user-document changes. The User schema deliberately does
 * not declare it (locked by the "the User schema does not declare the
 * migration-owned auth identity index" test in test/user-model.test.js), so
 * Mongoose's index synchronisation never builds it either. Operators create it
 * through the target-appropriate guarded migration.
 *
 * This is NOT a claim that application startup performs no index creation at
 * all: Mongoose's default autoIndex behaviour still manages the other,
 * schema-declared indexes (email, password-reset digest, the challenge TTL
 * index). Ownership of those is out of scope here and unchanged.
 *
 * The check is deliberately exact rather than by-name: an index called
 * `uniq_auth_identity_provider_subject` that is non-unique, keyed in the wrong
 * order, or carrying a different partial filter enforces something other than
 * "one provider+subject pair belongs to at most one User", and a name match
 * alone would silently accept it.
 */
const REQUIRED_INDEXES = Object.freeze([
  Object.freeze({
    name: 'uniq_auth_identity_provider_subject',
    // Ordered key specification. Order is part of the index's identity, so it
    // is expressed as pairs rather than an object literal and compared
    // positionally below.
    key: Object.freeze([
      Object.freeze(['authIdentities.provider', 1]),
      Object.freeze(['authIdentities.subject', 1]),
    ]),
    unique: true,
    partialFilterExpression: Object.freeze({
      'authIdentities.provider': { $exists: true },
      'authIdentities.subject': { $exists: true },
    }),
  }),
]);

const MODERATOR_APPLICATION_REQUIRED_INDEXES = Object.freeze([
  Object.freeze({
    name: 'uniq_pending_moderator_application_per_user',
    key: Object.freeze([Object.freeze(['userId', 1])]),
    unique: true,
    partialFilterExpression: Object.freeze({ status: 'pending' }),
  }),
  Object.freeze({
    name: 'moderator_application_queue',
    key: Object.freeze([
      Object.freeze(['status', 1]),
      Object.freeze(['createdAt', -1]),
      Object.freeze(['_id', -1]),
    ]),
    unique: false,
    partialFilterExpression: null,
  }),
]);

const NOTIFICATION_REQUIRED_INDEXES = Object.freeze([
  Object.freeze({
    name: 'notification_inbox_page',
    key: Object.freeze([
      Object.freeze(['recipientId', 1]),
      Object.freeze(['archivedAt', 1]),
      Object.freeze(['createdAt', -1]),
      Object.freeze(['_id', -1]),
    ]),
    unique: false,
    partialFilterExpression: null,
    expireAfterSeconds: null,
  }),
  Object.freeze({
    name: 'notification_unread_count',
    key: Object.freeze([
      Object.freeze(['recipientId', 1]),
      Object.freeze(['archivedAt', 1]),
      Object.freeze(['readAt', 1]),
    ]),
    unique: false,
    partialFilterExpression: null,
    expireAfterSeconds: null,
  }),
  Object.freeze({
    name: 'uniq_notification_recipient_event',
    key: Object.freeze([
      Object.freeze(['recipientId', 1]),
      Object.freeze(['eventKey', 1]),
    ]),
    unique: true,
    partialFilterExpression: null,
    expireAfterSeconds: null,
  }),
  Object.freeze({
    name: 'notification_expiry_ttl',
    key: Object.freeze([Object.freeze(['expiresAt', 1])]),
    unique: false,
    partialFilterExpression: null,
    expireAfterSeconds: 0,
  }),
]);

const PUSH_INSTALLATION_V2_REQUIRED_INDEXES = Object.freeze([
  Object.freeze({
    name: 'uniq_push_installation_id',
    key: Object.freeze([Object.freeze(['installationId', 1])]),
    unique: true,
    partialFilterExpression: null,
    expireAfterSeconds: null,
  }),
  Object.freeze({
    name: 'uniq_active_expo_push_token',
    key: Object.freeze([Object.freeze(['provider', 1]), Object.freeze(['expoPushToken', 1])]),
    unique: true,
    partialFilterExpression: Object.freeze({ status: 'active', expoPushToken: { $type: 'string' } }),
    expireAfterSeconds: null,
  }),
  Object.freeze({
    name: 'push_installation_recipient_delivery',
    key: Object.freeze([
      Object.freeze(['recipientId', 1]),
      Object.freeze(['status', 1]),
      Object.freeze(['sessionId', 1]),
    ]),
    unique: false,
    partialFilterExpression: null,
    expireAfterSeconds: null,
  }),
]);

const PUSH_INSTALLATION_V3_CENSUS_INDEXES = Object.freeze([
  Object.freeze({
    name: 'push_installation_recipient_token_census',
    key: Object.freeze([
      Object.freeze(['recipientId', 1]),
      Object.freeze(['provider', 1]),
      Object.freeze(['status', 1]),
      Object.freeze(['expoPushToken', 1]),
      Object.freeze(['_id', 1]),
    ]),
    unique: false,
    partialFilterExpression: null,
    expireAfterSeconds: null,
  }),
]);

// Startup verifies both the long-lived NOTIF2 indexes and the separately
// migration-owned NOTIF3 census index. The v2 migration imports only its own
// frozen three-index set; v3 alone creates the census index.
const PUSH_INSTALLATION_REQUIRED_INDEXES = Object.freeze([
  ...PUSH_INSTALLATION_V2_REQUIRED_INDEXES,
  ...PUSH_INSTALLATION_V3_CENSUS_INDEXES,
]);

const NOTIFICATION_DELIVERY_REQUIRED_INDEXES = Object.freeze([
  Object.freeze({
    name: 'uniq_notification_delivery_notification',
    key: Object.freeze([Object.freeze(['notificationId', 1])]),
    unique: true, partialFilterExpression: null, expireAfterSeconds: null,
  }),
  Object.freeze({
    name: 'notification_delivery_due',
    key: Object.freeze([
      Object.freeze(['status', 1]), Object.freeze(['nextAttemptAt', 1]),
      Object.freeze(['leaseUntil', 1]), Object.freeze(['_id', 1]),
    ]),
    unique: false, partialFilterExpression: null, expireAfterSeconds: null,
  }),
  Object.freeze({
    name: 'notification_delivery_expiry_ttl',
    key: Object.freeze([Object.freeze(['expiresAt', 1])]),
    unique: false, partialFilterExpression: null, expireAfterSeconds: 0,
  }),
]);

// Key order is meaningful for an index key specification but NOT for the
// partial filter expression, so filters are compared through a recursively
// key-sorted canonical form.
function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = canonicalize(value[key]);
        return acc;
      }, {});
  }
  return value;
}

function sameFilter(actual, expected) {
  return JSON.stringify(canonicalize(actual)) === JSON.stringify(canonicalize(expected));
}

function describeKey(key) {
  return `{ ${key.map(([field, direction]) => `${field}: ${direction}`).join(', ')} }`;
}

function indexVerificationError(collectionName, name, reason) {
  if (collectionName === CommunityFeedSnapshot.collection.collectionName) {
    return new Error(`Required COMM7 index "${name}" on collection "${collectionName}" ${reason}. ` +
      'Provision the frozen Community ranked-feed indexes through a separately approved isolated database operation. ' +
      'This verifier never creates, repairs, or drops indexes.');
  }
  if ([MfaChallenge, MfaRateLimitBucket, MfaSecurityEvent, Session]
    .some((model) => model.collection.collectionName === collectionName)) {
    return new Error(`Required SEC2 index "${name}" on collection "${collectionName}" ${reason}. ` +
      'Provision only through separately approved MFA database operations. This verifier never creates, repairs, or drops indexes.');
  }
  if ([AssistantConversation, AssistantMessage, AssistantRequest]
    .some((model) => model.collection.collectionName === collectionName)) {
    return new Error(
      `Required AI2 index "${name}" on collection "${collectionName}" ${reason}. ` +
        'Provision the frozen AI2 indexes only through separately approved database operations. ' +
        'This verifier never creates, repairs, or drops indexes.'
    );
  }
  if (collectionName === ModeratorApplication.collection.collectionName) {
    return new Error(
      `Required index "${name}" on collection "${collectionName}" ${reason}. ` +
        'For NOTIF3 QA, run the guarded "npm run migrate:notif3-startup-indexes" migration. ' +
        'This verifier never creates, repairs, or drops indexes.'
    );
  }
  if (collectionName === Notification.collection.collectionName) {
    return new Error(
      `Required index "${name}" on collection "${collectionName}" ${reason}. ` +
        'Run "npm run migrate:notifications-v1" and then the explicit --apply form ' +
        'against an approved non-production database. This verifier never creates, repairs, or drops indexes.'
    );
  }
  if (collectionName === PushInstallation.collection.collectionName) {
    return new Error(
      `Required index "${name}" on collection "${collectionName}" ${reason}. ` +
        'Run the guarded notifications-v3 migration for the recipient token census index, or ' +
        'notifications-v2 for earlier installation indexes, with approved isolated --apply ' +
        'against an approved isolated non-production database. This verifier never creates, repairs, or drops indexes.'
    );
  }
  if (collectionName === NotificationDelivery.collection.collectionName) {
    return new Error(
      `Required index "${name}" on collection "${collectionName}" ${reason}. ` +
        'Run the guarded notifications-v3 migration against an approved isolated database. ' +
        'This verifier never creates, repairs, or drops indexes.'
    );
  }
  return new Error(
    `Required index "${name}" on collection "${collectionName}" ${reason}. ` +
      'For NOTIF3 QA, run the guarded "npm run migrate:notif3-startup-indexes" migration. ' +
      'The auth-identity data migration retains its existing ownership. ' +
      'This check never creates or repairs indexes.'
  );
}

// `key` comes back from MongoDB as a document, so its property order is the
// index's declared key order.
function assertKeyOrder(collectionName, required, actual) {
  const actualEntries = Object.entries(actual.key || {});
  const matches =
    actualEntries.length === required.key.length &&
    required.key.every(
      ([field, direction], position) =>
        actualEntries[position][0] === field && actualEntries[position][1] === direction
    );

  if (!matches) {
    throw indexVerificationError(
      collectionName,
      required.name,
      `must be keyed exactly ${describeKey(required.key)} in that order, found ` +
        `${describeKey(actualEntries)}`
    );
  }
}

function assertIndex(collectionName, required, existing) {
  const actual = existing.find((index) => index.name === required.name);
  if (!actual) {
    throw indexVerificationError(collectionName, required.name, 'is missing');
  }

  assertKeyOrder(collectionName, required, actual);

  const conflictingKey = existing.find((index) => index.name !== required.name
    && JSON.stringify(Object.entries(index.key || {})) === JSON.stringify(required.key));
  if (conflictingKey) {
    throw indexVerificationError(collectionName, required.name,
      `has a conflicting same-key index "${conflictingKey.name}"`);
  }

  if ((actual.unique === true) !== required.unique) {
    throw indexVerificationError(
      collectionName,
      required.name,
      `must be unique: ${required.unique}, found unique: ${actual.unique === true}`
    );
  }

  const actualFilter = actual.partialFilterExpression ?? null;
  if (!sameFilter(actualFilter, required.partialFilterExpression)) {
    throw indexVerificationError(
      collectionName,
      required.name,
      `must carry the partial filter ${JSON.stringify(required.partialFilterExpression)}, found ` +
        `${JSON.stringify(actualFilter)}`
    );
  }

  const actualExpiry = actual.expireAfterSeconds ?? null;
  const requiredExpiry = required.expireAfterSeconds ?? null;
  if (actualExpiry !== requiredExpiry) {
    throw indexVerificationError(
      collectionName,
      required.name,
      `must carry expireAfterSeconds: ${requiredExpiry}, found: ${actualExpiry}`
    );
  }

  if ((actual.sparse === true) !== (required.sparse === true)) {
    throw indexVerificationError(collectionName, required.name, required.sparse === true ? 'must be sparse' : 'must not be sparse');
  }

  // listIndexes reports effective collation, including inherited locale
  // settings. This is not the same as omitting collation at creation time.
  const collation = actual.collation ?? null;
  if (collation !== null && !sameFilter(collation, { locale: 'simple' })) {
    throw indexVerificationError(
      collectionName,
      required.name,
      `must use the default simple collation, found ${JSON.stringify(collation)}`
    );
  }

  if (actual.hidden === true) {
    throw indexVerificationError(collectionName, required.name, 'must be visible to query planning');
  }
}

/**
 * Reads the live index catalogue and throws on the first missing or malformed
 * required index. Uses listIndexes only — no write ever reaches MongoDB from
 * here. `collection` is injectable so tests can drive it without a database.
 */
async function verifyCollectionIndexes(collection, requiredIndexes) {
  const collectionName = collection.collectionName;

  let existing;
  try {
    existing = await collection.listIndexes().toArray();
  } catch (error) {
    // A missing collection (NamespaceNotFound) means the index cannot exist
    // either, and a genuine read failure leaves us unable to prove the shape.
    // Both must stop startup rather than be assumed safe.
    throw new Error(
      `Could not read indexes on collection "${collectionName}": ${error.message}. ` +
        'Startup requires a verified auth identity index.'
    );
  }

  for (const required of requiredIndexes) {
    assertIndex(collectionName, required, existing);
  }

  return requiredIndexes.length;
}

async function verifyRequiredIndexes(options = {}) {
  if (options.mfaRolloutEnabled !== undefined && typeof options.mfaRolloutEnabled !== 'boolean') {
    throw new TypeError('SEC2 rollout gate must be an explicit boolean');
  }
  const collection = options.collection ?? User.collection;
  const logger = options.logger ?? console;
  // Existing unit callers inject only the User collection. Preserve that
  // focused seam; production startup (no injected collection) verifies both.
  const moderatorApplicationCollection =
    options.moderatorApplicationCollection ??
    (Object.hasOwn(options, 'collection') ? null : ModeratorApplication.collection);
  const notificationCollection =
    options.notificationCollection ??
    (Object.hasOwn(options, 'collection') ? null : Notification.collection);
  const pushInstallationCollection =
    options.pushInstallationCollection ??
    (Object.hasOwn(options, 'collection') ? null : PushInstallation.collection);
  const notificationDeliveryCollection =
    options.notificationDeliveryCollection ??
    (Object.hasOwn(options, 'collection') ? null : NotificationDelivery.collection);
  const assistantCollections = [
    [options.assistantConversationCollection ??
      (Object.hasOwn(options, 'collection') ? null : AssistantConversation.collection),
    ASSISTANT_CONVERSATION_REQUIRED_INDEXES],
    [options.assistantMessageCollection ??
      (Object.hasOwn(options, 'collection') ? null : AssistantMessage.collection),
    ASSISTANT_MESSAGE_REQUIRED_INDEXES],
    [options.assistantRequestCollection ??
      (Object.hasOwn(options, 'collection') ? null : AssistantRequest.collection),
    ASSISTANT_REQUEST_REQUIRED_INDEXES],
  ];
  const communityFeedSnapshotCollection = options.communityFeedSnapshotCollection
    ?? (Object.hasOwn(options, 'collection') ? null : CommunityFeedSnapshot.collection);

  let verified = await verifyCollectionIndexes(collection, REQUIRED_INDEXES);
  if (moderatorApplicationCollection) {
    verified += await verifyCollectionIndexes(
      moderatorApplicationCollection,
      MODERATOR_APPLICATION_REQUIRED_INDEXES
    );
  }
  if (notificationCollection) {
    verified += await verifyCollectionIndexes(notificationCollection, NOTIFICATION_REQUIRED_INDEXES);
  }
  if (pushInstallationCollection) {
    verified += await verifyCollectionIndexes(
      pushInstallationCollection,
      PUSH_INSTALLATION_REQUIRED_INDEXES
    );
  }
  if (notificationDeliveryCollection) {
    verified += await verifyCollectionIndexes(
      notificationDeliveryCollection, NOTIFICATION_DELIVERY_REQUIRED_INDEXES
    );
  }

  for (const [assistantCollection, indexes] of assistantCollections) {
    if (assistantCollection) verified += await verifyCollectionIndexes(assistantCollection, indexes);
  }
  if (communityFeedSnapshotCollection) {
    verified += await verifyCollectionIndexes(
      communityFeedSnapshotCollection, COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES
    );
  }

  // This gate adds index requirements only; it must never control factor
  // enforcement. The base requirements run regardless of SEC2 rollout.
  if (options.mfaRolloutEnabled === true) {
    for (const [mfaCollection, indexes] of [
      [options.mfaChallengeCollection ?? MfaChallenge.collection, MFA_REQUIRED_INDEXES.challenge],
      [options.mfaRateLimitCollection ?? MfaRateLimitBucket.collection, MFA_REQUIRED_INDEXES.rateLimit],
      [options.mfaSecurityEventCollection ?? MfaSecurityEvent.collection, MFA_REQUIRED_INDEXES.event],
      [options.mfaSessionCollection ?? Session.collection, MFA_REQUIRED_INDEXES.session],
    ]) verified += await verifyCollectionIndexes(mfaCollection, indexes);
  }

  logger.log(
    moderatorApplicationCollection || notificationCollection || pushInstallationCollection || notificationDeliveryCollection
      || assistantCollections.some(([assistantCollection]) => assistantCollection) || communityFeedSnapshotCollection
      || options.mfaRolloutEnabled === true
      ? `[database] verified ${verified} required index(es) across required collections`
      : `[database] verified ${verified} required index(es) on "${collection.collectionName}"`
  );
}

module.exports = {
  REQUIRED_INDEXES,
  MODERATOR_APPLICATION_REQUIRED_INDEXES,
  NOTIFICATION_REQUIRED_INDEXES,
  PUSH_INSTALLATION_V2_REQUIRED_INDEXES,
  PUSH_INSTALLATION_V3_CENSUS_INDEXES,
  PUSH_INSTALLATION_REQUIRED_INDEXES,
  NOTIFICATION_DELIVERY_REQUIRED_INDEXES,
  ASSISTANT_CONVERSATION_REQUIRED_INDEXES,
  ASSISTANT_MESSAGE_REQUIRED_INDEXES,
  ASSISTANT_REQUEST_REQUIRED_INDEXES,
  COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES,
  MFA_REQUIRED_INDEXES,
  verifyCollectionIndexes,
  verifyRequiredIndexes,
};
