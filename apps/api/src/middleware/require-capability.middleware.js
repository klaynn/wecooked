const { AppError } = require('../shared/errors/app-error');
const { CAPABILITIES, hasCapability } = require('../shared/security/capabilities');
const envConfig = require('../config/env');
const userService = require('../modules/users/user.service');
const auditService = require('../modules/audit/audit.service');
const { allowAnonymousAudit } = require('./rate-limiter');

function operationFor(req, capability) {
  const path = String(req.originalUrl || '').split('?', 1)[0];
  if (capability === 'monitoring.read' && req.method === 'GET' && path === '/api/v1/admin/audit-logs') return 'AUDIT_LOGS_LIST';
  if (capability === 'users.manage' && req.method === 'PATCH' && /^\/api\/v1\/users\/[^/]+$/.test(path)) return 'ADMIN_USER_STATUS';
  if (capability === 'staff.manage' && req.method === 'POST') {
    if (/^\/api\/v1\/staff\/moderator-applications\/[^/]+\/approve$/.test(path)) return 'STAFF_APPLICATION_APPROVE';
    if (/^\/api\/v1\/staff\/moderator-applications\/[^/]+\/reject$/.test(path)) return 'STAFF_APPLICATION_REJECT';
    if (/^\/api\/v1\/staff\/moderators\/[^/]+\/demote$/.test(path)) return 'STAFF_MODERATOR_DEMOTE';
  }
  if (capability === 'catalog.review' && req.method === 'POST'
    && /^\/api\/v1\/recipes\/review-queue\/[^/]+\/(approve|reject)$/.test(path)) return 'CATALOG_RECIPE_REVIEW';
  if (capability === 'catalog.write' && ['POST', 'PATCH', 'DELETE'].includes(req.method)) {
    if (path.startsWith('/api/v1/recipes/') || path === '/api/v1/recipes') {
      if (!/\/(duplicate-check|import-url|publish-readiness)$/.test(path)) return 'CATALOG_RECIPE_WRITE';
    }
    if ((req.method === 'POST' && path === '/api/v1/ingredients')
      || (['PATCH', 'DELETE'].includes(req.method)
        && /^\/api\/v1\/ingredients\/[^/]+$/.test(path))) return 'CATALOG_INGREDIENT_WRITE';
    if (path.startsWith('/api/v1/substitutions')) return 'CATALOG_SUBSTITUTION_WRITE';
  }
  return null;
}

async function recordDenied(req, capability, operationCode) {
  if (!operationCode) return;
  const verified = Boolean(req.auth?.userId && req.auth?.sessionId);
  if (!verified && !allowAnonymousAudit(req)) {
    auditService.signal('AUDIT_RATE_DROPPED', operationCode);
    return;
  }
  if (operationCode === 'AUDIT_LOGS_LIST') auditService.signal('AUDIT_READ_DENIED', operationCode);
  // Bound denial logging so an unavailable audit store cannot hold 401/403.
  await Promise.race([
    auditService.insertV2({ eventType: 'security.authorization.denied',
      actorKind: verified ? 'verified_user' : 'anonymous',
      actorUserId: verified ? req.auth.userId : null,
      actorRole: verified ? req.auth.role : null,
      actorSessionId: verified ? req.auth.sessionId : null,
      targetType: null, targetId: null, outcome: 'denied',
      reasonCode: verified ? 'CAPABILITY_DENIED' : 'AUTH_UNVERIFIED',
      metadata: { operationCode, capability } }, { operation: operationCode }),
    new Promise((resolve) => setTimeout(resolve, 200)),
  ]);
}

const MFA_GATED_ROLES = new Set(['moderator', 'admin']);

// Staff capabilities need an active authenticator factor once STAFF_MFA_REQUIRED is on.
// Everything else (including enrollment itself, /staff/me and /users/me) stays reachable
// so a staff account can always get itself into compliance.
async function staffMfaSatisfied(req, capability) {
  if (capability === CAPABILITIES.CONSUMER || !MFA_GATED_ROLES.has(req.auth.role)) return true;
  if (!envConfig.loadEnv().staffMfa.required) return true;
  return userService.isMfaEnabled(req.auth.userId);
}

function staffMfaRequiredError() {
  return new AppError('Two-factor authentication is required for staff accounts. Set it up to continue.', {
    statusCode: 403,
    code: 'MFA_ENROLLMENT_REQUIRED',
  });
}

/**
 * Builds middleware for the target capability model. Must run after
 * authenticate, which supplies req.auth.role from current MongoDB User state.
 */
function requireCapability(capability) {
  return async (req, res, next) => {
    if (!req.auth) {
      void recordDenied(req, capability, operationFor(req, capability)).catch(() => {});
      return next(
        new AppError('Authentication required.', { statusCode: 401, code: 'AUTH_TOKEN_MISSING' })
      );
    }

    if (!hasCapability(req.auth.role, capability)) {
      void recordDenied(req, capability, operationFor(req, capability)).catch(() => {});
      return next(
        new AppError('You do not have permission to perform this action.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        })
      );
    }

    try {
      if (!(await staffMfaSatisfied(req, capability))) return next(staffMfaRequiredError());
    } catch (error) {
      // Fail closed: if MFA state cannot be read, the staff capability is not granted.
      return next(error);
    }

    return next();
  };
}

module.exports = { requireCapability, recordDenied, operationFor };
