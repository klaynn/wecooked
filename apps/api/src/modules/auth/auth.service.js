const userService = require('../users/user.service');
const sessionService = require('../sessions/session.service');
const { evaluateStaffSession } = require('../sessions/staff-session-policy');
const { signAccessToken } = require('../../shared/security/access-token');
const {
  generatePasswordResetToken,
  hashPasswordResetToken,
} = require('../../shared/security/password-reset-token');
const {
  generateEmailVerificationToken,
  hashEmailVerificationToken,
} = require('../../shared/security/email-verification-token');
const {
  generateEmailChangeToken,
  hashEmailChangeToken,
} = require('../../shared/security/email-change-token');
const emailService = require('../../shared/email/email.service');
const { loadEnv } = require('../../config/env');
const { AppError } = require('../../shared/errors/app-error');
const googleProvider = require('./providers/google.provider');
const socialAuthChallengeService = require('./social-auth-challenge.service');
const auditService = require('../audit/audit.service');

const { CHALLENGE_INTENT } = socialAuthChallengeService;

const FORGOT_PASSWORD_MIN_RESPONSE_MS = 750;
const RESEND_VERIFICATION_MIN_RESPONSE_MS = 750;
const DUPLICATE_KEY_ERROR_CODE = 11000;

async function recordV2(event) {
  if (event?.actorKind === 'verified_user'
    && (!event.actorUserId || !event.actorRole)) return;
  try {
    await auditService.insertV2(event);
  } catch {
    // Authentication and account mutations remain authoritative when audit
    // persistence is unavailable. insertV2 also reports its own write drops.
  }
}

function userEvent(eventType, user, actorSessionId = null) {
  return {
    eventType,
    actorKind: 'verified_user',
    actorUserId: user?._id,
    actorRole: user?.role,
    actorSessionId,
    targetType: 'user',
    targetId: user?._id,
    outcome: 'success',
    reasonCode: null,
    metadata: {},
  };
}

function sessionEvent(eventType, user, sessionId) {
  return {
    eventType,
    actorKind: 'verified_user',
    actorUserId: user?._id,
    actorRole: user?.role,
    actorSessionId: sessionId,
    targetType: 'session',
    targetId: sessionId,
    outcome: 'success',
    reasonCode: null,
    metadata: {},
  };
}

function anonymousEvent(eventType, outcome, reasonCode) {
  return {
    eventType,
    actorKind: 'anonymous',
    actorUserId: null,
    actorRole: null,
    actorSessionId: null,
    targetType: null,
    targetId: null,
    outcome,
    reasonCode,
    metadata: {},
  };
}

function actorEvent(actor, eventType, targetType, targetId, metadata = {}) {
  return {
    eventType,
    actorKind: 'verified_user',
    actorUserId: actor?.userId,
    actorRole: actor?.role,
    actorSessionId: actor?.sessionId,
    targetType,
    targetId,
    outcome: 'success',
    reasonCode: null,
    metadata,
  };
}

