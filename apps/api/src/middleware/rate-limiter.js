const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { AppError } = require('../shared/errors/app-error');
const crypto = require('node:crypto');
const { loadEnv } = require('../config/env');
const { getClientIp } = require('./client-ip');

function clientIpRateLimitKey(req) {
  return ipKeyGenerator(getClientIp(req) || 'unknown');
}

/**
 * Wraps express-rate-limit so a limited request is routed through the same
 * AppError -> central error middleware path as every other error, instead
 * of the library's default 429 response.
 */
function createRateLimiter(options) {
  // The default in-memory store is intentional for the single Render instance
  // used by this checkpoint. Scaling beyond one instance requires a shared
  // limiter store so every process observes the same counters.
  return rateLimit({
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: clientIpRateLimitKey,
    ...options,
    handler: (req, res, next) => {
      next(
        new AppError('Too many requests. Please try again later.', {
          statusCode: 429,
          code: 'RATE_LIMIT_EXCEEDED',
        })
      );
    },
  });
}

function authenticatedUserKey(req) {
  if (!req.auth?.userId) {
    throw new AppError('Session is no longer valid.', {
      statusCode: 401,
      code: 'AUTH_SESSION_INVALID',
    });
  }
  return String(req.auth.userId);
}

const SOCIAL_RATE_LIMITS = Object.freeze({
  challenge: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 30 }),
  googleLogin: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 20 }),
  googleLinkIp: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 20 }),
  googleLinkUser: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 10 }),
  // Its own per-user budget rather than a share of googleLinkUser: one link
  // attempt spends exactly one challenge AND one exchange, so a shared counter
  // would halve the effective link allowance.
  linkChallengeUser: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 10 }),
});

const RECIPE_IMPORT_RATE_LIMITS = Object.freeze({
  ip: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 20 }),
  user: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 10 }),
});

// Hourly budgets for submitting a Moderator application. The per-user limit
// bounds retries by one account; the per-IP limit bounds one machine applying
// across many accounts.
const MODERATOR_APPLY_RATE_LIMITS = Object.freeze({
  user: Object.freeze({ windowMs: 60 * 60 * 1000, limit: 5 }),
  ip: Object.freeze({ windowMs: 60 * 60 * 1000, limit: 10 }),
});

const INGREDIENT_RESOLUTION_RATE_LIMIT = Object.freeze({
  windowMs: 15 * 60 * 1000,
  limit: 30,
});

const ASSISTANT_RATE_LIMITS = Object.freeze({
  user: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 10 }),
  ip: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 20 }),
});

// Per moderator: authoring a recipe uploads a handful of images, so this is looser
// than avatars but still bounds a compromised or abusive account.
const RECIPE_IMAGE_UPLOAD_RATE_LIMIT = Object.freeze({
  windowMs: 15 * 60 * 1000,
  limit: 20,
});

const AVATAR_UPLOAD_RATE_LIMIT = Object.freeze({
  windowMs: 15 * 60 * 1000,
  limit: 10,
});

const socialChallengeRateLimiter = createRateLimiter({
  ...SOCIAL_RATE_LIMITS.challenge,
});

const socialGoogleLoginRateLimiter = createRateLimiter({
  ...SOCIAL_RATE_LIMITS.googleLogin,
});

const socialGoogleLinkIpRateLimiter = createRateLimiter({
  ...SOCIAL_RATE_LIMITS.googleLinkIp,
});

const socialGoogleLinkUserRateLimiter = createRateLimiter({
  ...SOCIAL_RATE_LIMITS.googleLinkUser,
  keyGenerator: authenticatedUserKey,
});

const socialLinkChallengeUserRateLimiter = createRateLimiter({
  ...SOCIAL_RATE_LIMITS.linkChallengeUser,
  keyGenerator: authenticatedUserKey,
});

function createRecipeImportRateLimiters() {
  return {
    ip: createRateLimiter({ ...RECIPE_IMPORT_RATE_LIMITS.ip }),
    user: createRateLimiter({
      ...RECIPE_IMPORT_RATE_LIMITS.user,
      keyGenerator: authenticatedUserKey,
    }),
  };
}

const {
  ip: recipeImportIpRateLimiter,
  user: recipeImportUserRateLimiter,
} = createRecipeImportRateLimiters();

