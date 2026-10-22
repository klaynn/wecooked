const crypto = require('node:crypto');
const mongoose = require('mongoose');
const auditLogRepository = require('./audit-log.repository');
const { loadEnv } = require('../../config/env');
const { ROLES, STATUSES } = require('../users/user.model');
const { hasCapability } = require('../../shared/security/capabilities');

const OPERATION_CAPABILITY = Object.freeze({
  AUDIT_LOGS_LIST: 'monitoring.read', ADMIN_USER_STATUS: 'users.manage',
  STAFF_APPLICATION_APPROVE: 'staff.manage', STAFF_APPLICATION_REJECT: 'staff.manage',
  STAFF_MODERATOR_DEMOTE: 'staff.manage', CATALOG_RECIPE_WRITE: 'catalog.write',
  CATALOG_INGREDIENT_WRITE: 'catalog.write', CATALOG_SUBSTITUTION_WRITE: 'catalog.write',
  CATALOG_RECIPE_REVIEW: 'catalog.review',
});
const definitions = {};
function define(names, targetType, metadataKeys = [], options = {}) {
  for (const name of names.split(' ')) definitions[name] = Object.freeze({ targetType, metadataKeys, ...options });
}
define('auth.login.succeeded auth.social_login.succeeded', 'session', [], { session: true });
define('auth.login.failed auth.social_login.failed', null, [], { actor: 'anonymous', outcome: 'denied', reason: 'AUTH_REJECTED' });
define('account.registered account.reactivated', 'user', [], { session: false });
define('session.created session.rotated session.revoked', 'session', [], { session: true });
define('session.refresh_rejected', null, [], { actor: 'anonymous', outcome: 'denied', reason: 'TOKEN_REJECTED' });
define('session.all_revoked', 'user', ['securityGeneration']);
define('session.cleanup_failed', 'user', [], { outcome: 'failure', reason: 'SESSION_REVOCATION_FAILED' });
define('account.password_changed account.email_change_requested account.email_change_cancelled account.deactivated', 'user', [], { session: true });
define('account.password_reset account.email_change_completed', 'user');
define('account.password_reset_requested', null, [], { actor: 'anonymous' });
define('community.post.created community.post.deleted', 'community_post', [], { session: true });
define('community.comment.created community.comment.deleted', 'community_comment', ['postId'], { session: true });
define('community.post.removed community.post.restored community.reports.dismissed', 'community_post', [], { role: 'admin', session: true });
define('community.comment.removed community.comment.restored', 'community_comment', ['postId'], { role: 'admin', session: true });
define('catalog.recipe.created catalog.recipe.draft_created catalog.recipe.updated catalog.recipe.published catalog.recipe.archived catalog.recipe.restored', 'recipe', [], { role: 'moderator', session: true });
// An uploaded image has no database row to point at, so the row carries no target;
// the provider asset id and size are the trace back to the uploader.
define('catalog.recipe.submitted_for_review', 'recipe', [], { role: 'moderator', session: true });
define('catalog.recipe.review_approved catalog.recipe.review_rejected', 'recipe', [], { role: 'admin', session: true });
define('catalog.recipe_image.uploaded', null, ['assetId', 'sizeBytes'], { role: 'moderator', session: true });
define('catalog.ingredient.created catalog.ingredient.updated catalog.ingredient.archived catalog.ingredient.restored', 'ingredient', [], { role: 'moderator', session: true });
define('catalog.substitution.created catalog.substitution.updated catalog.substitution.archived catalog.substitution.restored', 'substitution', [], { role: 'moderator', session: true });
define('staff.application.submitted', 'moderator_application', [], { session: true });
// An admin's later record of a submission that predates the submitted-event writer. The
// original submission time is carried in metadata; createdAt is when it was recorded.
define('staff.application.submission_backfilled', 'moderator_application', ['applicationId', 'submittedAt'], { role: 'admin', session: true });
define('admin.staff.moderator_approved', 'user', ['applicationId', 'fromRole', 'toRole'], { role: 'admin', session: true });
define('admin.staff.application_rejected', 'moderator_application', ['applicationId'], { role: 'admin', session: true });
define('admin.staff.moderator_demoted', 'user', ['fromRole', 'toRole'], { role: 'admin', session: true });
define('admin.user.status_changed', 'user', ['fromStatus', 'toStatus'], { role: 'admin', session: true });
define('admin.staff.application_approval_refused', 'moderator_application', [], { role: 'admin', session: true, outcome: 'failure',
  reasons: ['APPLICANT_EMAIL_UNVERIFIED', 'APPLICANT_NOT_ELIGIBLE', 'APPLICANT_PASSWORD_REQUIRED'] });
