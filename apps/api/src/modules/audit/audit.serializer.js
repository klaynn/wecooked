const { EVENT_DEFINITIONS } = require('./audit.service');
const { ROLES, STATUSES } = require('../users/user.model');
const { REASON_CODES } = require('./audit-log.model');
const LEGACY_TYPES = new Set([
  'admin.user.status_changed', 'admin.staff.moderator_approved',
  'admin.staff.application_rejected', 'admin.staff.moderator_demoted',
]);
const ID_KEYS = new Set(['applicationId', 'postId']);
function safeId(value) {
  if (value == null) return null;
  const string = String(value);
  return /^[a-fA-F0-9]{24}$/.test(string) ? string.toLowerCase() : null;
}
function metadataFor(row) {
  const definition = EVENT_DEFINITIONS[row.eventType];
  if (!definition) throw new TypeError('Invalid audit event.');
  const metadata = {};
  for (const key of definition.metadataKeys) {
    const value = row.metadata?.[key];
    if (ID_KEYS.has(key)) metadata[key] = safeId(value);
    else if (key === 'securityGeneration') metadata[key] = Number.isSafeInteger(value) && value >= 0 ? value : null;
    else if (key === 'fromStatus' || key === 'toStatus') metadata[key] = STATUSES.includes(value) ? value : null;
    else if (key === 'fromRole' || key === 'toRole') metadata[key] = ROLES.includes(value) ? value : null;
    else metadata[key] = typeof value === 'string' ? value : null;
  }
  return metadata;
}
function toAuditLog(row) {
  const v2 = row.schemaVersion === 2;
  if (!v2 && (row.schemaVersion !== undefined && row.schemaVersion !== null || !LEGACY_TYPES.has(row.eventType))) {
    throw new TypeError('Invalid legacy audit row.');
  }
  return {
    id: String(row._id),
    schemaVersion: v2 ? 2 : 1,
    integrityStatus: v2 ? 'verified' : 'legacy_unverified',
    createdAt: row.createdAt,
    eventType: row.eventType,
    actorKind: v2 ? row.actorKind : 'verified_user',
    actorUserId: safeId(row.actorUserId),
    actorRole: ROLES.includes(row.actorRole) ? row.actorRole : null,
    actorSessionId: v2 ? safeId(row.actorSessionId) : null,
    targetType: row.targetType ?? null,
    targetId: safeId(row.targetId),
    outcome: row.outcome,
    reasonCode: REASON_CODES.includes(row.reasonCode) ? row.reasonCode : null,
    metadata: metadataFor(row),
  };
}
module.exports = { toAuditLog };