async function recordTokenUserEvent(eventType, userId) {
  try {
    const user = await userService.getUserById(userId);
    if (user) await recordV2(userEvent(eventType, user));
  } catch {
    // Token consumption already committed. A follow-up read/audit failure
    // cannot alter that result or fabricate an actor.
  }
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Appends the one-time token to a fixed base URL. Scheme-aware:
 *
 *  - `wecooked:` (the mobile app's own deep-link scheme — see
 *    RootNavigator's `linking` config) gets the token as a QUERY param
 *    (`wecooked://verify-email?token=...`), because that is what React
 *    Navigation's default linking resolution parses into `route.params` —
 *    a fragment would never reach the screen.
 *  - `http:`/`https:` (a possible future web landing page) keep the token as
 *    a URL FRAGMENT (`https://.../reset-password#token=...`), which is never
 *    sent to a server in the request line, keeping the token out of access
 *    logs on that path.
 *
 * Either way the BASE url (PASSWORD_RESET_URL / EMAIL_VERIFICATION_URL) is
 * validated at startup to carry no query/fragment/credentials of its own —
 * see buildAuthLinkUrlSchema in config/env.js — so this only ever adds the
 * one param it's given.
 */
function buildAuthLinkUrl(baseUrl, rawToken) {
  const url = new URL(baseUrl);
  const tokenParam = new URLSearchParams({ token: rawToken }).toString();
  if (url.protocol === 'wecooked:') {
    url.search = tokenParam;
  } else {
    url.hash = tokenParam;
  }
  return url.toString();
}

function passwordResetUrl(baseUrl, rawToken) {
  return buildAuthLinkUrl(baseUrl, rawToken);
}

function emailVerificationUrl(baseUrl, rawToken) {
  return buildAuthLinkUrl(baseUrl, rawToken);
}

function logForgotPasswordFailure(stage, error) {
  const details = {
    event: 'forgot_password_processing_failed',
    stage,
    errorName: error?.name || 'Error',
  };
  if (Number.isInteger(error?.providerStatus)) {
    details.providerStatus = error.providerStatus;
  }
  if (typeof error?.providerRequestId === 'string') {
    details.providerRequestId = error.providerRequestId;
  }
  console.error('[auth] forgot-password processing failed', details);
}

// Shared by post-registration issuance and resend. Never logs the recipient,
// raw token, or verification URL — only the stage and a safe provider
// status/request-id, matching logForgotPasswordFailure's shape.
function logVerificationEmailFailure(stage, error) {
  const details = {
    event: 'verification_email_processing_failed',
    stage,
    errorName: error?.name || 'Error',
  };
  if (Number.isInteger(error?.providerStatus)) {
    details.providerStatus = error.providerStatus;
  }
  if (typeof error?.providerRequestId === 'string') {
    details.providerRequestId = error.providerRequestId;
  }
  console.error('[auth] verification email processing failed', details);
}

/**
 * Issues a fresh verification token for a JUST-CREATED user and best-effort
 * emails it. Eligibility is guaranteed by construction (a brand-new local
 * account is active, password-bearing, and unverified), so unlike
 * resendVerification this never needs to consult an eligibility result before
 * sending. Delivery/storage failure is swallowed (logged, no recipient/token)
 * and never propagates — register must not fail or roll back the just-created
 * account or its session just because Resend was briefly unavailable.
 */
async function sendRegistrationVerificationEmail(user) {
  try {
    const { emailVerificationTtlMinutes, emailVerificationUrl: verifyUrlBase } = loadEnv();
    const rawToken = generateEmailVerificationToken();
    const tokenHash = hashEmailVerificationToken(rawToken);
    const expiresAt = new Date(Date.now() + emailVerificationTtlMinutes * 60 * 1000);

    await userService.startEmailVerification({ userId: user._id, tokenHash, expiresAt });
    await emailService.sendVerificationEmail({
      to: user.email,
      verifyUrl: emailVerificationUrl(verifyUrlBase, rawToken),
      expiresInMinutes: emailVerificationTtlMinutes,
    });
  } catch (error) {
    logVerificationEmailFailure('register', error);
  }
}

async function issueTokensForUser(user) {
  const { session, refreshToken } = await sessionService.createSession(
    user._id,
    userService.effectiveSessionGeneration(user)
  );
  let currentUser;
  try {
    const reread = await userService.getUserById(user._id);
    currentUser = reread
      && (Number.isInteger(session.securityGeneration) ? session.securityGeneration : 0)
        === userService.effectiveSessionGeneration(reread)
      && reread?.status === 'active'
      && !reread.deactivatedAt
      ? reread
      : null;
  } catch (error) {
    await revokeProvisionalSession(session._id);
    throw error;
  }
  if (!currentUser) {
    await revokeProvisionalSession(session._id);
    throw sessionInvalidError();
  }
  const accessToken = signAccessToken({
    userId: currentUser._id,
    role: currentUser.role,
    sessionId: session._id,
  });
  await recordV2(sessionEvent('session.created', currentUser, session._id));
  return { accessToken, refreshToken, user: currentUser };
}

// Registering an address that already has an account must look exactly like
// registering a new one, or the form tells strangers which emails are in use.
// The real owner learns about it by email instead.
async function handleRegistrationForExistingEmail(email) {
  try {
    const existing = await userService.getUserByEmail(email);
    if (existing && existing.emailVerified !== true) {
      await sendRegistrationVerificationEmail(existing);
    } else if (existing) {
      await emailService.sendAccountExistsNotice({ to: existing.email });
    }
  } catch (error) {
    logVerificationEmailFailure('register-existing', error);
  }
}

async function register({ name, email, password }) {
  let user;
  try {
    user = await userService.registerUser({ name, email, password });
  } catch (error) {
    if (error?.code === 'USER_EMAIL_ALREADY_EXISTS') {
      await handleRegistrationForExistingEmail(email);
      return { verificationRequired: true };
    }
    throw error;
  }
  await recordV2(userEvent('account.registered', user));
  // Best-effort, fire-and-awaited-but-never-throwing: a Resend outage must
  // never fail registration. The new account starts emailVerified:false (the
  // User schema default) and receives NO session: login and refresh refuse
  // unverified accounts, so the user verifies, then signs in. They can always
  // request a fresh link via resendVerification.
  await sendRegistrationVerificationEmail(user);
  return { user, verificationRequired: true };
}

function emailNotVerifiedError() {
  return new AppError('Verify your email address before signing in.', {
    statusCode: 403,
    code: 'AUTH_EMAIL_NOT_VERIFIED',
  });
}

function invalidCredentialsError() {
  return new AppError('Invalid email or password.', {
    statusCode: 401,
    code: 'AUTH_INVALID_CREDENTIALS',
  });
}

async function revokeProvisionalSession(sessionId) {
  try {
    await sessionService.revokeSession(sessionId);
  } catch {
    // No credential is signed or returned on this path. Even if cleanup is
    // temporarily unavailable, the one-time raw refresh secret never leaves
    // this process, so the orphaned row is not usable by the caller.
  }
}

async function login({ email, password }, clientContext) {
  const user = await userService.verifyCredentials(email, password);
  if (!user) {
    throw invalidCredentialsError();
  }

  if (user.status === 'suspended') {
    throw new AppError('This account has been suspended.', {
      statusCode: 403,
      code: 'AUTH_ACCOUNT_SUSPENDED',
    });
  }

  // Reached only with a correct password, so this reveals nothing to a caller
  // who doesn't already hold the credentials.
  if (user.emailVerified !== true) {
    throw emailNotVerifiedError();
  }

  const mfaChallenge = await primaryMfaGate(user, { method: 'password', passwordHash: user.passwordHash }, clientContext);
  if (mfaChallenge) return mfaChallenge;

  // The bcrypt comparison above used a snapshot of passwordHash. First claim
  // the exact observed account state (including generation); a deactivated
  // account is reactivated by that CAS and advances generation before any
  // session is created. Then create the session at the committed generation
  // and fence it against the same hash/email/active/deactivation/generation
  // state. This closes credential, deactivation, and reactivation races:
  //
  //  - credential replacement before this post-create check makes the query
  //    miss, so the provisional session is revoked and no token is signed;
  //  - credential replacement after this check advances generation, making
  //    the already-created session stale even if physical cleanup is delayed.
  //
  // A pre-create re-read alone is insufficient because replacement could win
  // after that read but before session persistence.
  const expectedPasswordHash = user.passwordHash;
  const observedGeneration = userService.effectiveSessionGeneration(user);
  const preparedUser = user.deactivatedAt
    ? await userService.completePasswordLogin({
      userId: user._id,
      passwordHash: expectedPasswordHash,
      email: user.email,
      deactivatedAt: user.deactivatedAt,
      sessionGeneration: observedGeneration,
    })
    : user;
  if (!preparedUser) {
    throw invalidCredentialsError();
  }
  if (user.deactivatedAt) await recordV2(userEvent('account.reactivated', preparedUser));
  const securityGeneration = userService.effectiveSessionGeneration(preparedUser);
  const { session, refreshToken } = await sessionService.createSession(
    preparedUser._id,
    securityGeneration
  );
  let currentUser;
  try {
    if (user.deactivatedAt) {
      await sessionService.revokeAllSessionsBeforeGeneration(
        preparedUser._id,
        securityGeneration
      );
    }
    currentUser = await userService.getUserIfPasswordHashMatches(
      preparedUser._id,
      expectedPasswordHash,
      preparedUser.email,
      null,
      securityGeneration
    );
  } catch (error) {
    await revokeProvisionalSession(session._id);
    throw error;
  }

  if (!currentUser) {
    await revokeProvisionalSession(session._id);
    throw invalidCredentialsError();
  }
  if (currentUser.status === 'suspended') {
    await revokeProvisionalSession(session._id);
    throw new AppError('This account has been suspended.', {
      statusCode: 403,
      code: 'AUTH_ACCOUNT_SUSPENDED',
    });
  }

  const accessToken = signAccessToken({
    userId: currentUser._id,
    role: currentUser.role,
    sessionId: session._id,
  });
  await recordV2(sessionEvent('session.created', currentUser, session._id));
  await recordV2({
    ...sessionEvent('auth.login.succeeded', currentUser, session._id),
    eventType: 'auth.login.succeeded',
  });
  return { user: currentUser, accessToken, refreshToken };
}

function socialLoginUnavailableError() {
  return new AppError('Google sign-in is not available for this account.', {
    statusCode: 403,
    code: 'AUTH_SOCIAL_LOGIN_UNAVAILABLE',
  });
}

function accountSuspendedError() {
  return new AppError('This account has been suspended.', {
    statusCode: 403,
    code: 'AUTH_ACCOUNT_SUSPENDED',
  });
}

function accountLinkRequiredError() {
  return new AppError(
    'An account already exists for this email. Sign in to your existing account to link Google.',
    { statusCode: 409, code: 'AUTH_ACCOUNT_LINK_REQUIRED' }
  );
}

function socialEmailRequiredError() {
  return new AppError('A verified email is required to create your WeCooked account.', {
    statusCode: 422,
    code: 'AUTH_SOCIAL_EMAIL_REQUIRED',
  });
}

function socialIdentityInUseError() {
  return new AppError('This Google account is already linked to another account.', {
    statusCode: 409,
    code: 'AUTH_SOCIAL_IDENTITY_IN_USE',
  });
}

function socialProviderAlreadyLinkedError() {
  return new AppError('A different Google account is already linked to this account.', {
    statusCode: 409,
    code: 'AUTH_SOCIAL_PROVIDER_ALREADY_LINKED',
  });
}

function sessionInvalidError() {
  return new AppError('Session is no longer valid.', {
    statusCode: 401,
    code: 'AUTH_SESSION_INVALID',
  });
}

function enforceSocialLoginPolicy(user) {
  if (user.role !== 'user') {
    throw socialLoginUnavailableError();
  }
  if (user.status !== 'active') {
    throw accountSuspendedError();
  }
}

function findGoogleIdentity(user) {
  return user.authIdentities?.find((identity) => identity.provider === 'google');
}

/**
 * `intent` is the server-enforced separation between the two Google flows:
 * a `login` challenge can only be consumed here by googleLogin and a `link`
 * challenge only by googleLink, which additionally binds it to the
 * authenticated user. Neither value comes from the request body.
 */
async function verifyAndConsumeGoogleCredential({ idToken, challengeId, intent, userId = null }) {
  const identity = await googleProvider.verifyGoogleIdToken({ idToken });
  await socialAuthChallengeService.consumeChallenge({
    challengeId,
    provider: 'google',
    intent,
    userId,
    verifiedNonce: identity.verifiedNonce,
  });
  return identity;
}

async function issueSocialLogin(user, identity, clientContext) {
  enforceSocialLoginPolicy(user);
  const mfaChallenge = await primaryMfaGate(user, { method: 'google', subject: identity.subject }, clientContext);
  if (mfaChallenge) return mfaChallenge;
  let currentUser;
  const observedGeneration = userService.effectiveSessionGeneration(user);
  try {
    currentUser = user.deactivatedAt
      ? await userService.completeSocialLogin({
        userId: user._id,
        email: user.email,
        deactivatedAt: user.deactivatedAt,
        sessionGeneration: observedGeneration,
        provider: identity.provider,
        subject: identity.subject,
      })
      : user;
    if (currentUser && user.deactivatedAt) {
      await recordV2(userEvent('account.reactivated', currentUser));
    }
  } catch (error) {
    throw error;
  }
  if (!currentUser) {
    throw socialLoginUnavailableError();
  }
  const securityGeneration = userService.effectiveSessionGeneration(currentUser);
  const { session, refreshToken } = await sessionService.createSession(
    currentUser._id,
    securityGeneration
  );
  try {
    if (user.deactivatedAt) {
      await sessionService.revokeAllSessionsBeforeGeneration(
        currentUser._id,
        securityGeneration
      );
    }
    const reread = await userService.getUserByAuthIdentity(identity.provider, identity.subject);
    currentUser = reread
      && String(reread._id) === String(currentUser._id)
      && reread.email === currentUser.email
      && reread.status === 'active'
      && !reread.deactivatedAt
      && userService.effectiveSessionGeneration(reread) === securityGeneration
      ? reread
      : null;
  } catch (error) {
    await revokeProvisionalSession(session._id);
    throw error;
  }
  if (!currentUser) {
    await revokeProvisionalSession(session._id);
    throw socialLoginUnavailableError();
  }
  const accessToken = signAccessToken({
    userId: currentUser._id,
    role: currentUser.role,
    sessionId: session._id,
  });
  await recordV2(sessionEvent('session.created', currentUser, session._id));
  await recordV2({
    ...sessionEvent('auth.social_login.succeeded', currentUser, session._id),
    eventType: 'auth.social_login.succeeded',
  });
  return { user: currentUser, accessToken, refreshToken };
}

/**
 * Google login / first-time Google account creation. When the verified
 * provider+sub already owns a WeCooked account the caller signs in; when it
 * owns none, a NEW account is provisioned for that identity. This is
 * deliberately not account linking: an existing WeCooked account with the same
 * email is never adopted, merged, or converted — it returns the generic
 * AUTH_ACCOUNT_LINK_REQUIRED so the owner must authenticate and link
 * explicitly through googleLink.
 */
async function googleLogin({ idToken, challengeId }, clientContext) {
  const identity = await verifyAndConsumeGoogleCredential({
    idToken,
    challengeId,
    intent: CHALLENGE_INTENT.LOGIN,
  });
  let user = await userService.getUserByAuthIdentity(identity.provider, identity.subject, { includeMfa: true });
  if (user) {
    return issueSocialLogin(user, identity, clientContext);
  }

  if (identity.emailVerified !== true || !identity.email) {
    throw socialEmailRequiredError();
  }

  if (await userService.getUserByEmail(identity.email)) {
    throw accountLinkRequiredError();
  }

  try {
    user = await userService.createSocialUser({
      name: identity.suggestedName,
      email: identity.email,
      emailVerified: true,
      authIdentity: {
        provider: identity.provider,
        subject: identity.subject,
        linkedAt: new Date(),
      },
    });
    await recordV2(userEvent('account.registered', user));
  } catch (error) {
    if (error?.code !== DUPLICATE_KEY_ERROR_CODE) {
      throw error;
    }

    const identityWinner = await userService.getUserByAuthIdentity(
      identity.provider,
      identity.subject,
      { includeMfa: true }
    );
    if (identityWinner) {
      return issueSocialLogin(identityWinner, identity, clientContext);
    }
    if (await userService.getUserByEmail(identity.email)) {
      throw accountLinkRequiredError();
    }
    throw error;
  }

  return issueSocialLogin(user, identity, clientContext);
}

/**
 * Attaches a verified Google identity to the ALREADY authenticated WeCooked
 * user. `userId` is req.auth.userId (DB-verified), never a body field. This
 * path never creates a user, never merges two accounts, never mutates
 * role/status/email/passwordHash, and never issues or rotates a session — the
 * caller keeps the exact session they arrived with. Email equality is not
 * consulted anywhere.
 */
async function googleLink({ userId, idToken, challengeId }) {
  const identity = await verifyAndConsumeGoogleCredential({
    idToken,
    challengeId,
    intent: CHALLENGE_INTENT.LINK,
    userId,
  });
  let target = await userService.getUserById(userId);
  if (!target || target.status !== 'active') {
    throw sessionInvalidError();
  }
  if (target.role !== 'user') {
    throw socialLoginUnavailableError();
  }

  const owner = await userService.getUserByAuthIdentity(identity.provider, identity.subject);
  if (owner) {
    if (String(owner._id) === String(target._id)) {
      return target;
    }
    throw socialIdentityInUseError();
  }

  const existingIdentity = findGoogleIdentity(target);
  if (existingIdentity) {
    if (existingIdentity.subject === identity.subject) {
      return target;
    }
    throw socialProviderAlreadyLinkedError();
  }

  try {
    const linked = await userService.linkAuthIdentity(userId, {
      provider: identity.provider,
      subject: identity.subject,
      linkedAt: new Date(),
    });
    if (linked) {
      return linked;
    }
  } catch (error) {
    if (error?.code !== DUPLICATE_KEY_ERROR_CODE) {
      throw error;
    }
    const concurrentOwner = await userService.getUserByAuthIdentity(
      identity.provider,
      identity.subject
    );
    if (concurrentOwner) {
      if (String(concurrentOwner._id) === String(userId)) {
        if (concurrentOwner.status !== 'active') {
          throw sessionInvalidError();
        }
        if (concurrentOwner.role !== 'user') {
          throw socialLoginUnavailableError();
        }
        return concurrentOwner;
      }
      throw socialIdentityInUseError();
    }
  }

  target = await userService.getUserById(userId);
  if (!target || target.status !== 'active') {
    throw sessionInvalidError();
  }
  if (target.role !== 'user') {
    throw socialLoginUnavailableError();
  }
  const concurrentIdentity = findGoogleIdentity(target);
  if (concurrentIdentity?.subject === identity.subject) {
    return target;
  }
  if (concurrentIdentity) {
    throw socialProviderAlreadyLinkedError();
  }

  throw new Error('Google identity link did not reach a recognized database state.');
}

function refreshTokenInvalid() {
  return new AppError('Refresh token is invalid or expired.', {
    statusCode: 401,
    code: 'AUTH_REFRESH_TOKEN_INVALID',
  });
}

/**
 * Refreshing has two steps deliberately kept in this order: check the
 * owning user is still active BEFORE rotating, then rotate atomically.
 * Rotating first would burn the caller's only valid refresh token even if
 * the subsequent user lookup then failed (e.g. a transient DB error) — the
 * client would be left with neither a usable old token nor a delivered new
 * one. The pre-check has no side effect, so a failure here never costs the
 * caller their session; the atomic rotate afterwards is still what
 * actually guarantees one-time use, since a concurrent request could rotate
 * the session in between.
 */
async function refresh(rawRefreshToken) {
  const session = await sessionService.findActiveSessionByRefreshToken(rawRefreshToken);
  if (!session) {
    // A replayed (already rotated) token means the family is compromised: end it.
    const reused = await sessionService.revokeIfRefreshReused(rawRefreshToken);
    if (reused) {
      const owner = await userService.getUserById(reused.userId);
      await recordV2(sessionEvent('session.revoked', owner, reused._id));
    }
    throw refreshTokenInvalid();
  }

  const user = await userService.getUserById(session.userId);
  const sessionGeneration = Number.isInteger(session.securityGeneration)
    && session.securityGeneration >= 0
    ? session.securityGeneration
    : 0;
  if (
    !user
    || user.status !== 'active'
    || user.deactivatedAt
    || user.emailVerified !== true
    || userService.effectiveSessionGeneration(user) !== sessionGeneration
  ) {
    throw refreshTokenInvalid();
  }

  if (evaluateStaffSession({ role: user.role, session }) !== 'ok') {
    await sessionService.revokeSession(session._id);
    throw refreshTokenInvalid();
  }

  const rotated = await sessionService.rotateSession(rawRefreshToken);
  if (!rotated) {
    // Another request rotated or revoked this token between our pre-check
    // and this atomic rotation attempt.
    throw refreshTokenInvalid();
  }

  const currentUser = await userService.getUserById(rotated.session.userId);
  if (
    !currentUser
    || currentUser.status !== 'active'
    || currentUser.deactivatedAt
    || userService.effectiveSessionGeneration(currentUser) !== sessionGeneration
    || (Number.isInteger(rotated.session.securityGeneration)
      && rotated.session.securityGeneration >= 0
      ? rotated.session.securityGeneration
      : 0) !== sessionGeneration
  ) {
    throw refreshTokenInvalid();
  }

  const accessToken = signAccessToken({
    userId: currentUser._id,
    role: currentUser.role,
    sessionId: rotated.session._id,
  });

  await recordV2(sessionEvent('session.rotated', currentUser, rotated.session._id));

  return { accessToken, refreshToken: rotated.refreshToken };
}

/**
 * Authenticated self-service password change. Orchestration only — credential
 * policy lives in UserService.changePassword, session handling in
 * SessionService, matching the module-boundary rule (AuthService never touches
 * a repository directly).
 *
 * Order is locked: the password replacement and generation advance commit in
 * one User write before generation-bounded Session cleanup. Generation equality
 * is the validity decision; cleanup failure cannot preserve an older session,
 * and a delayed cleanup cannot match a session at the committed generation.
 *
 * No replacement session is created and no tokens are issued: the caller must
 * sign in again.
 */
async function changePassword({ userId, currentPassword, newPassword, auditActor }) {
  const changed = await userService.changePassword({ userId, currentPassword, newPassword });
  await recordV2(actorEvent(auditActor, 'account.password_changed', 'user', userId));
  try {
    await sessionService.revokeAllSessionsBeforeGeneration(userId, changed.sessionGeneration);
  } catch (error) {
    await recordV2({
      ...actorEvent(auditActor, 'session.cleanup_failed', 'user', userId),
      outcome: 'failure',
      reasonCode: 'SESSION_REVOCATION_FAILED',
    });
    throw error;
  }
  return { passwordChanged: true };
}

async function forgotPassword(email) {
  const startedAt = Date.now();
  let stage = 'prepare';

  try {
    const { passwordResetTtlMinutes, passwordResetUrl: resetUrlBase } = loadEnv();
    const rawToken = generatePasswordResetToken();
    const tokenHash = hashPasswordResetToken(rawToken);
    const expiresAt = new Date(Date.now() + passwordResetTtlMinutes * 60 * 1000);
    const eligible = await userService.preparePasswordReset({ email, tokenHash, expiresAt });

    if (eligible) {
      stage = 'email';
      await emailService.sendPasswordResetEmail({
        to: eligible.email,
        resetUrl: passwordResetUrl(resetUrlBase, rawToken),
        expiresInMinutes: passwordResetTtlMinutes,
      });
    }
  } catch (error) {
    // Forgot-password never exposes account eligibility or provider/storage
    // failures. The reset credential is intentionally retained after an
    // ambiguous delivery failure: a timeout may still have delivered it.
    logForgotPasswordFailure(stage, error);
  }

  const remainingDelay = FORGOT_PASSWORD_MIN_RESPONSE_MS - (Date.now() - startedAt);
  if (remainingDelay > 0) {
    await delay(remainingDelay);
  }

  await recordV2(anonymousEvent('account.password_reset_requested', 'success', null));

  return { passwordResetRequested: true };
}

async function resetPassword({ rawToken, newPassword }) {
  const { userId, sessionGeneration } = await userService.resetPasswordWithToken({
    rawToken,
    newPassword,
  });
  await recordTokenUserEvent('account.password_reset', userId);
  try {
    await sessionService.revokeAllSessionsBeforeGeneration(userId, sessionGeneration);
  } catch (error) {
    try {
      const user = await userService.getUserById(userId);
      if (user) await recordV2({
        ...userEvent('session.cleanup_failed', user),
        outcome: 'failure',
        reasonCode: 'SESSION_REVOCATION_FAILED',
      });
    } catch { /* best effort after the committed password reset */ }
    throw error;
  }
  return { passwordReset: true };
}

/**
 * Consumes a raw verification token. Unlike resetPassword, this never
 * revokes sessions — verifying an email address changes no credential and
 * carries no session-hijack risk, so the caller keeps whatever session (if
 * any) they arrived with.
 */
async function verifyEmail(rawToken) {
  await userService.verifyEmailWithToken({ rawToken });
  return { emailVerified: true };
}

/**
 * Public, enumeration-safe resend. Mirrors forgotPassword's shape exactly:
 * one generic response and one response-time floor regardless of whether the
 * email is unknown, already verified, provider-only, suspended, or genuinely
 * eligible — and regardless of whether delivery itself then fails.
 */
async function resendVerification(email) {
  const startedAt = Date.now();
  let stage = 'prepare';

  try {
    const { emailVerificationTtlMinutes, emailVerificationUrl: verifyUrlBase } = loadEnv();
    const rawToken = generateEmailVerificationToken();
    const tokenHash = hashEmailVerificationToken(rawToken);
    const expiresAt = new Date(Date.now() + emailVerificationTtlMinutes * 60 * 1000);
    const eligible = await userService.prepareEmailVerification({ email, tokenHash, expiresAt });

    if (eligible) {
      stage = 'email';
      await emailService.sendVerificationEmail({
        to: eligible.email,
        verifyUrl: emailVerificationUrl(verifyUrlBase, rawToken),
        expiresInMinutes: emailVerificationTtlMinutes,
      });
    }
  } catch (error) {
    // Same stance as forgotPassword: never expose account eligibility or
    // provider/storage failures. The credential is intentionally retained
    // after an ambiguous delivery failure — a timeout may still have
    // delivered it.
    logVerificationEmailFailure(stage, error);
  }

  const remainingDelay = RESEND_VERIFICATION_MIN_RESPONSE_MS - (Date.now() - startedAt);
  if (remainingDelay > 0) {
    await delay(remainingDelay);
  }

  return { verificationEmailRequested: true };
}

function logEmailChangeDeliveryFailure(stage, error) {
  const details = { event: 'email_change_delivery_failed', stage, errorName: error?.name || 'Error' };
  if (Number.isInteger(error?.providerStatus)) details.providerStatus = error.providerStatus;
  if (typeof error?.providerRequestId === 'string') details.providerRequestId = error.providerRequestId;
  console.error('[auth] email-change delivery failed', details);
}

async function requestEmailChange({ userId, newEmail, currentPassword, auditActor }) {
  const { emailVerificationTtlMinutes, emailChangeVerificationUrl } = loadEnv();
  const rawToken = generateEmailChangeToken();
  const tokenHash = hashEmailChangeToken(rawToken);
  const expiresAt = new Date(Date.now() + emailVerificationTtlMinutes * 60 * 1000);
  const pending = await userService.prepareEmailChange({
    userId,
    newEmail,
    currentPassword,
    tokenHash,
    expiresAt,
  });
  await recordV2(actorEvent(auditActor, 'account.email_change_requested', 'user', userId));
  const verifyUrl = buildAuthLinkUrl(emailChangeVerificationUrl, rawToken);
  await Promise.all([
    emailService.sendEmailChangeVerificationEmail({
      to: pending.pendingEmail,
      verifyUrl,
      expiresInMinutes: emailVerificationTtlMinutes,
    }),
    emailService.sendEmailChangeNotice({
      to: pending.currentEmail,
      pendingEmail: pending.pendingEmail,
    }),
  ]);
  return { pendingEmailChange: { email: pending.pendingEmail, expiresAt } };
}

async function cancelEmailChange(userId, auditActor) {
  const cleared = await userService.cancelEmailChange(userId);
  if (cleared) await recordV2(actorEvent(auditActor, 'account.email_change_cancelled', 'user', userId));
  return { pendingEmailChange: null };
}

async function verifyEmailChange(rawToken) {
  const changed = await userService.verifyEmailChangeWithToken(rawToken);
  await recordTokenUserEvent('account.email_change_completed', changed.userId);
  try {
    await sessionService.revokeAllSessionsBeforeGeneration(
      changed.userId,
      changed.sessionGeneration
    );
  } catch (error) {
    try {
      const user = await userService.getUserById(changed.userId);
      if (user) await recordV2({
        ...userEvent('session.cleanup_failed', user),
        outcome: 'failure',
        reasonCode: 'SESSION_REVOCATION_FAILED',
      });
    } catch { /* best effort after the committed email change */ }
    throw error;
  }
  try {
    await emailService.sendEmailChangeCompletedEmail({
      to: changed.previousEmail,
      email: changed.email,
    });
  } catch (error) {
    logEmailChangeDeliveryFailure('completion', error);
  }
  return { emailChanged: true };
}

async function deactivate(userId, auditActor, currentPassword) {
  const deactivated = await userService.deactivate({ userId, currentPassword });
  await recordV2(actorEvent(auditActor, 'account.deactivated', 'user', userId));
  try {
    await sessionService.revokeAllSessionsBeforeGeneration(
      userId,
      deactivated.sessionGeneration
    );
  } catch (error) {
    await recordV2({
      ...actorEvent(auditActor, 'session.cleanup_failed', 'user', userId),
      outcome: 'failure',
      reasonCode: 'SESSION_REVOCATION_FAILED',
    });
    throw error;
  }
  return { deactivated: true };
}

async function logout(sessionId, auditActor) {
  const revoked = await sessionService.revokeSession(sessionId);
  if (revoked) await recordV2(actorEvent(auditActor, 'session.revoked', 'session', sessionId));
}

async function logoutAll(userId, auditActor) {
  const sessionGeneration = await userService.advanceSessionGeneration(userId);
  await recordV2(actorEvent(auditActor, 'session.all_revoked', 'user', userId, { securityGeneration: sessionGeneration }));
  let revokedCount;
  try {
    revokedCount = await sessionService.revokeAllSessionsBeforeGeneration(
      userId,
      sessionGeneration
    );
  } catch (error) {
    await recordV2({
      ...actorEvent(auditActor, 'session.cleanup_failed', 'user', userId),
      outcome: 'failure',
      reasonCode: 'SESSION_REVOCATION_FAILED',
    });
    throw error;
  }
  return { revokedCount };
}

module.exports = {
  register,
  login,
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
  googleLogin,
  googleLink,
};
// Exposed for tests only: loadEnv() caches PASSWORD_RESET_URL/
// EMAIL_VERIFICATION_URL per-process, so a test can't exercise the
// http(s)-vs-wecooked branching through forgotPassword/resendVerification
// alone without also controlling the cached env. buildAuthLinkUrl is pure
// (no env access, no side effects) and safe to unit test directly. Not used
// by app code — every real call site above builds the URL via
// passwordResetUrl/emailVerificationUrl, reading the base from loadEnv().
module.exports.buildAuthLinkUrl = buildAuthLinkUrl;

/**
 * Isolated SEC2 management coordinator. Not mounted by the router yet. Runtime
 * composition must supply an approved key resolver; there is no plaintext/env
 * fallback. Existing login behavior is untouched until the enforcement slice.
 */
function createMfaManagementService(dependencies = {}) {
  const mongoose = require('mongoose');
  const { randomBytes, randomUUID, createHmac, timingSafeEqual } = require('node:crypto');
  const totp = require('./totp');
  const encryption = require('./mfa-encryption');
  const recovery = require('./recovery-code');
  const users = dependencies.users ?? require('../users/user.repository');
  const sessions = dependencies.sessions ?? require('../sessions/session.repository');
  const challenges = dependencies.challenges ?? require('./mfa-challenge.repository');
  const events = dependencies.events ?? require('./mfa-security-event.repository');
  const limits = dependencies.limits ?? require('./mfa-rate-limit.repository');
  const keys = dependencies.keys;
  const clock = dependencies.clock ?? (() => new Date());
  const startSession = dependencies.startSession ?? (() => mongoose.startSession());
  const enrollmentEnabled = dependencies.enrollmentEnabled ?? (() => loadEnv().mfa.enrollmentEnabled);
  const idPattern = /^[a-f0-9]{24}$/;
  const keyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  const fail = (code, statusCode = 409) => new AppError('MFA operation could not be completed.', { code, statusCode });
  const changed = () => fail('MFA_STATE_CHANGED');
  const unavailable = () => fail('MFA_SECURITY_STORE_UNAVAILABLE', 503);

  function trustedNow() {
    const now = clock();
    if (!(now instanceof Date) || !Number.isSafeInteger(+now) || +now < 0) throw unavailable();
    return now;
  }
  function request(context, preauth = false) {
    if (!context || typeof context.ip !== 'string' || context.ip.length > 64 ||
        (preauth ? !['mobile', 'admin'].includes(context.clientFamily) :
          ![context.userId, context.sessionId].every((id) => typeof id === 'string' && idPattern.test(id)))) throw fail('MFA_INVALID_REQUEST', 400);
    return { context: { ...context }, id: randomUUID(), at: trustedNow(), eventIds: new Map(), pending: null, codes: null };
  }
  async function transaction(req, work, { requireKeys = true } = {}) {
    let session;
    let committed = false;
    try {
      if (requireKeys && !keys) throw unavailable();
      session = await startSession();
      const outcome = await session.withTransaction(() => work(session), {
        readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary',
      });
      committed = true;
      // Rejected-proof counters/events commit before returning a denial.
      if (!outcome || outcome.error) throw outcome?.error ?? unavailable();
      return outcome.value;
    } catch (error) {
      if (error?.hasErrorLabel?.('UnknownTransactionCommitResult')) throw fail('MFA_COMMIT_UNKNOWN', 503);
      const marker = committed ? null : req.failureEvent ?? (error?.code === 'MFA_STATE_CHANGED' ? 'state_changed'
        : error?.code === 'MFA_RATE_LIMITED' ? 'rate_limited' : req.failureDefault);
      if (marker && req.binding) {
        // The failed business transaction must already be known aborted. Use
        // a separate event-only transaction; never replay proof or mutation.
        if (session?.inTransaction() === true) throw unavailable();
        let auditSession;
        try {
          auditSession = await startSession();
          await auditSession.withTransaction(() => event(req, req.binding, auditSession, marker,
            marker === 'key_decryption_failed' ? 'unavailable' : 'denied'), {
            readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary',
          });
        } catch (_) { throw unavailable(); }
        finally { if (auditSession) { try { await auditSession.endSession(); } catch (_) { /* no logging */ } } }
      }
      if (error instanceof AppError) throw error;
      if (error?.code === 'MFA_RATE_LIMITED') {
        const limited = fail('MFA_RATE_LIMITED', 429); limited.retryAfterSeconds = 900; throw limited;
      }
      throw unavailable();
    } finally {
      if (session) { try { await session.endSession(); } catch (_) { /* no secret/error logging */ } }
    }
  }
  function accountBinding(user, allowDeactivated = false) {
    const generation = user?.sessionGeneration ?? 0;
    const mfa = user?.mfa;
    const version = mfa?.factorVersion ?? 0;
    if (!user || user.status !== 'active' || (!allowDeactivated && user.deactivatedAt != null) ||
        (user.deactivatedAt != null && (!(user.deactivatedAt instanceof Date) || !Number.isFinite(+user.deactivatedAt))) ||
        !['user', 'moderator', 'admin'].includes(user.role) || !Number.isSafeInteger(generation) || generation < 0 ||
        !Number.isSafeInteger(version) || version < 0 || mfa && (mfa.factorVersion === undefined ||
          mfa.state !== undefined && mfa.state !== 'enabled' ||
          mfa.state === undefined && (mfa.totp !== undefined || mfa.recoveryCodes !== undefined))) throw changed();
    return { userId: String(user._id), expectedGeneration: generation, factorVersion: version,
      enabled: mfa?.state === 'enabled', role: user.role, deactivatedAt: user.deactivatedAt ?? null };
  }
  async function management(req, session, recent) {
    const user = await users.findMfaStateById(req.context.userId, { session });
    const binding = accountBinding(user);
    if (binding.userId !== req.context.userId) throw changed();
    req.binding = binding;
    const active = await sessions.fenceMfaManagementSession({ sessionId: req.context.sessionId,
      userId: binding.userId, securityGeneration: binding.expectedGeneration, requireRecent: recent }, { session });
    if (!active) throw fail(recent ? 'MFA_RECENT_AUTH_REQUIRED' : 'MFA_STATE_CHANGED', recent ? 403 : 409);
    return { user, binding };
  }
  async function budget(req, session, kind, { account = true, ip = true } = {}) {
    const key = await keys.getCurrentRateKey();
    const nowMs = +trustedNow();
    for (const [scope, subject] of [...(account ? [[`${kind}-account`, req.context.userId]] : []),
      ...(ip ? [[`${kind}-ip`, req.context.ip]] : [])]) {
      await limits.reserveLimit({ scope, subject, nowMs, ...key }, { session });
    }
  }
  async function event(req, binding, session, eventType, outcome) {
    if (!req.eventIds.has(eventType)) req.eventIds.set(eventType, new mongoose.Types.ObjectId());
    await events.appendEvent({ _id: req.eventIds.get(eventType), userId: binding.userId, eventType,
      createdAt: req.at, outcome, factorVersion: binding.factorVersion, requestId: req.id }, { session });
  }
  function assertKey(key) {
    if (!Buffer.isBuffer(key) || key.length !== 32) throw unavailable();
    return key;
  }
  function encryptedEnvelope(source) {
    if (!source) throw unavailable();
    return { formatVersion: source.formatVersion, keyId: source.keyId, nonce: source.nonce,
      ciphertext: source.ciphertext, authTag: source.authTag };
  }
  async function verifyCurrent(user, binding, proof) {
    if (!proof || !['totp', 'recovery'].includes(proof.type) || typeof proof.code !== 'string') return null;
    if (proof.type === 'totp') {
      const encrypted = user.mfa?.totp;
      const key = assertKey(await keys.getEncryptionKey(encrypted?.keyId));
      const secret = encryption.decryptSecret({ encrypted: encryptedEnvelope(encrypted), key, userId: binding.userId,
        factorVersion: binding.factorVersion, purpose: 'totp-active' });
      try {
        const step = totp.verifyCode({ secret, code: proof.code, nowMs: +trustedNow(), lastAcceptedStep: encrypted.lastAcceptedTotpStep });
        return step === null ? null : { type: 'totp', step };
      } finally { secret.fill(0); }
    }
    if (!Array.isArray(user.mfa?.recoveryCodes)) throw unavailable();
    let match = null;
    for (const record of user.mfa.recoveryCodes) {
      const pepper = assertKey(await keys.getRecoveryKey(record.keyVersion));
      if (recovery.verifyCode({ code: proof.code, record, pepper, userId: binding.userId, factorVersion: binding.factorVersion })) {
        if (match) throw unavailable(); // corrupted duplicate verifiers fail closed
        match = { type: 'recovery', record };
      }
    }
    return match;
  }
  async function consumeCurrent(req, session, user, binding, proof, failureType) {
    let verified;
    try { verified = await verifyCurrent(user, binding, proof); }
    catch (_) { req.failureEvent = 'key_decryption_failed'; throw unavailable(); }
    if (!verified) {
      await event(req, binding, session, failureType, 'failure');
      return { error: fail('MFA_FACTOR_PROOF_REQUIRED', 403) };
    }
    if (!await users.consumeMfaProof(binding, verified, { session })) throw changed();
    if (verified.type === 'recovery') await event(req, binding, session, 'recovery_consumed', 'success');
    return null;
  }
  async function tokenDigest(raw, purpose, userId) {
    if (typeof raw !== 'string' || raw.length > 194) return null;
    const parts = raw.split('~');
    if (parts.length !== 2 || !keyPattern.test(parts[0]) || !/^[a-f0-9]{64}$/.test(parts[1])) return null;
    // Local, non-secret retained-version metadata bounds attacker-controlled
    // identifiers before any provider lookup. Unknown versions are invalid
    // tokens, so their already-reserved IP attempts still commit. An outage
    // for an allowed retained key remains an operational failure.
    if (typeof keys.isTokenKeyRetained !== 'function') throw unavailable();
    const retained = keys.isTokenKeyRetained(parts[0]);
    if (typeof retained !== 'boolean') throw unavailable();
    if (!retained) return null;
    const key = assertKey(await keys.getTokenKey(parts[0]));
    return createHmac('sha256', key).update(JSON.stringify(['wecooked-mfa-pending-v1', purpose, userId, raw])).digest('hex');
  }
  async function newPending(req, binding, purpose) {
    if (!req.pending) {
      const seed = totp.generateSecret();
      try {
        const encryptionKey = await keys.getCurrentEncryptionKey();
        const tokenKey = await keys.getCurrentTokenKey();
        if (!keyPattern.test(tokenKey.keyId) || !keyPattern.test(encryptionKey.keyId)) throw unavailable();
        assertKey(tokenKey.key); assertKey(encryptionKey.key);
        const raw = `${tokenKey.keyId}~${randomBytes(32).toString('hex')}`;
        const tokenDigest = createHmac('sha256', tokenKey.key).update(JSON.stringify([
          'wecooked-mfa-pending-v1', purpose, binding.userId, raw,
        ])).digest('hex');
        const createdAt = trustedNow();
        req.pending = { raw, secret: totp.encodeSecret(seed), data: {
          ...encryption.encryptSecret({ secret: seed, keyId: encryptionKey.keyId, key: encryptionKey.key,
            userId: binding.userId, factorVersion: binding.factorVersion + 1, purpose }),
          purpose, tokenDigest, createdAt, expiresAt: new Date(+createdAt + 300000), attempts: 0,
          expectedGeneration: binding.expectedGeneration, expectedFactorVersion: binding.factorVersion,
        } };
      } finally { seed.fill(0); }
    }
    if (req.pending.data.expectedGeneration !== binding.expectedGeneration ||
        req.pending.data.expectedFactorVersion !== binding.factorVersion) throw changed();
    return req.pending;
  }
  async function newCodes(req, binding, version) {
    if (!req.codes) {
      const key = await keys.getCurrentRecoveryKey();
      req.codes = { ...recovery.generateCodes({ pepper: assertKey(key.key), keyVersion: key.keyVersion,
        userId: binding.userId, factorVersion: version, now: req.at }), version };
    }
    if (req.codes.version !== version) throw changed();
    return req.codes;
  }
  async function begin(context, replacement, currentFactor) {
    const req = request(context);
    req.failureDefault = replacement ? 'replacement_failed' : 'enrollment_failed';
    try {
      if (enrollmentEnabled() !== true) throw changed();
      return await transaction(req, async (session) => {
        const { user, binding } = await management(req, session, true);
        if (binding.enabled !== replacement) throw fail(replacement ? 'MFA_NOT_ENABLED' : 'MFA_ALREADY_ENABLED');
        await budget(req, session, replacement ? 'verification' : 'challenge');
        if (user.mfa?.pending && +user.mfa.pending.expiresAt > +trustedNow()) throw changed();
        if (replacement) {
          const denial = await consumeCurrent(req, session, user, binding, currentFactor, 'replacement_failed');
          if (denial) return denial;
        }
        const purpose = replacement ? 'totp-replace' : 'totp-enroll';
        const pending = await newPending(req, binding, purpose);
        if (!await users.stageMfaPending(binding, pending.data, { session })) throw changed();
        await event(req, binding, session, replacement ? 'replacement_started' : 'enrollment_started', 'success');
        const label = encodeURIComponent(`WeCooked:${binding.userId}`);
        return { value: { [replacement ? 'replacementId' : 'enrollmentId']: pending.raw,
          expiresAt: pending.data.expiresAt.toISOString(), totp: { secret: pending.secret,
            provisioningUri: `otpauth://totp/${label}?secret=${pending.secret}&issuer=WeCooked&algorithm=SHA1&digits=6&period=30` } } };
      });
    } finally { req.pending = null; req.codes = null; }
  }
  async function confirm(context, rawToken, code, replacement) {
    const req = request(context);
    req.failureDefault = replacement ? 'replacement_failed' : 'enrollment_failed';
    try {
      return await transaction(req, async (session) => {
        const { user, binding } = await management(req, session, false);
        await budget(req, session, 'verification');
        const purpose = replacement ? 'totp-replace' : 'totp-enroll';
        const pending = user.mfa?.pending;
        const digest = await tokenDigest(rawToken, purpose, binding.userId);
        if (binding.enabled !== replacement || !pending || pending.purpose !== purpose || !digest ||
            pending.expectedGeneration !== binding.expectedGeneration || pending.expectedFactorVersion !== binding.factorVersion ||
            pending.attempts >= 5 || typeof pending.tokenDigest !== 'string' || !/^[a-f0-9]{64}$/.test(pending.tokenDigest) ||
            !timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(pending.tokenDigest, 'hex'))) {
          await event(req, binding, session, req.failureDefault, 'denied');
          return { error: fail('MFA_TOKEN_CONSUMED') };
        }
        if (+pending.expiresAt <= +trustedNow()) {
          await event(req, binding, session, req.failureDefault, 'denied');
          return { error: fail('MFA_CHALLENGE_EXPIRED', 410) };
        }
        let secret;
        try {
          secret = encryption.decryptSecret({ encrypted: encryptedEnvelope(pending), key: assertKey(await keys.getEncryptionKey(pending.keyId)),
            userId: binding.userId, factorVersion: binding.factorVersion + 1, purpose });
        } catch (_) { req.failureEvent = 'key_decryption_failed'; throw unavailable(); }
        let step, active;
        try {
          step = totp.verifyCode({ secret, code, nowMs: +trustedNow(), lastAcceptedStep: pending.lastAcceptedTotpStep ?? -1 });
          if (step !== null) {
            const key = await keys.getCurrentEncryptionKey();
            active = { ...encryption.encryptSecret({ secret, keyId: key.keyId, key: assertKey(key.key),
              userId: binding.userId, factorVersion: binding.factorVersion + 1, purpose: 'totp-active' }), lastAcceptedTotpStep: step };
          }
        } finally { secret.fill(0); }
        if (step === null) {
          if (!await users.recordInvalidMfaPendingProof(binding, digest, purpose, { session })) throw changed();
          await event(req, binding, session, replacement ? 'replacement_failed' : 'enrollment_failed', 'failure');
          return { error: fail('MFA_INVALID_PROOF', 401) };
        }
        const generated = await newCodes(req, binding, binding.factorVersion + 1);
        if (!await users.activateMfaPending(binding, { tokenDigest: digest, purpose, totp: active, recoveryCodes: generated.records }, { session })) throw changed();
        await challenges.invalidatePendingForUser(binding.userId, { session });
        await event(req, { ...binding, factorVersion: binding.factorVersion + 1 }, session,
          replacement ? 'replacement_confirmed' : 'enrollment_confirmed', 'success');
        return { value: { enabled: true, factorVersion: binding.factorVersion + 1, sessionInvalidated: true,
          recoveryCodes: generated.codes, recoveryCodesDisplayRequired: true } };
      });
    } finally { req.codes = null; req.pending = null; }
  }
  async function mutate(context, currentFactor, regenerate) {
    const req = request(context);
    req.failureDefault = 'state_changed';
    try {
      return await transaction(req, async (session) => {
        const { user, binding } = await management(req, session, true);
        if (!binding.enabled) throw fail('MFA_NOT_ENABLED');
        await budget(req, session, 'verification');
        const denial = await consumeCurrent(req, session, user, binding, currentFactor, 'state_changed');
        if (denial) return denial;
        const generated = regenerate ? await newCodes(req, binding, binding.factorVersion) : null;
        const updated = regenerate ? await users.replaceMfaRecoveryCodes(binding, generated.records, { session })
          : await users.disableMfaFactor(binding, { session });
        if (!updated) throw changed();
        await challenges.invalidatePendingForUser(binding.userId, { session });
        await event(req, binding, session, regenerate ? 'recovery_regenerated' : 'factor_disabled', 'success');
        return { value: regenerate ? { sessionInvalidated: true, recoveryCodes: generated.codes, recoveryCodesDisplayRequired: true }
          : { enabled: false, sessionInvalidated: true } };
      });
    } finally { req.codes = null; }
  }
  function challengeBinding(challenge) {
    return { challengeDigest: challenge._id, userId: String(challenge.userId), factorVersion: challenge.factorVersion,
      expectedGeneration: challenge.expectedGeneration, primaryAuthMethod: challenge.primaryAuthMethod,
      roleSnapshot: challenge.roleSnapshot, statusSnapshot: challenge.statusSnapshot,
      deactivatedAtSnapshot: challenge.deactivatedAtSnapshot ?? null, clientFamily: challenge.clientFamily };
  }
  function sameDate(left, right) { return left == null && right == null || left instanceof Date && right instanceof Date && +left === +right; }

  async function issueLoginChallenge(primary, context) {
    const req = request(context, true);
    req.failureDefault = 'login_failed';
    let allocated;
    try {
      return await transaction(req, async (session) => {
        const user = await users.findMfaPrimaryIfCurrent(primary, { session });
        if (!user) throw fail('AUTH_INVALID', 401);
        const binding = accountBinding(user, true);
        if (!binding.enabled) return { value: null }; // legacy caller retains its existing post-session fences
        req.context.userId = binding.userId; req.binding = binding;
        if (!keys) throw unavailable();
        await budget(req, session, 'challenge');
        if (!allocated) {
          const tokenKey = await keys.getCurrentTokenKey();
          if (!keyPattern.test(tokenKey.keyId)) throw unavailable();
          const raw = `${tokenKey.keyId}~${randomBytes(32).toString('hex')}`;
          const digest = createHmac('sha256', assertKey(tokenKey.key)).update(JSON.stringify([
            'wecooked-mfa-pending-v1', 'login', '', raw,
          ])).digest('hex');
          allocated = { raw, digest, createdAt: trustedNow(), expectedGeneration: binding.expectedGeneration,
            factorVersion: binding.factorVersion, role: binding.role, deactivatedAt: binding.deactivatedAt };
        }
        if (allocated.expectedGeneration !== binding.expectedGeneration || allocated.factorVersion !== binding.factorVersion ||
            allocated.role !== binding.role || !sameDate(allocated.deactivatedAt, binding.deactivatedAt)) throw changed();
        if (+allocated.createdAt + 300000 <= +trustedNow()) throw changed();
        const expiresAt = new Date(+allocated.createdAt + 300000);
        const data = { _id: allocated.digest, userId: binding.userId, purpose: 'login',
          factorVersion: binding.factorVersion, expectedGeneration: binding.expectedGeneration,
          primaryAuthMethod: primary.method, roleSnapshot: binding.role, statusSnapshot: 'active',
          deactivatedAtSnapshot: binding.deactivatedAt, clientFamily: context.clientFamily,
          createdAt: allocated.createdAt, expiresAt, attempts: 0, state: 'pending' };
        await challenges.createChallenge(data, { session });
        if (!await challenges.findPending(challengeBinding(data), { session })) throw changed();
        await event(req, binding, session, 'login_challenge_issued', 'success');
        return { value: { mfaRequired: true, challengeId: allocated.raw, expiresAt: expiresAt.toISOString() } };
      }, { requireKeys: false });
    } finally { allocated = null; }
  }

  async function verifyLoginChallenge(context, rawToken, factor) {
    const req = request(context, true);
    req.failureDefault = 'login_failed';
    let material;
    let primaryAuthMethod = 'password';
    let reactivated = false;
    const sessionId = String(new mongoose.Types.ObjectId());
    try {
      const confirmed = await transaction(req, async (session) => {
        // Rate-limit unknown tokens by trusted IP before discovering an owner.
        await budget(req, session, 'verification', { account: false });
        const digest = await tokenDigest(rawToken, 'login', '');
        const challenge = digest ? await challenges.findByDigest(digest, { session }) : null;
        if (!challenge) return { error: fail('MFA_CHALLENGE_INVALID', 401) };
        const expected = challengeBinding(challenge);
        req.context.userId = expected.userId;
        req.binding = { userId: expected.userId, factorVersion: expected.factorVersion };
        await budget(req, session, 'verification', { ip: false });
        if (challenge.state !== 'pending' || challenge.attempts >= 5 || expected.clientFamily !== context.clientFamily) {
          await event(req, req.binding, session, 'login_failed', 'denied');
          return { error: fail('MFA_CHALLENGE_INVALID', 401) };
        }
        if (!(challenge.expiresAt instanceof Date) || +challenge.expiresAt <= +trustedNow()) {
          await event(req, req.binding, session, 'challenge_expired', 'denied');
          return { error: fail('MFA_CHALLENGE_EXPIRED', 410) };
        }
        const user = await users.findMfaStateById(expected.userId, { session });
        const binding = accountBinding(user, true);
        if (!binding.enabled || binding.userId !== expected.userId || binding.factorVersion !== expected.factorVersion ||
            binding.expectedGeneration !== expected.expectedGeneration || binding.role !== expected.roleSnapshot ||
            !sameDate(binding.deactivatedAt, expected.deactivatedAtSnapshot)) throw changed();
        req.binding = binding;
        primaryAuthMethod = expected.primaryAuthMethod;
        reactivated = binding.deactivatedAt !== null;
        let verified;
        try { verified = await verifyCurrent(user, binding, factor); }
        catch (_) { req.failureEvent = 'key_decryption_failed'; throw unavailable(); }
        if (!verified) {
          if (!await challenges.recordInvalidProof(expected, { session })) throw changed();
          await event(req, binding, session, 'login_failed', 'failure');
          return { error: fail('MFA_INVALID_PROOF', 401) };
        }
        let currentUser = await users.consumeMfaProof(binding, verified, { session });
        if (!currentUser) throw changed();
        if (!await challenges.consumeChallenge(expected, { session })) throw changed();
        if (verified.type === 'recovery') await event(req, binding, session, 'recovery_consumed', 'success');
        if (binding.deactivatedAt !== null) {
          currentUser = await users.reactivateMfaLogin(binding, { session });
          if (!currentUser) throw changed();
          await challenges.invalidatePendingForUser(binding.userId, { session });
          await event(req, binding, session, 'account_reactivated', 'success');
        }
        const generation = userService.effectiveSessionGeneration(currentUser);
        if (generation !== binding.expectedGeneration + Number(binding.deactivatedAt !== null)) throw changed();
        // Random refresh material is first prepared AFTER valid proof. Cache
        // only in this request to preserve it across driver callback retries.
        if (!material) {
          const { generateRefreshToken, hashRefreshToken } = require('../../shared/security/refresh-token');
          const days = dependencies.refreshTokenTtlDays ? dependencies.refreshTokenTtlDays() : loadEnv().refreshTokenTtlDays;
          if (!Number.isInteger(days) || days < 1 || days > 365) throw unavailable();
          const raw = generateRefreshToken();
          material = { raw, hash: hashRefreshToken(raw), expiresAt: new Date(+trustedNow() + days * 86400000), generation };
        }
        if (material.generation !== generation) throw changed();
        const created = await sessions.insertMfaSession({ _id: sessionId, userId: binding.userId, mfaChallengeId: digest,
          securityGeneration: generation, refreshTokenHash: material.hash, expiresAt: material.expiresAt }, { session });
        // Null stamping means the staged insert must abort too; never release
        // material or turn this into retrieval/upsert after a lost response.
        if (!created || !(created.primaryAuthenticatedAt instanceof Date)) throw changed();
        await event(req, binding, session, 'login_succeeded', 'success');
        return { value: { user: currentUser, session: created } };
      });
      const signer = dependencies.signAccessToken ?? signAccessToken;
      const accessToken = await signer({ userId: confirmed.user._id, role: confirmed.user.role, sessionId });
      // Same v2 events as the non-MFA login paths. Audit is best effort and
      // runs after the MFA transaction commits; it never carries challenge ids
      // or proof material.
      if (reactivated) await recordV2(userEvent('account.reactivated', confirmed.user));
      await recordV2(sessionEvent('session.created', confirmed.user, sessionId));
      await recordV2(sessionEvent(primaryAuthMethod === 'google' ? 'auth.social_login.succeeded' : 'auth.login.succeeded',
        confirmed.user, sessionId));
      const { toPublicUser } = require('../users/user.serializer');
      return { user: toPublicUser(confirmed.user), accessToken, refreshToken: material.raw,
        mfaAuthenticated: true, primaryAuthenticatedAt: confirmed.session.primaryAuthenticatedAt.toISOString() };
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable();
    } finally { material = null; }
  }
  return {
    issueLoginChallenge,
    verifyLoginChallenge,
    startEnrollment: (context) => begin(context, false),
    startReplacement: (context, currentFactor) => begin(context, true, currentFactor),
    confirmEnrollment: (context, token, code) => confirm(context, token, code, false),
    confirmReplacement: (context, token, code) => confirm(context, token, code, true),
    disableFactor: (context, currentFactor) => mutate(context, currentFactor, false),
    regenerateRecoveryCodes: (context, currentFactor) => mutate(context, currentFactor, true),
  };
}

module.exports.createMfaManagementService = createMfaManagementService;

let mfaKeyResolver;
function configureMfaKeyResolver(resolver) {
  // Startup-only dependency wiring. No HTTP path accepts a resolver or keys.
  const methods = ['isTokenKeyRetained', 'getTokenKey', 'getCurrentTokenKey', 'getEncryptionKey',
    'getCurrentEncryptionKey', 'getRecoveryKey', 'getCurrentRecoveryKey', 'getCurrentRateKey'];
  if (mfaKeyResolver || !resolver || methods.some((method) => typeof resolver[method] !== 'function')) {
    throw new TypeError('MFA requires one complete runtime key resolver.');
  }
  mfaKeyResolver = resolver;
}
function mfaRuntimeService() {
  if (!mfaKeyResolver) throw new AppError('MFA operation could not be completed.', {
    code: 'MFA_SECURITY_STORE_UNAVAILABLE', statusCode: 503,
  });
  return createMfaManagementService({ keys: mfaKeyResolver });
}
async function primaryMfaGate(user, primary, context) {
  const mfa = user.mfa;
  if (mfa === undefined) return null;
  if (!mfa || !Number.isSafeInteger(mfa.factorVersion) || mfa.factorVersion < 0 ||
      (mfa.state !== undefined && mfa.state !== 'enabled') ||
      (mfa.state === undefined && (mfa.totp !== undefined || mfa.recoveryCodes !== undefined))) {
    throw new AppError('MFA operation could not be completed.', { code: 'MFA_STATE_CHANGED', statusCode: 409 });
  }
  if (mfa.state !== 'enabled') return null;
  const result = await module.exports.issueMfaLoginChallenge({ userId: String(user._id), email: user.email,
    role: user.role, expectedGeneration: userService.effectiveSessionGeneration(user),
    deactivatedAt: user.deactivatedAt ?? null, ...primary }, context);
  // An enrolled primary snapshot must never fall through into legacy login,
  // even if factor state changed during the verified primary snapshot fence.
  if (!result?.mfaRequired) throw new AppError('MFA operation could not be completed.', { code: 'MFA_STATE_CHANGED', statusCode: 409 });
  return result;
}
module.exports.configureMfaKeyResolver = configureMfaKeyResolver;
module.exports.hasMfaKeyResolver = () => Boolean(mfaKeyResolver);
module.exports.issueMfaLoginChallenge = (primary, context) => mfaRuntimeService().issueLoginChallenge(primary, context);
module.exports.verifyMfaLoginChallenge = (context, challengeId, factor) =>
  mfaRuntimeService().verifyLoginChallenge(context, challengeId, factor);
module.exports.startMfaEnrollment = (context) => mfaRuntimeService().startEnrollment(context);
module.exports.startMfaReplacement = (context, factor) => mfaRuntimeService().startReplacement(context, factor);
module.exports.confirmMfaEnrollment = (context, token, code) => mfaRuntimeService().confirmEnrollment(context, token, code);
module.exports.confirmMfaReplacement = (context, token, code) => mfaRuntimeService().confirmReplacement(context, token, code);
module.exports.disableMfaFactor = (context, factor) => mfaRuntimeService().disableFactor(context, factor);
module.exports.regenerateMfaRecoveryCodes = (context, factor) => mfaRuntimeService().regenerateRecoveryCodes(context, factor);