define('catalog.ingredient.archive_refused', 'ingredient', [], { role: 'moderator', session: true, outcome: 'failure', reasons: ['HAS_ACTIVE_DEPENDENCIES'] });
define('security.authorization.denied', null, ['operationCode', 'capability'], { outcome: 'denied', actor: 'either', session: true });
define('security.audit_log.read', null, [], { role: 'admin', session: true });
const EVENT_DEFINITIONS = Object.freeze(definitions);
const V2_INPUT_KEYS = Object.freeze(['eventType', 'actorKind', 'actorUserId', 'actorRole', 'actorSessionId', 'targetType', 'targetId', 'outcome', 'reasonCode', 'metadata']);
const V2_PERSISTED_KEYS = Object.freeze(['_id', 'schemaVersion', 'createdAt', ...V2_INPUT_KEYS]);
const LEGACY_READ_KEYS = Object.freeze(['_id', 'createdAt', 'eventType', 'actorUserId',
  'actorRole', 'targetType', 'targetId', 'outcome', 'metadata']);
// actorType was written by the first audit prototype on the four staff events.
const LEGACY_READ_OPTIONAL_KEYS = Object.freeze(['reasonCode', '__v', 'actorType']);
const LEGACY_EVENT_TYPES = Object.freeze([
  'admin.user.status_changed', 'admin.staff.moderator_approved',
  'admin.staff.application_rejected', 'admin.staff.moderator_demoted',
]);

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length
    && Object.keys(value).every((key) => keys.includes(key));
}
function objectId(value) {
  return value instanceof mongoose.Types.ObjectId ||
    (typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value));
}
function validMetadata(type, metadata, targetId) {
  const keys = EVENT_DEFINITIONS[type].metadataKeys;
  if (!exactKeys(metadata, keys)) return false;
  switch (type) {
    case 'admin.user.status_changed':
      return STATUSES.includes(metadata.fromStatus) && STATUSES.includes(metadata.toStatus)
        && metadata.fromStatus !== metadata.toStatus;
    case 'admin.staff.moderator_approved':
      return objectId(metadata.applicationId) && metadata.fromRole === 'user' && metadata.toRole === 'moderator';
    case 'admin.staff.application_rejected':
      return objectId(metadata.applicationId) && String(metadata.applicationId) === String(targetId);
    case 'staff.application.submission_backfilled':
      return objectId(metadata.applicationId) && String(metadata.applicationId) === String(targetId)
        && typeof metadata.submittedAt === 'string' && !Number.isNaN(Date.parse(metadata.submittedAt))
        && new Date(metadata.submittedAt).toISOString() === metadata.submittedAt;
    case 'admin.staff.moderator_demoted':
      return metadata.fromRole === 'moderator' && metadata.toRole === 'user';
    case 'session.all_revoked':
      return Number.isSafeInteger(metadata.securityGeneration) && metadata.securityGeneration >= 0;
    case 'community.comment.created':
    case 'community.comment.deleted':
    case 'community.comment.removed':
    case 'community.comment.restored':
      return objectId(metadata.postId);
    case 'catalog.recipe_image.uploaded':
      return typeof metadata.assetId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(metadata.assetId)
        && Number.isSafeInteger(metadata.sizeBytes) && metadata.sizeBytes > 0;
    case 'security.authorization.denied':
      return Object.hasOwn(OPERATION_CAPABILITY, metadata.operationCode)
        && OPERATION_CAPABILITY[metadata.operationCode] === metadata.capability;
    default:
      return true;
  }
}
function validateV2(input) {
  if (!exactKeys(input, V2_INPUT_KEYS)) throw new TypeError('Invalid audit event keys.');
  const spec = EVENT_DEFINITIONS[input.eventType];
  if (!spec || input.targetType !== spec.targetType ||
    (spec.targetType ? !objectId(input.targetId) : input.targetId !== null) ||
    !validMetadata(input.eventType, input.metadata, input.targetId)) {
    throw new TypeError('Invalid audit event contract.');
  }
  const anonymous = input.actorKind === 'anonymous';
  if (anonymous) {
    if (input.actorUserId !== null || input.actorRole !== null || input.actorSessionId !== null
      || (spec.actor !== 'anonymous' && spec.actor !== 'either')) throw new TypeError('Invalid anonymous actor.');
  } else if (input.actorKind === 'verified_user') {
    if (!objectId(input.actorUserId) || !ROLES.includes(input.actorRole)
      || (input.actorSessionId !== null && !objectId(input.actorSessionId))
      || spec.actor === 'anonymous' || (spec.session && !objectId(input.actorSessionId))
      || (spec.role && input.actorRole !== spec.role)) throw new TypeError('Invalid verified actor.');
  } else throw new TypeError('Invalid actor kind.');
  const outcome = spec.outcome || 'success';
  const reason = input.eventType === 'security.authorization.denied'
    ? (anonymous ? 'AUTH_UNVERIFIED' : 'CAPABILITY_DENIED') : (spec.reason || null);
  if (input.outcome !== outcome || (spec.reasons ? !spec.reasons.includes(input.reasonCode) : input.reasonCode !== reason)) throw new TypeError('Invalid outcome or reason.');
  if (input.eventType === 'security.authorization.denied' && !anonymous
    && hasCapability(input.actorRole, input.metadata.capability)) {
    throw new TypeError('Actor already has denied capability.');
  }
  if (['auth.login.succeeded', 'auth.social_login.succeeded', 'session.created'].includes(input.eventType)
    && String(input.targetId) !== String(input.actorSessionId)) throw new TypeError('Invalid session attribution.');
  return input;
}

