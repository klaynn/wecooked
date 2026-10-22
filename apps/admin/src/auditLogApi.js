import { api } from './apiClient.js';

export const AUDIT_EVENT_TYPES = Object.freeze([
  'admin.user.status_changed',
  'admin.staff.moderator_approved',
  'admin.staff.application_rejected',
  'admin.staff.moderator_demoted',
  'admin.staff.application_approval_refused',
  'catalog.ingredient.archive_refused',
  'staff.application.submitted',
  'staff.application.submission_backfilled',
  'auth.login.succeeded',
  'auth.login.failed',
  'auth.social_login.succeeded',
  'auth.social_login.failed',
  'account.registered',
  'account.reactivated',
  'account.password_changed',
  'account.password_reset_requested',
  'account.password_reset',
  'account.email_change_requested',
  'account.email_change_cancelled',
  'account.email_change_completed',
  'account.deactivated',
  'session.created',
  'session.rotated',
  'session.revoked',
  'session.refresh_rejected',
  'session.all_revoked',
  'session.cleanup_failed',
  'community.post.created',
  'community.post.deleted',
  'community.comment.created',
  'community.comment.deleted',
  'community.post.removed',
  'community.post.restored',
  'community.comment.removed',
  'community.comment.restored',
  'community.reports.dismissed',
  'catalog.recipe.created',
  'catalog.recipe.draft_created',
  'catalog.recipe.updated',
  'catalog.recipe.published',
  'catalog.recipe.archived',
  'catalog.recipe.restored',
  'catalog.recipe_image.uploaded',
  'catalog.recipe.submitted_for_review',
  'catalog.recipe.review_approved',
  'catalog.recipe.review_rejected',
  'catalog.ingredient.created',
  'catalog.ingredient.updated',
  'catalog.ingredient.archived',
  'catalog.ingredient.restored',
  'catalog.substitution.created',
  'catalog.substitution.updated',
  'catalog.substitution.archived',
  'catalog.substitution.restored',
  'security.authorization.denied',
  'security.audit_log.read',
]);

