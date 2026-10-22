const authService = require('./auth.service');
const socialAuthChallengeService = require('./social-auth-challenge.service');
const { toPublicUser } = require('../users/user.serializer');
const { sendSuccess } = require('../../shared/http/response');
const { asyncHandler } = require('../../shared/http/async-handler');
const auditService = require('../audit/audit.service');
const { allowAnonymousAudit } = require('../../middleware/rate-limiter');
const { getClientIp } = require('../../middleware/client-ip');

const { CHALLENGE_INTENT } = socialAuthChallengeService;

function mfaClientContext(req) {
  const family = req.get('X-WeCooked-Client') ?? 'mobile';
  // This header binds the protocol family only; it grants no role/capability.
  // Neither value bypasses factor proof or authorizes an Admin session.
  if (!['mobile', 'admin'].includes(family)) {
    const { AppError } = require('../../shared/errors/app-error');
    throw new AppError('MFA request is invalid.', { code: 'MFA_INVALID_REQUEST', statusCode: 400 });
  }
  return { ip: getClientIp(req), clientFamily: family };
}

function sendLoginResult(res, result) {
  if (result.mfaRequired === true) {
    return sendSuccess(res, { mfaRequired: true, challengeId: result.challengeId, expiresAt: result.expiresAt }, 202);
  }
  return sendSuccess(res, { user: result.user?._id ? toPublicUser(result.user) : result.user,
    accessToken: result.accessToken, refreshToken: result.refreshToken,
    ...(result.mfaAuthenticated === true ? { mfaAuthenticated: true, primaryAuthenticatedAt: result.primaryAuthenticatedAt } : {}) });
}

async function withMfaRetryHeader(res, operation) {
  try { return await operation(); }
  catch (error) {
    if (error?.code === 'MFA_RATE_LIMITED') res.set('Retry-After', '900');
    throw error;
  }
}

function auditActor(req) {
  return { userId: req.auth.userId, role: req.auth.role, sessionId: req.auth.sessionId };
}

async function recordAnonymousAuthFailure(req, eventType, reasonCode) {
  if (!allowAnonymousAudit(req)) {
    auditService.signal('AUDIT_RATE_DROPPED', eventType);
    return;
  }
  let timer;
  await Promise.race([
    auditService.insertV2({
      eventType,
      actorKind: 'anonymous',
      actorUserId: null,
      actorRole: null,
      actorSessionId: null,
      targetType: null,
      targetId: null,
      outcome: 'denied',
      reasonCode,
      metadata: {},
    }, { operation: eventType }),
    new Promise((resolve) => { timer = setTimeout(resolve, 200); }),
  ]).finally(() => clearTimeout(timer));
}

const register = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  const { verificationRequired } = await authService.register({ name, email, password });
  // Same body whether the address was new or already registered.
  sendSuccess(res, { verificationRequired }, 201);
});

const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  let result;
  try {
    result = await withMfaRetryHeader(res, () => authService.login({ email, password }, mfaClientContext(req)));
  } catch (error) {
    if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500) {
      await recordAnonymousAuthFailure(req, 'auth.login.failed', 'AUTH_REJECTED');
    }
    throw error;
  }
  sendLoginResult(res, result);
});

// Login-intent challenge: usable by Google login / first-time Google account
// creation, so it needs no WeCooked account and is bound to no user.
const socialChallenge = asyncHandler(async (req, res) => {
  const challenge = await socialAuthChallengeService.issueChallenge({
    provider: req.body.provider,
    intent: CHALLENGE_INTENT.LOGIN,
  });
  sendSuccess(res, challenge, 201);
});

// Link-intent challenge: account-management state. The binding is the
// authenticated principal's DB-verified id from `authenticate` — the request
// body carries no user field at all (socialChallengeSchema is .strict()), so a
// caller can neither choose nor spoof whose challenge this is.
const socialLinkChallenge = asyncHandler(async (req, res) => {
  const challenge = await socialAuthChallengeService.issueChallenge({
    provider: req.body.provider,
    intent: CHALLENGE_INTENT.LINK,
    userId: req.auth.userId,
  });
  sendSuccess(res, challenge, 201);
});

const googleLogin = asyncHandler(async (req, res) => {
  let result;
  try {
    result = await withMfaRetryHeader(res, () => authService.googleLogin(req.body, mfaClientContext(req)));
  } catch (error) {
    if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500) {
      await recordAnonymousAuthFailure(req, 'auth.social_login.failed', 'AUTH_REJECTED');
    }
    throw error;
  }
  sendLoginResult(res, result);
});

const verifyMfaChallenge = asyncHandler(async (req, res) => {
  let result;
  try {
    result = await withMfaRetryHeader(res, () => authService.verifyMfaLoginChallenge(mfaClientContext(req), req.body.challengeId,
      { type: req.body.factor, code: req.body.code }));
  } catch (error) {
    // Definitive proof/challenge rejections only; rate limits and outages are
    // not failed logins and stay out of the stream.
    if (['MFA_CHALLENGE_INVALID', 'MFA_CHALLENGE_EXPIRED', 'MFA_INVALID_PROOF'].includes(error?.code)) {
      await recordAnonymousAuthFailure(req, 'auth.login.failed', 'AUTH_REJECTED');
    }
    throw error;
  }
  sendLoginResult(res, result);
});

const googleLink = asyncHandler(async (req, res) => {
  const user = await authService.googleLink({
    userId: req.auth.userId,
    idToken: req.body.idToken,
    challengeId: req.body.challengeId,
  });
  sendSuccess(res, { user: toPublicUser(user) });
});