// JSON encodes a typed tree. Object keys are sorted, strings are escaped, and
// explicit nulls differ from missing fields. The result is length-safe.
function canonical(value) {
  if (value === null) return ['null'];
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError('Invalid audit date.');
    return ['date', value.toISOString()];
  }
  if (value instanceof mongoose.Types.ObjectId) return ['oid', value.toHexString()];
  if (typeof value === 'string') return ['string', value];
  if (typeof value === 'number' && Number.isSafeInteger(value)) return ['integer', value];
  if (Array.isArray(value)) return ['array', value.map(canonical)];
  if (value && typeof value === 'object') {
    const source = typeof value.toObject === 'function' ? value.toObject({ transform: false }) : value;
    return ['object', Object.keys(source).sort().map((key) => [key, canonical(source[key])])];
  }
  throw new TypeError('Invalid audit canonical value.');
}
function persistedFields(row) {
  const plain = typeof row.toObject === 'function' ? row.toObject({ transform: false }) : row;
  if (!exactKeys(Object.fromEntries(V2_PERSISTED_KEYS.map((key) => [key, plain[key]])), V2_PERSISTED_KEYS)
    || V2_PERSISTED_KEYS.some((key) => plain[key] === undefined)) throw new TypeError('Incomplete audit row.');
  return Object.fromEntries(V2_PERSISTED_KEYS.map((key) => [key, plain[key]]));
}
function digest(row, key) {
  return crypto.createHmac('sha256', key).update(JSON.stringify(canonical(persistedFields(row)))).digest('hex');
}
function buildV2(input, config = loadEnv().audit) {
  validateV2(input);
  const metadata = { ...input.metadata };
  for (const key of ['applicationId', 'postId']) {
    if (metadata[key] != null) metadata[key] = new mongoose.Types.ObjectId(metadata[key]);
  }
  const row = { _id: new mongoose.Types.ObjectId(), schemaVersion: 2, createdAt: new Date(),
    ...input, actorUserId: input.actorUserId == null ? null : new mongoose.Types.ObjectId(input.actorUserId),
    actorSessionId: input.actorSessionId == null ? null : new mongoose.Types.ObjectId(input.actorSessionId),
    targetId: input.targetId == null ? null : new mongoose.Types.ObjectId(input.targetId), metadata };
  row.integrity = { version: 1, keyId: config.currentKeyId,
    digest: digest(row, config.keyring[config.currentKeyId]) };
  return row;
}
function verifyV2(row, config = loadEnv().audit) {
  try {
    if (row.schemaVersion !== 2 || !exactKeys(row.integrity, ['version', 'keyId', 'digest'])
      || row.integrity.version !== 1
      || typeof row.integrity.keyId !== 'string' || !config.keyring[row.integrity.keyId]
      || typeof row.integrity.digest !== 'string' || !/^[a-f0-9]{64}$/.test(row.integrity.digest)) throw new Error();
    const expected = Buffer.from(digest(row, config.keyring[row.integrity.keyId]), 'hex');
    if (!crypto.timingSafeEqual(expected, Buffer.from(row.integrity.digest, 'hex'))) throw new Error();
    validateV2(Object.fromEntries(V2_INPUT_KEYS.map((key) => [key, row[key]])));
    if (Object.keys(row).some((key) => ![...V2_PERSISTED_KEYS, 'integrity'].includes(key))) throw new Error();
    return true;
  } catch {
    signal('AUDIT_INTEGRITY_FAILED', 'AUDIT_LOGS_LIST');
    throw new Error('Audit integrity verification failed.');
  }
}
function verifyLegacyRow(row) {
  try {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || Object.hasOwn(row, 'schemaVersion') || Object.hasOwn(row, 'integrity')
      || LEGACY_READ_KEYS.some((key) => !Object.hasOwn(row, key))
      || Object.keys(row).some((key) => !LEGACY_READ_KEYS.includes(key)
        && !LEGACY_READ_OPTIONAL_KEYS.includes(key))
      || (Object.hasOwn(row, '__v') && (!Number.isSafeInteger(row.__v) || row.__v < 0))
      || (Object.hasOwn(row, 'actorType') && row.actorType !== 'authenticated_user')
      || !objectId(row._id) || !(row.createdAt instanceof Date)
      || Number.isNaN(row.createdAt.getTime())
      || !LEGACY_EVENT_TYPES.includes(row.eventType)
      || !objectId(row.actorUserId) || !ROLES.includes(row.actorRole)
      || row.targetType !== EVENT_DEFINITIONS[row.eventType].targetType
      || !objectId(row.targetId)
      || !validMetadata(row.eventType, row.metadata, row.targetId)
      || !['success', 'partial_failure'].includes(row.outcome)
      || (row.outcome === 'partial_failure'
        ? row.eventType !== 'admin.user.status_changed'
          || row.metadata.fromStatus !== 'active' || row.metadata.toStatus !== 'suspended'
          || row.reasonCode !== 'SESSION_REVOCATION_FAILED'
        : row.reasonCode !== undefined && row.reasonCode !== null)) throw new Error();
    return true;
  } catch {
    signal('AUDIT_INTEGRITY_FAILED', 'AUDIT_LOGS_LIST');
    throw new Error('Audit integrity verification failed.');
  }
}
function verifyRetrievedRow(row, config) {
  return row?.schemaVersion === 2 ? verifyV2(row, config) : verifyLegacyRow(row);
}
function writeSignal(code, operation, count, bucket) {
  console.error(JSON.stringify({ code, operation, count,
    timeBucket: new Date(bucket * 300000).toISOString() }));
}
function createAuditDropReporter({ now = Date.now, schedule = setTimeout, write = writeSignal } = {}) {
  const pending = new Map();
  return (operation) => {
    const time = now();
    const bucket = Math.floor(time / 300000);
    const key = `${bucket}:${operation}`;
    const existing = pending.get(key);
    if (existing) { existing.count += 1; return; }
    const state = { count: 1 };
    pending.set(key, state);
    write('AUDIT_RATE_DROPPED', operation, 1, bucket);
    const timer = schedule(() => {
      pending.delete(key);
      if (state.count > 1) write('AUDIT_RATE_DROPPED', operation, state.count, bucket);
    }, (bucket + 1) * 300000 - time);
    timer?.unref?.();
  };
}
const reportAuditDrop = createAuditDropReporter();
function signal(code, operation, count = 1) {
  const allowed = ['AUDIT_WRITE_FAILED', 'AUDIT_TXN_UNKNOWN', 'AUDIT_INTEGRITY_FAILED', 'AUDIT_RATE_DROPPED', 'AUDIT_READ_DENIED'];
  const safeOperation = Object.hasOwn(OPERATION_CAPABILITY, operation)
    || Object.hasOwn(EVENT_DEFINITIONS, operation) ? operation : 'AUDIT_LOGS_LIST';
  if (!allowed.includes(code)) throw new TypeError('Invalid audit signal.');
  if (code === 'AUDIT_RATE_DROPPED') {
    reportAuditDrop(safeOperation);
    return;
  }
  writeSignal(code, safeOperation, count, Math.floor(Date.now() / 300000));
}