function createIngredientResolutionRateLimiter() {
  return createRateLimiter({
    ...INGREDIENT_RESOLUTION_RATE_LIMIT,
    keyGenerator: authenticatedUserKey,
  });
}

const ingredientResolutionRateLimiter = createIngredientResolutionRateLimiter();

function createAvatarUploadRateLimiter() {
  return createRateLimiter({
    ...AVATAR_UPLOAD_RATE_LIMIT,
    keyGenerator: authenticatedUserKey,
  });
}

const avatarUploadRateLimiter = createAvatarUploadRateLimiter();

const recipeImageUploadRateLimiter = createRateLimiter({
  ...RECIPE_IMAGE_UPLOAD_RATE_LIMIT,
  keyGenerator: authenticatedUserKey,
});

const moderatorApplyUserRateLimiter = createRateLimiter({
  ...MODERATOR_APPLY_RATE_LIMITS.user,
  keyGenerator: authenticatedUserKey,
});
const communityReportRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: authenticatedUserKey,
});
const moderatorApplyIpRateLimiter = createRateLimiter({ ...MODERATOR_APPLY_RATE_LIMITS.ip });

function createAuditReadRateLimiter() {
  return createRateLimiter({ windowMs: 15 * 60 * 1000, limit: 60,
    keyGenerator: authenticatedUserKey });
}
const auditReadRateLimiter = createAuditReadRateLimiter();

// Single-process anonymous budget. Keys are hashed from Express's normalized
// the resolved client IP and evicted at the end of their fixed window.
function createAnonymousAuditBudget({ now = Date.now, key = () => loadEnv().audit.sourceHashKey } = {}) {
  const sources = new Map();
  let minute = -1;
  let minuteCount = 0;
  return (req) => {
    const time = now();
    const currentMinute = Math.floor(time / 60000);
    if (currentMinute !== minute) { minute = currentMinute; minuteCount = 0; }
    const source = crypto.createHmac('sha256', key()).update(String(getClientIp(req))).digest('hex');
    const window = Math.floor(time / 900000);
    for (const [hash, state] of sources) if (state.window !== window) sources.delete(hash);
    const state = sources.get(source) || { window, count: 0 };
    if (state.count >= 5 || minuteCount >= 100) return false;
    state.count += 1;
    minuteCount += 1;
    sources.set(source, state);
    return true;
  };
}
const allowAnonymousAudit = createAnonymousAuditBudget();

function createAssistantRateLimiters() {
  return {
    user: createRateLimiter({
      ...ASSISTANT_RATE_LIMITS.user,
      keyGenerator: authenticatedUserKey,
    }),
    ip: createRateLimiter({ ...ASSISTANT_RATE_LIMITS.ip }),
  };
}

const {
  user: assistantUserRateLimiter,
  ip: assistantIpRateLimiter,
} = createAssistantRateLimiters();

module.exports = {
  createRateLimiter,
  clientIpRateLimitKey,
  authenticatedUserKey,
  MODERATOR_APPLY_RATE_LIMITS,
  RECIPE_IMAGE_UPLOAD_RATE_LIMIT,
  recipeImageUploadRateLimiter,
  moderatorApplyUserRateLimiter,
  communityReportRateLimiter,
  moderatorApplyIpRateLimiter,
  SOCIAL_RATE_LIMITS,
  RECIPE_IMPORT_RATE_LIMITS,
  INGREDIENT_RESOLUTION_RATE_LIMIT,
  ASSISTANT_RATE_LIMITS,
  AVATAR_UPLOAD_RATE_LIMIT,
  createRecipeImportRateLimiters,
  socialChallengeRateLimiter,
  socialGoogleLoginRateLimiter,
  socialGoogleLinkIpRateLimiter,
  socialGoogleLinkUserRateLimiter,
  socialLinkChallengeUserRateLimiter,
  recipeImportIpRateLimiter,
  recipeImportUserRateLimiter,
  createIngredientResolutionRateLimiter,
  ingredientResolutionRateLimiter,
  createAvatarUploadRateLimiter,
  avatarUploadRateLimiter,
  createAuditReadRateLimiter,
  auditReadRateLimiter,
  createAnonymousAuditBudget,
  allowAnonymousAudit,
  createAssistantRateLimiters,
  assistantUserRateLimiter,
  assistantIpRateLimiter,
};
