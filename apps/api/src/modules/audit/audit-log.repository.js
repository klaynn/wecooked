const AuditLog = require('./audit-log.model');

function create(event, session) {
  if (!AuditLog.LEGACY_EVENT_TYPES.includes(event?.eventType)
    && (event?.schemaVersion !== 2 || !event?.integrity)) {
    throw new TypeError('New audit events require a signed v2 row.');
  }
  if (session) return new AuditLog(event).save({ session });
  return AuditLog.create(event);
}

function findMany({ filter, limit }) {
  return AuditLog.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
}

module.exports = { create, findMany };