export const AUDIT_TARGET_TYPES = Object.freeze([
  'user', 'session', 'community_post', 'community_comment', 'recipe',
  'ingredient', 'substitution', 'moderator_application',
]);
export const AUDIT_OUTCOMES = Object.freeze(['success', 'denied', 'failure', 'partial_failure']);
export const AUDIT_ACTOR_ROLES = Object.freeze(['user', 'moderator', 'admin']);

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const RECORD_KEYS = Object.freeze([
  'actorRole',
  'actorUserId',
  'createdAt',
  'eventType',
  'id',
  'metadata',
  'outcome',
  'reasonCode',
  'targetId',
  'targetType',
]);
const V2_RECORD_KEYS = Object.freeze([
  'actorKind', 'actorRole', 'actorSessionId', 'actorUserId', 'createdAt', 'eventType',
  'id', 'integrityStatus', 'metadata', 'outcome', 'reasonCode', 'schemaVersion',
  'targetId', 'targetType',
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value, expectedKeys) {
  if (!isPlainObject(value)) return false;
  const actualKeys = Object.keys(value).sort();
  return actualKeys.length === expectedKeys.length
    && actualKeys.every((key, index) => key === expectedKeys[index]);
}

function isObjectId(value) {
  return typeof value === 'string' && OBJECT_ID_PATTERN.test(value);
}

function isSerializedTimestamp(value) {
  if (typeof value !== 'string' || !ISO_TIMESTAMP_PATTERN.test(value)) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

function isStringOrNull(value) {
  return typeof value === 'string' || value === null;
}

function validMetadata(eventType, metadata) {
  switch (eventType) {
    case 'admin.user.status_changed':
      return hasExactKeys(metadata, ['fromStatus', 'toStatus'])
        && isStringOrNull(metadata.fromStatus)
        && isStringOrNull(metadata.toStatus);
    case 'admin.staff.moderator_approved':
      return hasExactKeys(metadata, ['applicationId', 'fromRole', 'toRole'])
        && isStringOrNull(metadata.applicationId)
        && isStringOrNull(metadata.fromRole)
        && isStringOrNull(metadata.toRole);
    case 'admin.staff.application_rejected':
      return hasExactKeys(metadata, ['applicationId'])
        && isStringOrNull(metadata.applicationId);
    case 'admin.staff.moderator_demoted':
      return hasExactKeys(metadata, ['fromRole', 'toRole'])
        && isStringOrNull(metadata.fromRole)
        && isStringOrNull(metadata.toRole);
    default:
      return false;
  }
}

// Display names are looked up by the API when it can; they are optional and
// never part of the signed record.
function withoutDisplayNames(record) {
  if (!isPlainObject(record)) return record;
  const { actorName, targetName, ...rest } = record;
  return rest;
}

function validDisplayName(value) {
  return value === undefined || value === null || (typeof value === 'string' && value.length <= 200);
}

function validAuditRecord(full) {
  if (isPlainObject(full) && !(validDisplayName(full.actorName) && validDisplayName(full.targetName))) return false;
  const record = withoutDisplayNames(full);
  const legacy = hasExactKeys(record, RECORD_KEYS);
  if (!legacy && !hasExactKeys(record, V2_RECORD_KEYS)) return false;
  if (!isObjectId(record.id) || !isSerializedTimestamp(record.createdAt)) return false;
  if (typeof record.eventType !== 'string' || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(record.eventType)) return false;
  if (legacy) {
    if (!isObjectId(record.actorUserId) || !AUDIT_ACTOR_ROLES.includes(record.actorRole)) return false;
    if (!AUDIT_TARGET_TYPES.includes(record.targetType) || !isObjectId(record.targetId)) return false;
    if (!AUDIT_OUTCOMES.includes(record.outcome)) return false;
    if (record.reasonCode !== null && record.reasonCode !== 'SESSION_REVOCATION_FAILED') return false;
    if ((record.outcome === 'partial_failure') !== (record.reasonCode === 'SESSION_REVOCATION_FAILED')) return false;
    return validMetadata(record.eventType, record.metadata);
  }
  if (![1, 2].includes(record.schemaVersion)
    || (record.schemaVersion === 1) !== (record.integrityStatus === 'legacy_unverified')
    || (record.schemaVersion === 2 && record.integrityStatus !== 'verified')) return false;
  if (!['verified_user', 'anonymous'].includes(record.actorKind)) return false;
  if (record.actorKind === 'verified_user') {
    if (!isObjectId(record.actorUserId) || !AUDIT_ACTOR_ROLES.includes(record.actorRole)) return false;
  } else if (record.actorUserId !== null || record.actorRole !== null) return false;
  if (record.actorSessionId !== null && !isObjectId(record.actorSessionId)) return false;
  if (record.targetType !== null && (typeof record.targetType !== 'string'
    || !/^[a-z][a-z0-9_]*$/.test(record.targetType))) return false;
  if (record.targetId !== null && !isObjectId(record.targetId)) return false;
  if (!['success', 'failure', 'denied', 'partial_failure'].includes(record.outcome)) return false;
  if (record.reasonCode !== null && typeof record.reasonCode !== 'string') return false;
  return isPlainObject(record.metadata);
}

function validPagination(pagination, auditLogs) {
  if (!hasExactKeys(pagination, ['hasMore', 'limit', 'nextCursor'])) return false;
  if (!Number.isSafeInteger(pagination.limit) || pagination.limit < 1 || pagination.limit > 100) {
    return false;
  }
  if (typeof pagination.hasMore !== 'boolean') return false;
  if (pagination.nextCursor !== null
    && (typeof pagination.nextCursor !== 'string' || pagination.nextCursor.length > 2048
      || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(pagination.nextCursor))) return false;
  return pagination.hasMore === (pagination.nextCursor !== null)
    && auditLogs.length <= pagination.limit;
}

export function validateAuditLogResponse(data) {
  if (!hasExactKeys(data, ['auditLogs', 'pagination'])) {
    throw new Error('Invalid audit log response.');
  }
  if (!Array.isArray(data.auditLogs)) {
    throw new Error('Invalid audit log response.');
  }
  if (!data.auditLogs.every(validAuditRecord) || !validPagination(data.pagination, data.auditLogs)) {
    throw new Error('Invalid audit log response.');
  }
  return data;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

export function buildAuditLogQuery(params = {}) {
  const {
    eventType,
    actorUserId,
    targetType,
    targetId,
    outcome,
    from,
    to,
    limit,
    cursor,
  } = params;

  return {
    eventType: eventType || undefined,
    actorUserId: actorUserId || undefined,
    targetType: targetType || undefined,
    targetId: targetId || undefined,
    outcome: outcome || undefined,
    from: from || undefined,
    to: to || undefined,
    limit: positiveInteger(limit),
    cursor: typeof cursor === 'string' && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(cursor) ? cursor : undefined,
  };
}

/**
 * GET /api/v1/admin/audit-logs
 *
 * The shared API client owns authentication, refresh, base-URL configuration,
 * and error normalization. This feature never fetches audit data directly.
 */
export function listAuditLogs(params = {}, request = api.get) {
  return request('/admin/audit-logs', { query: buildAuditLogQuery(params) })
    .then(validateAuditLogResponse);
}