// Kept for existing v1 producers until their named migration slices. Their
// completed domain writes remain best effort; S0 does not change their result.
async function record(input) {
  try { return await auditLogRepository.create(buildLegacyEvent(input)); }
  catch {
    // The legacy writers keep their existing fixed diagnostic until S1 moves
    // their winning mutations and audit inserts into one transaction.
    console.error('[audit] audit event was not recorded');
    return null;
  }
}
function buildLegacyEvent(input) {
  const legacy = {
    'admin.user.status_changed': ['user', ['fromStatus', 'toStatus']],
    'admin.staff.moderator_approved': ['user', ['applicationId', 'fromRole', 'toRole']],
    'admin.staff.application_rejected': ['moderator_application', ['applicationId']],
    'admin.staff.moderator_demoted': ['user', ['fromRole', 'toRole']],
  };
  const shape = legacy[input?.eventType];
  const keys = ['eventType', 'actorUserId', 'actorRole', 'targetType', 'targetId', 'outcome', 'metadata'];
  if (!shape || !input || Object.keys(input).some((key) => ![...keys, 'reasonCode'].includes(key))
    || keys.some((key) => !Object.hasOwn(input, key)) || !objectId(input.actorUserId)
    || !ROLES.includes(input.actorRole) || input.targetType !== shape[0] || !objectId(input.targetId)
    || !exactKeys(input.metadata, shape[1]) || !validMetadata(input.eventType, input.metadata, input.targetId)
    || !['success', 'partial_failure'].includes(input.outcome)
    || (input.outcome === 'partial_failure') !== (input.reasonCode === 'SESSION_REVOCATION_FAILED')) throw new TypeError('Invalid legacy audit event.');
  if (input.outcome === 'partial_failure' && (input.eventType !== 'admin.user.status_changed'
    || input.metadata.fromStatus !== 'active' || input.metadata.toStatus !== 'suspended')) throw new TypeError('Invalid legacy outcome.');
  return { ...input };
}
async function insertV2(input, { session, required = false, operation = input?.eventType } = {}) {
  try { return await auditLogRepository.create(buildV2(input), session); }
  catch (error) {
    signal('AUDIT_WRITE_FAILED', operation);
    if (required) throw error;
    return null;
  }
}

