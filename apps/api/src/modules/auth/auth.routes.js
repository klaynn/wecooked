const crypto = require('node:crypto');
const { Router } = require('express');
const authController = require('./auth.controller');
const { validate } = require('../../middleware/validate.middleware');
const { authenticate } = require('../../middleware/authenticate.middleware');
const { noStore } = require('../../middleware/no-store.middleware');
const {
  createRateLimiter,
  socialChallengeRateLimiter,
  socialGoogleLoginRateLimiter,
  socialGoogleLinkIpRateLimiter,
  socialGoogleLinkUserRateLimiter,
  socialLinkChallengeUserRateLimiter,
} = require('../../middleware/rate-limiter');
const {
  registerSchema,
  loginSchema,
  refreshSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  socialChallengeSchema,
  googleSocialSchema,
  emailChangeSchema,
  emailChangeCancelSchema,
  emailChangeVerifySchema,
  deactivateSchema,
  mfaChallengeVerifySchema,
  mfaEnrollmentStartSchema,
  mfaCurrentFactorSchema,
  mfaEnrollmentConfirmSchema,
  mfaReplacementConfirmSchema,
} = require('./auth.validation');

const router = Router();

// Stricter than the app-wide baseline limiter — these are the endpoints
// most attractive for credential stuffing / account enumeration.
const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
});

// Per-account budgets sit beside the per-IP ones: a guesser who rotates IP
// addresses still runs out of attempts against one account, and a victim's
// inbox cannot be flooded with reset emails. Keys are hashes, never raw emails.
function accountKey(req) {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  return 'acct:' + crypto.createHash('sha256').update(email).digest('hex');
}

// Only failed sign-ins count (skipSuccessfulRequests), so normal use is never throttled.
const loginAccountRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: accountKey,
});

const forgotPasswordAccountRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  keyGenerator: accountKey,
});

const forgotPasswordRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
});

// Same shape as forgotPasswordRateLimiter — resend-verification is the same
// class of risk (a public, enumeration-sensitive, email-triggering endpoint).
const resendVerificationRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
});

router.post(
  '/register',
  authRateLimiter,
  validate(registerSchema),
  noStore,
  authController.register
);
router.post('/login', authRateLimiter, validate(loginSchema), loginAccountRateLimiter, noStore, authController.login);
// Distributed account/IP budgets and the one-use challenge attempt counter
// execute in the coordinator transaction. Never replace them with local memory.
router.post('/mfa/challenges/verify', noStore, validate(mfaChallengeVerifySchema), authController.verifyMfaChallenge);
router.post('/mfa/enrollment', noStore, authenticate, validate(mfaEnrollmentStartSchema), authController.startMfaEnrollment);
router.post('/mfa/enrollment/confirm', noStore, authenticate, validate(mfaEnrollmentConfirmSchema), authController.confirmMfaEnrollment);
router.post('/mfa/replacement', noStore, authenticate, validate(mfaCurrentFactorSchema), authController.startMfaReplacement);
router.post('/mfa/replacement/confirm', noStore, authenticate, validate(mfaReplacementConfirmSchema), authController.confirmMfaReplacement);
router.delete('/mfa/factor', noStore, authenticate, validate(mfaCurrentFactorSchema), authController.disableMfaFactor);
router.post('/mfa/recovery-codes/regenerate', noStore, authenticate, validate(mfaCurrentFactorSchema), authController.regenerateMfaRecoveryCodes);
router.post(
  '/social/challenge',
  socialChallengeRateLimiter,
  validate(socialChallengeSchema),
  authController.socialChallenge
);
// A LINK challenge is account-management state, so it gets its own
// authenticated route rather than an optionally-authenticated
// /social/challenge: the binding is req.auth.userId and there is no request
// shape in which an anonymous caller can obtain one. Middleware order mirrors
// /social/google/link — IP limiter, authenticate, per-user limiter, strict
// validation, controller. The IP stage deliberately REUSES
// socialChallengeRateLimiter, so both challenge routes draw on one shared
// 30/15min per-IP budget; only the per-user stage below is dedicated.
router.post(
  '/social/challenge/link',
  socialChallengeRateLimiter,
  authenticate,
  socialLinkChallengeUserRateLimiter,
  validate(socialChallengeSchema),
  authController.socialLinkChallenge
);
router.post(
  '/social/google',
  socialGoogleLoginRateLimiter,
  validate(googleSocialSchema),
  noStore,
  authController.googleLogin
);
router.post(
  '/social/google/link',
  socialGoogleLinkIpRateLimiter,
  authenticate,
  socialGoogleLinkUserRateLimiter,
  validate(googleSocialSchema),
  authController.googleLink
);
router.post(
  '/refresh',
  authRateLimiter,
  validate(refreshSchema),
  noStore,
  authController.refresh
);
router.post(
  '/forgot-password',
  forgotPasswordRateLimiter,
  validate(forgotPasswordSchema),
  forgotPasswordAccountRateLimiter,
  authController.forgotPassword
);
router.post(
  '/reset-password',
  authRateLimiter,
  validate(resetPasswordSchema),
  authController.resetPassword
);
// Public and unauthenticated, like reset-password: the token itself is the
// credential. Reuses authRateLimiter's shape (a bare token-consumption call,
// not an email-triggering one) rather than a dedicated limiter.
router.post(
  '/verify-email',
  authRateLimiter,
  validate(verifyEmailSchema),
  authController.verifyEmail
);
router.post(
  '/resend-verification',
  resendVerificationRateLimiter,
  validate(resendVerificationSchema),
  authController.resendVerification
);
router.post('/logout', authenticate, authController.logout);
router.post('/logout-all', authenticate, authController.logoutAll);

