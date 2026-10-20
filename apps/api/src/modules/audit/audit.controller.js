const auditService = require('./audit.service');
const sessionRepository = require('../sessions/session.repository');
const userRepository = require('../users/user.repository');
const { hasCapability, CAPABILITIES } = require('../../shared/security/capabilities');
const { AppError } = require('../../shared/errors/app-error');
const { toAuditLog } = require('./audit.serializer');
const auditLabels = require('./audit.labels');
const { sendSuccess } = require('../../shared/http/response');
const { asyncHandler } = require('../../shared/http/async-handler');
const { recordDenied } = require('../../middleware/require-capability.middleware');

function denied(statusCode) {
  return new AppError('Audit logs are unavailable.', {
    statusCode, code: statusCode === 401 ? 'AUTH_SESSION_INVALID' : 'FORBIDDEN',
  });
}
function unavailable() {
  return new AppError('Audit logs are unavailable.', { statusCode: 503, code: 'AUDIT_UNAVAILABLE' });
}
function generation(value) { return Number.isInteger(value) && value >= 0 ? value : 0; }
async function freshReader(auth) {
  const session = await sessionRepository.findActiveById(auth.sessionId);
  if (!session || String(session.userId) !== auth.userId) throw denied(401);
  const user = await userRepository.findById(session.userId);
  if (!user || user.status !== 'active' || user.deactivatedAt
    || generation(session.securityGeneration) !== generation(user.sessionGeneration)) throw denied(401);
  auth.role = user.role;
  if (!hasCapability(user.role, CAPABILITIES.MONITORING_READ)) throw denied(403);
  return { userId: String(user._id), sessionId: String(session._id), generation: generation(user.sessionGeneration), role: user.role };
}
const listAuditLogs = asyncHandler(async (req, res) => {
  let auth;
  try { auth = await freshReader(req.auth); }
  catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 403)) {
      if (error.statusCode === 401) req.auth = null;
      await recordDenied(req, CAPABILITIES.MONITORING_READ, 'AUDIT_LOGS_LIST');
    }
    throw error;
  }
  let result;
  try {
    result = await auditService.list(req.validated.query, auth);
    // Serialize before the read event. A malformed legacy row must not be sent.
    result.items = await auditLabels.attachNames(result.items.map(toAuditLog));
  } catch (error) {
    if (error instanceof TypeError && /audit cursor|audit range/i.test(error.message)) {
      throw new AppError('Invalid audit cursor or range.', { statusCode: 400, code: 'VALIDATION_ERROR' });
    }
    throw unavailable();
  }
  try { auth = await freshReader(req.auth); }
  catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 403)) {
      if (error.statusCode === 401) req.auth = null;
      await recordDenied(req, CAPABILITIES.MONITORING_READ, 'AUDIT_LOGS_LIST');
    }
    throw error;
  }
  const recorded = await auditService.insertV2({ eventType: 'security.audit_log.read',
    actorKind: 'verified_user', actorUserId: auth.userId, actorRole: auth.role,
    actorSessionId: auth.sessionId, targetType: null, targetId: null,
    outcome: 'success', reasonCode: null, metadata: {} },
  { required: false, operation: 'AUDIT_LOGS_LIST' });
  if (!recorded) throw unavailable();
  sendSuccess(res, { auditLogs: result.items, pagination: result.pagination });
});
module.exports = { listAuditLogs, freshReader };