function signCursor(payload, key) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${signature}`;
}
function readCursor(cursor, key) {
  if (typeof cursor !== 'string' || Buffer.byteLength(cursor) > 2048
    || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(cursor)) throw new TypeError('Invalid audit cursor.');
  const [body, signature] = cursor.split('.');
  const expected = crypto.createHmac('sha256', key).update(body).digest('base64url');
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new TypeError('Invalid audit cursor.');
  let payload;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); }
  catch { throw new TypeError('Invalid audit cursor.'); }
  if (!payload || payload.v !== 1 || !Number.isSafeInteger(payload.issued)
    || !Number.isSafeInteger(payload.expires) || payload.expires - payload.issued !== 900000
    || Date.now() < payload.issued || Date.now() >= payload.expires) throw new TypeError('Invalid audit cursor.');
  return payload;
}
function pairBefore(key) {
  return { $or: [{ createdAt: { $lt: new Date(key.createdAt) } },
    { createdAt: new Date(key.createdAt), _id: { $lt: new mongoose.Types.ObjectId(key.id) } }] };
}
function pairAtOrBefore(key) {
  return { $or: [{ createdAt: { $lt: new Date(key.createdAt) } },
    { createdAt: new Date(key.createdAt), _id: { $lte: new mongoose.Types.ObjectId(key.id) } }] };
}
function rowKey(row) { return { createdAt: new Date(row.createdAt).toISOString(), id: String(row._id) }; }
function canonicalQuery(query) {
  const pairs = Object.keys(query).filter((key) => key !== 'cursor' && key !== 'limit'
    && query[key] !== undefined).map((key) => [key,
      query[key] instanceof Date ? query[key].toISOString() : query[key]]);
  pairs.push(['limit', query.limit || 20]);
  return JSON.stringify(pairs.sort(([left], [right]) => left.localeCompare(right)));
}
async function list(query, auth) {
  const config = loadEnv().audit;
  const binding = canonicalQuery(query);
  const cursor = query.cursor ? readCursor(query.cursor, config.cursorKey) : null;
  if (cursor && (cursor.binding !== binding || cursor.userId !== auth.userId
    || cursor.sessionId !== auth.sessionId || cursor.generation !== auth.generation
    || !cursor.anchor || !cursor.last || !objectId(cursor.anchor.id) || !objectId(cursor.last.id)
    || Number.isNaN(Date.parse(cursor.anchor.createdAt)) || Number.isNaN(Date.parse(cursor.last.createdAt)))) throw new TypeError('Invalid audit cursor.');
  const to = cursor ? new Date(cursor.to) : (query.to || new Date());
  const from = cursor ? new Date(cursor.from) : (query.from || new Date(to.getTime() - 30 * 86400000));
  if (Number.isNaN(to.getTime()) || Number.isNaN(from.getTime()) || from >= to
    || to.getTime() - from.getTime() > 90 * 86400000) throw new TypeError('Invalid audit range.');
  const base = { createdAt: { $gte: from, $lt: to } };
  for (const key of ['eventType', 'actorUserId', 'targetType', 'targetId', 'outcome']) {
    if (query[key] !== undefined) base[key] = query[key];
  }
  const filter = cursor ? { $and: [base, pairAtOrBefore(cursor.anchor), pairBefore(cursor.last)] } : base;
  const limit = query.limit || 20;
  const rows = await auditLogRepository.findMany({ filter, limit: limit + 1 });
  // Rows from the first audit prototype with event types that no longer exist are
  // unsigned and unreadable by design: leave them out instead of failing the page.
  // Signed rows and recognised legacy events still fail closed.
  const readable = (row) => Object.hasOwn(row, 'schemaVersion') || Object.hasOwn(row, 'integrity')
    || LEGACY_EVENT_TYPES.includes(row.eventType);
  for (const row of rows) if (readable(row)) verifyRetrievedRow(row, config);
  const page = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  const anchor = cursor?.anchor || (rows.length ? rowKey(rows[0]) : null);
  const issued = Date.now();
  const nextCursor = hasMore ? signCursor({ v: 1, binding, userId: auth.userId,
    sessionId: auth.sessionId, generation: auth.generation, from: from.toISOString(),
    to: to.toISOString(), anchor, last: rowKey(page.at(-1)), issued,
    expires: issued + 900000 }, config.cursorKey) : null;
  return { items: page.filter(readable), pagination: { limit, hasMore, nextCursor } };
}

module.exports = { record, insertV2, buildV2, verifyV2, list, signal, EVENT_DEFINITIONS,
  OPERATION_CAPABILITY, signCursor, readCursor, createAuditDropReporter };