// authenticate BEFORE authRateLimiter: an invalid/expired session fails auth
// first and never consumes the limiter budget; only genuine authenticated
// attempts are rate-limited (brute-forcing currentPassword through a stolen
// access token). Reuses the same limiter instance as login/register/refresh.
router.post(
  '/change-password',
  authenticate,
  authRateLimiter,
  validate(changePasswordSchema),
  authController.changePassword
);
router.post(
  '/email-change',
  authenticate,
  authRateLimiter,
  validate(emailChangeSchema),
  authController.requestEmailChange
);
router.post(
  '/email-change/cancel',
  authenticate,
  validate(emailChangeCancelSchema),
  authController.cancelEmailChange
);
router.post(
  '/email-change/verify',
  authRateLimiter,
  validate(emailChangeVerifySchema),
  noStore,
  authController.verifyEmailChange
);
router.post(
  '/deactivate',
  authenticate,
  authRateLimiter,
  validate(deactivateSchema),
  authController.deactivate
);

module.exports = router;
// Exposed for tests so a suite that exercises many authenticated attempts can
// reset the shared limiter's per-IP counter between cases. Not used by app code
// (v1.routes.js consumes the default router export).
module.exports.authRateLimiter = authRateLimiter;
module.exports.forgotPasswordRateLimiter = forgotPasswordRateLimiter;
module.exports.loginAccountRateLimiter = loginAccountRateLimiter;
module.exports.forgotPasswordAccountRateLimiter = forgotPasswordAccountRateLimiter;
module.exports.accountKey = accountKey;
module.exports.resendVerificationRateLimiter = resendVerificationRateLimiter;
module.exports.socialChallengeRateLimiter = socialChallengeRateLimiter;
module.exports.socialGoogleLoginRateLimiter = socialGoogleLoginRateLimiter;
module.exports.socialGoogleLinkIpRateLimiter = socialGoogleLinkIpRateLimiter;
module.exports.socialGoogleLinkUserRateLimiter = socialGoogleLinkUserRateLimiter;
module.exports.socialLinkChallengeUserRateLimiter = socialLinkChallengeUserRateLimiter;