const refresh = asyncHandler(async (req, res) => {
  const { refreshToken } = req.body;
  let tokens;
  try {
    tokens = await authService.refresh(refreshToken);
  } catch (error) {
    if (error?.code === 'AUTH_REFRESH_TOKEN_INVALID') {
      await recordAnonymousAuthFailure(req, 'session.refresh_rejected', 'TOKEN_REJECTED');
    }
    throw error;
  }
  sendSuccess(res, tokens);
});

const logout = asyncHandler(async (req, res) => {
  await authService.logout(req.auth.sessionId, auditActor(req));
  sendSuccess(res, { loggedOut: true });
});

const logoutAll = asyncHandler(async (req, res) => {
  const { revokedCount } = await authService.logoutAll(req.auth.userId, auditActor(req));
  sendSuccess(res, { revokedCount });
});

// Identity is the authenticated, DB-verified req.auth.userId only — never an
// email or a body field. On success every session (this one included) is
// revoked, so no user object and no fresh token are returned: the caller must
// sign in again.
const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const result = await authService.changePassword({
    userId: req.auth.userId,
    currentPassword,
    newPassword,
    auditActor: auditActor(req),
  });
  sendSuccess(res, result);
});

const forgotPassword = asyncHandler(async (req, res) => {
  const result = await authService.forgotPassword(req.body.email);
  sendSuccess(res, result);
});

const resetPassword = asyncHandler(async (req, res) => {
  const result = await authService.resetPassword({
    rawToken: req.body.token,
    newPassword: req.body.newPassword,
  });
  sendSuccess(res, result);
});

const verifyEmail = asyncHandler(async (req, res) => {
  const result = await authService.verifyEmail(req.body.token);
  sendSuccess(res, result);
});

const resendVerification = asyncHandler(async (req, res) => {
  const result = await authService.resendVerification(req.body.email);
  sendSuccess(res, result);
});

const requestEmailChange = asyncHandler(async (req, res) => {
  const result = await authService.requestEmailChange({
    userId: req.auth.userId,
    newEmail: req.body.newEmail,
    currentPassword: req.body.currentPassword,
    auditActor: auditActor(req),
  });
  sendSuccess(res, result);
});

const cancelEmailChange = asyncHandler(async (req, res) => {
  sendSuccess(res, await authService.cancelEmailChange(req.auth.userId, auditActor(req)));
});

const verifyEmailChange = asyncHandler(async (req, res) => {
  sendSuccess(res, await authService.verifyEmailChange(req.body.token));
});

const deactivate = asyncHandler(async (req, res) => {
  sendSuccess(res, await authService.deactivate(
    req.auth.userId,
    auditActor(req),
    req.body.currentPassword
  ));
});

function mfaManagementContext(req) {
  // Principal and Session are always supplied by authenticate, never body data.
  return { userId: req.auth.userId, sessionId: req.auth.sessionId, ip: getClientIp(req) };
}
function provisioning(result, idField) {
  return { [idField]: result[idField], expiresAt: result.expiresAt,
    totp: { secret: result.totp.secret, provisioningUri: result.totp.provisioningUri } };
}
function recoveryResponse(result, confirmation = false) {
  return { ...(confirmation ? { enabled: result.enabled, factorVersion: result.factorVersion } : {}),
    sessionInvalidated: result.sessionInvalidated, recoveryCodes: result.recoveryCodes,
    recoveryCodesDisplayRequired: result.recoveryCodesDisplayRequired };
}
const startMfaEnrollment = asyncHandler(async (req, res) => {
  const result = await withMfaRetryHeader(res, () => authService.startMfaEnrollment(mfaManagementContext(req)));
  sendSuccess(res, provisioning(result, 'enrollmentId'));
});
const startMfaReplacement = asyncHandler(async (req, res) => {
  const result = await withMfaRetryHeader(res, () => authService.startMfaReplacement(mfaManagementContext(req), req.body.currentFactor));
  sendSuccess(res, provisioning(result, 'replacementId'));
});
const confirmMfaEnrollment = asyncHandler(async (req, res) => {
  const result = await withMfaRetryHeader(res, () => authService.confirmMfaEnrollment(mfaManagementContext(req), req.body.enrollmentId, req.body.code));
  sendSuccess(res, recoveryResponse(result, true));
});
const confirmMfaReplacement = asyncHandler(async (req, res) => {
  const result = await withMfaRetryHeader(res, () => authService.confirmMfaReplacement(mfaManagementContext(req), req.body.replacementId, req.body.newCode));
  sendSuccess(res, recoveryResponse(result, true));
});
const disableMfaFactor = asyncHandler(async (req, res) => {
  const result = await withMfaRetryHeader(res, () => authService.disableMfaFactor(mfaManagementContext(req), req.body.currentFactor));
  sendSuccess(res, { enabled: result.enabled, sessionInvalidated: result.sessionInvalidated });
});
const regenerateMfaRecoveryCodes = asyncHandler(async (req, res) => {
  const result = await withMfaRetryHeader(res, () => authService.regenerateMfaRecoveryCodes(mfaManagementContext(req), req.body.currentFactor));
  sendSuccess(res, recoveryResponse(result));
});

module.exports = {
  startMfaEnrollment,
  startMfaReplacement,
  confirmMfaEnrollment,
  confirmMfaReplacement,
  disableMfaFactor,
  regenerateMfaRecoveryCodes,
  verifyMfaChallenge,
  register,
  login,
  socialChallenge,
  socialLinkChallenge,
  googleLogin,
  googleLink,
  refresh,
  logout,
  logoutAll,
  changePassword,
  forgotPassword,
  resetPassword,
  verifyEmail,
  resendVerification,
  requestEmailChange,
  cancelEmailChange,
  verifyEmailChange,
  deactivate,
};
