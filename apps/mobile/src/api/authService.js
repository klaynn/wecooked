// Backend auth/session orchestration for the mobile app.
//
// Wraps the auth endpoints and owns token rotation + concurrency. The React
// layer (AuthContext) calls the exported functions and never touches
// tokenStore or client directly.
//
// Endpoints consumed (all under /api/v1):
//   POST /auth/register   -> { user, verificationRequired: true }   (no session)
//   POST /auth/login      -> { user, accessToken, refreshToken }
//   POST /auth/forgot-password -> { passwordResetRequested: true } (no session change)
//   POST /auth/reset-password  -> { passwordReset: true }         (revokes every session)
//   POST /auth/verify-email    -> { emailVerified: true }         (no session change)
//   POST /auth/resend-verification -> { verificationEmailRequested: true } (no session change)
//   POST /auth/refresh    -> { accessToken, refreshToken }        (rotating; no user)
//   POST /auth/logout     -> { loggedOut: true }                  (needs access token)
//   POST /auth/logout-all -> { revokedCount }                     (needs access token)
//   GET  /users/me        -> { user }                             (authoritative identity)

import { api, setAuthAdapter, ApiError } from './client';
import * as tokenStore from './tokenStore';
import { fromBase64Url } from '../utils/base64url';

// Notifies the React layer that the session ended non-interactively (a refresh
// was definitively rejected). Set by AuthContext while mounted.
let onSessionExpired = null;
let localSessionRevision = 0;
let tokenMutationTail = Promise.resolve();
let interactiveAttempt = 0;
let pendingMfa = null; // Volatile only: never navigation params, storage or logs.
let mfaVerification = null;
const MFA_CHALLENGE_LIFETIME_MS = 5 * 60 * 1000; // Frozen contract: challenge lifetime is 5 minutes.
const MFA_MAX_PROOF_ATTEMPTS = 5; // Frozen contract: at most 5 attempts. UX mirror only; the server is authoritative.

export function beginInteractiveAuthAttempt() {
  pendingMfa = null;
  mfaVerification = null;
  return ++interactiveAttempt;
}
export function isInteractiveAuthAttemptCurrent(attempt) { return attempt === interactiveAttempt; }

function supersededAuth() {
  return new ApiError('Authentication attempt changed.', { code: 'AUTH_OPERATION_SUPERSEDED', status: 409 });
}

function runTokenMutation(mutation) {
  const result = tokenMutationTail.then(mutation, mutation);
  tokenMutationTail = result.catch(() => {});
  return result;
}

export function setOnSessionExpired(fn) {
  onSessionExpired = typeof fn === 'function' ? fn : null;
}

async function applyTokens(tokens, attempt) {
  return runTokenMutation(async () => {
    if (attempt !== undefined && attempt !== interactiveAttempt) throw supersededAuth();
    tokenStore.setAccessToken(tokens?.accessToken || null);
    const persisted = await tokenStore.setRefreshToken(tokens?.refreshToken || null);
    localSessionRevision += 1;
    if (attempt !== undefined && attempt !== interactiveAttempt) {
      await tokenStore.clearSession();
      localSessionRevision += 1;
      throw supersededAuth();
    }
    return persisted;
  });
}

// --- single-flight rotating refresh ---------------------------------------

// The backend ROTATES the refresh token: each successful /auth/refresh
// consumes the presented token and returns a new one. If several requests
// 401 at once they must NOT each POST /auth/refresh — the first consumes the
// token, the rest would present an already-spent token and fail, tearing down
// an otherwise-valid session. `refreshInFlight` is checked and assigned
// synchronously (the async work is inside the IIFE), so concurrent callers
// deterministically share the one in-flight promise.
let refreshInFlight = null;

async function performRefresh() {
  if (!refreshInFlight) {
    const refreshAttempt = interactiveAttempt;
    // `refreshInFlight` stays set for the WHOLE operation — network call *and*
    // the token-store writes that follow — and is cleared once, in `finally`.
    // Nothing else may rotate `current` while this runs.
    refreshInFlight = (async () => {
      try {
        const current = await tokenStore.getRefreshToken();
        if (!current) return false;

        let data;
        try {
          data = await api.post('/auth/refresh', {
            auth: false,
            body: { refreshToken: current },
          });
        } catch (err) {
          // A transient network failure must not destroy a still-valid refresh
          // token — the caller's request just fails for now and can be retried.
          if (err instanceof ApiError && err.isNetworkError) {
            return false;
          }
          // A real rejection (invalid / expired / already-rotated / revoked
          // session) is terminal — but only tear the session down if the token
          // we tried is still the current one. A concurrent login or logout
          // may have replaced/cleared it while this request was in flight, and
          // that newer state must win (a stale failure must never sign out a
          // session that has since been re-established).
          await runTokenMutation(async () => {
            const stored = await tokenStore.getRefreshToken();
            if (refreshAttempt !== interactiveAttempt || stored !== current) return;
            await tokenStore.clearSession();
            localSessionRevision += 1;
            if (refreshAttempt === interactiveAttempt) {
              invalidateMfaChallenge();
              if (onSessionExpired) onSessionExpired();
            }
          });
          return false;
        }

        // Success: the backend has now invalidated `current`.
        if ((await tokenStore.getRefreshToken()) !== current) {
          // Superseded mid-flight — these rotated tokens belong to a session
          // that no longer exists on this device. Discard them untouched.
          return false;
        }

        return await runTokenMutation(async () => {
          const stored = await tokenStore.getRefreshToken();
          if (refreshAttempt !== interactiveAttempt || stored !== current) return false;
          tokenStore.setAccessToken(data?.accessToken || null);
          const persisted = await tokenStore.setRefreshToken(data?.refreshToken || null);
          if (!persisted) {
          // The rotated refresh token could not be stored and `current` is now
          // dead on the backend, so the session can't be continued or restored
          // safely. End it cleanly now rather than fail unpredictably on the
          // next refresh / app restart. (No insecure fallback store.)
            await tokenStore.clearSession();
            localSessionRevision += 1;
            if (refreshAttempt === interactiveAttempt) {
              invalidateMfaChallenge();
              if (onSessionExpired) onSessionExpired();
            }
            return false;
          }
          return refreshAttempt === interactiveAttempt;
        });
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

setAuthAdapter({
  getAccessToken: () => tokenStore.getAccessToken(),
  refreshAccessToken: performRefresh,
});

// --- identity -----------------------------------------------------------

export function fetchCurrentUser() {
  return api.get('/users/me').then((data) => data.user);
}

// --- interactive auth --------------------------------------------------

// Stable code for "the freshly issued refresh token could not be saved to
// SecureStore". Mapped to a safe user-facing string in errorMessages.js; the
// message passed here is internal and never shown.
export const SESSION_PERSIST_FAILED = 'SESSION_PERSIST_FAILED';

/**
 * Shared tail of login() and register(): persist the just-issued tokens and
 * resolve the authoritative user.
 *
 * On native, if the refresh token cannot be written to SecureStore the session
 * is unusable — it could not survive a token rotation or an app restart — so we
 * must NOT let the app become authenticated. Best-effort revoke the
 * just-created backend session (the access token is still in memory here),
 * wipe all local auth state, and throw. (Web persistence never fails — it is
 * memory-only by design — so this path is native-only in practice.)
 */
async function establishSession(data, attempt) {
  if (!data || typeof data.accessToken !== 'string' || !data.accessToken ||
      typeof data.refreshToken !== 'string' || !data.refreshToken || !data.user?.id) {
    throw new ApiError('Authentication response is invalid.', { code: 'AUTH_RESPONSE_INVALID' });
  }
  const persisted = await applyTokens(data, attempt);
  if (attempt !== undefined && attempt !== interactiveAttempt) throw supersededAuth();
  const installedRevision = localSessionRevision;
  if (!persisted) {
    try { if (attempt === undefined || attempt === interactiveAttempt) {
      await api.post('/auth/logout');
    } } catch {
      // best effort — the session is being torn down locally regardless
    }
    await clearLocalSession(installedRevision, attempt);
    throw new ApiError('Refresh token could not be persisted to secure storage.', {
      code: SESSION_PERSIST_FAILED,
    });
  }
  // /users/me is authoritative for identity/session state; fall back to the
  // auth-response user only if that follow-up read is briefly unavailable.
  try {
    const currentUser = await fetchCurrentUser();
    if (attempt !== undefined && attempt !== interactiveAttempt) throw supersededAuth();
    if (installedRevision !== localSessionRevision) throw supersededAuth();
    return currentUser;
  } catch (err) {
    // The auth response remains server-authoritative enough for a temporary
    // transport/5xx outage. A definitive client/auth rejection is different:
    // the shared client may already have cleared the rejected session, so
    // returning data.user would create an authenticated UI with no live tokens.
    if (err instanceof ApiError && (err.isNetworkError || err.status >= 500)) {
      if (attempt !== undefined && attempt !== interactiveAttempt || installedRevision !== localSessionRevision) throw supersededAuth();
      return data.user;
    }
    await clearLocalSession(installedRevision, attempt);
    throw err;
  }
}

async function acceptPrimaryResponse(data, attempt) {
  if (attempt !== interactiveAttempt) throw supersededAuth();
  if (data?.mfaRequired === true) {
    // expiresAt is only checked for shape: comparing the server's absolute time with the device clock
    // would lock out phones whose clock is skewed. The server owns real expiry (MFA_CHALLENGE_EXPIRED);
    // the local countdown is a UX aid, the contract's fixed 5-minute lifetime measured from receipt.
    const serverExpiry = typeof data.expiresAt === 'string' ? Date.parse(data.expiresAt) : NaN;
    if (typeof data.challengeId !== 'string' || !data.challengeId || data.challengeId.length > 194 ||
        !Number.isFinite(serverExpiry) ||
        data.accessToken !== undefined || data.refreshToken !== undefined || data.user !== undefined) {
      throw new ApiError('Authentication challenge is invalid.', { code: 'MFA_CHALLENGE_INVALID' });
    }
    const localExpiresAt = new Date(Date.now() + MFA_CHALLENGE_LIFETIME_MS).toISOString();
    await runTokenMutation(async () => {
      if (attempt !== interactiveAttempt) throw supersededAuth();
      await tokenStore.clearSession();
      localSessionRevision += 1;
      if (attempt !== interactiveAttempt) throw supersededAuth();
      pendingMfa = { challengeId: data.challengeId, expiresAt: localExpiresAt, attempt, revision: localSessionRevision, invalidProofs: 0 };
    });
    return { mfaRequired: true, expiresAt: localExpiresAt }; // Opaque token stays out of React/navigation state.
  }
  pendingMfa = null;
  return establishSession(data, attempt);
}

function invalidateMfaChallenge() {
  interactiveAttempt += 1;
  pendingMfa = null;
  mfaVerification = null;
}

export function cancelMfaChallenge() {
  const clearingVerification = pendingMfa && mfaVerification;
  const revision = localSessionRevision;
  invalidateMfaChallenge();
  return clearingVerification ? clearLocalSession(revision, interactiveAttempt) : Promise.resolve();
}

export function getPendingMfaChallenge() {
  // `exhausted` is derived from the pending object, so it is cleared atomically with the challenge.
  return pendingMfa ? { mfaRequired: true, expiresAt: pendingMfa.expiresAt,
    exhausted: pendingMfa.invalidProofs >= MFA_MAX_PROOF_ATTEMPTS } : null;
}

export async function verifyMfaChallenge({ factor, code }) {
  const pending = pendingMfa;
  if (!pending || Date.parse(pending.expiresAt) <= Date.now()) {
    await cancelMfaChallenge();
    throw new ApiError('Restart sign-in.', { code: 'MFA_CHALLENGE_EXPIRED', status: 410 });
  }
  // The server exhausts a challenge on its fifth invalid proof, so no further request can succeed.
  if (pending.invalidProofs >= MFA_MAX_PROOF_ATTEMPTS) throw new ApiError('Challenge attempts are exhausted.', { code: 'MFA_ATTEMPTS_EXHAUSTED' });
  if (mfaVerification) throw new ApiError('Verification is already running.', { code: 'MFA_IN_PROGRESS', status: 409 });
  const operation = {};
  mfaVerification = operation;
  try {
    const data = await api.post('/auth/mfa/challenges/verify', { auth: false,
      body: { challengeId: pending.challengeId, factor, code } });
    if (pendingMfa !== pending || pending.attempt !== interactiveAttempt || pending.revision !== localSessionRevision) throw supersededAuth();
    if (data?.mfaRequired === true || data?.mfaAuthenticated !== true) throw new ApiError('Authentication response is invalid.', { code: 'AUTH_RESPONSE_INVALID' });
    const user = await establishSession(data, pending.attempt);
    if (pendingMfa !== pending || pending.attempt !== interactiveAttempt) throw supersededAuth();
    pendingMfa = null;
    return user;
  } catch (error) {
    if (pendingMfa === pending && error?.code === 'MFA_INVALID_PROOF') pending.invalidProofs += 1;
    if (pendingMfa === pending && (error?.isNetworkError || error?.status >= 500 ||
        ['MFA_CHALLENGE_INVALID', 'MFA_CHALLENGE_EXPIRED', 'MFA_STATE_CHANGED', 'AUTH_RESPONSE_INVALID',
      'MFA_FACTOR_REQUIRED', 'MFA_RECOVERY_REQUIRED', 'MFA_INVALID_REQUEST', 'ACCOUNT_NOT_AUTHORIZED'].includes(error?.code))) await cancelMfaChallenge();
    throw error;
  } finally { if (mfaVerification === operation) mfaVerification = null; }
}

export async function login({ email, password }) {
  const attempt = beginInteractiveAuthAttempt();
  const data = await api.post('/auth/login', {
    auth: false,
    body: { email, password },
  });
  return acceptPrimaryResponse(data, attempt);
}

// --- password reset request ------------------------------------------
//
//   POST /auth/forgot-password  body { email }
//        -> { passwordResetRequested: true }                  (public)
//
// Request step only: the backend mails the reset link and answers the SAME way
// whether or not an account exists, so the caller learns nothing about the
// address. Deliberately NOT part of the session paths — this issues no tokens,
// so it must not touch tokenStore, applyTokens, establishSession or
// endSession, and a signed-in caller's session is left exactly as it was.
// Completing the reset happens off-device via that emailed link.
export function forgotPassword(email) {
  return api.post('/auth/forgot-password', {
    auth: false,
    body: { email },
  });
}

// --- password reset completion ----------------------------------------
//
//   POST /auth/reset-password  body { token, newPassword }
//        -> { passwordReset: true }                          (public)
//
// The backend revokes EVERY session for the account on success. This device
// may or may not currently hold one of those sessions (the link is usually
// opened signed-out, but a stale link opened while still signed in is
// possible) — either way, clearLocalSession() below is called unconditionally
// afterward so the app can never keep appearing authenticated with
// server-revoked credentials. `auth: false`: the token itself is the
// credential, not the caller's session.
export function resetPassword({ token, newPassword }) {
  return api.post('/auth/reset-password', {
    auth: false,
    body: { token, newPassword },
  });
}

// Clears local token storage without calling /auth/logout — used after a
// password reset, where the server session (if any existed on this device)
// is already revoked by the reset itself, so hitting /auth/logout again would
// just be a pointless extra request against an already-dead session.
export function getLocalSessionRevision() {
  return localSessionRevision;
}

// A local discriminator only. The API still validates the signed token and session generation.
export function getLocalSessionId() {
  try {
    const token = tokenStore.getAccessToken();
    const parts = token?.split('.');
    if (parts?.length !== 3) return null;
    const payload = JSON.parse(fromBase64Url(parts[1]).toString('utf8'));
    return /^[0-9a-f]{24}$/i.test(payload.sessionId) ? payload.sessionId : null;
  } catch { return null; }
}

export function clearLocalSession(expectedRevision, expectedAttempt) {
  return runTokenMutation(async () => {
    if (expectedRevision !== undefined && expectedRevision !== localSessionRevision) {
      return false;
    }
    if (expectedAttempt !== undefined && expectedAttempt !== interactiveAttempt) return false;
    invalidateMfaChallenge();
    await tokenStore.clearSession();
    localSessionRevision += 1;
    return true;
  });
}

// --- email verification -------------------------------------------------
//
//   POST /auth/verify-email        body { token }    -> { emailVerified: true }
//   POST /auth/resend-verification body { email }     -> { verificationEmailRequested: true }
//
// Both are public and unauthenticated like forgot/reset-password: the token
// (or, for resend, the generic public response) carries no session identity.
// Neither touches tokenStore or the session — verifying an email changes no
// credential and the caller's session (if any) is left exactly as it was.
export function verifyEmail(token) {
  return api.post('/auth/verify-email', {
    auth: false,
    body: { token },
  });
}

export function resendVerification(email) {
  return api.post('/auth/resend-verification', {
    auth: false,
    body: { email },
  });
}

export function requestEmailChange({ newEmail, currentPassword }) {
  return api.post('/auth/email-change', { body: { newEmail, currentPassword } });
}

export function cancelEmailChange() {
  return api.post('/auth/email-change/cancel', { body: {} });
}

export function verifyEmailChange(token) {
  return api.post('/auth/email-change/verify', { auth: false, body: { token } });
}

// currentPassword is required by the backend for any account with a local
// password; Google-only accounts omit it.
export function deactivateAccount({ currentPassword } = {}) {
  return api.post('/auth/deactivate', {
    body: { confirmation: 'DEACTIVATE', ...(currentPassword ? { currentPassword } : {}) },
  });
}

// --- Google social login (B4.1 backend contract) ----------------------
//
// Two public, unauthenticated endpoints. The mobile app never sends a nonce,
// email, name, sub, role, status, audience, clientId, or userId — only the
// exact bodies below.
//
//   POST /auth/social/challenge  body { provider: 'google' }
//        -> { challengeId, nonce, expiresAt }
//   POST /auth/social/google     body { idToken, challengeId }
//        -> { user, accessToken, refreshToken }
//
// A 401 (AUTH_SOCIAL_CREDENTIAL_INVALID) from these `auth: false` calls does
// NOT trigger the WeCooked refresh+retry — the shared client only refreshes
// when `auth` is true (see client.js).

export function getSocialChallenge() {
  return api.post('/auth/social/challenge', {
    auth: false,
    body: { provider: 'google' },
  });
}

export async function googleLogin({ idToken, challengeId }, owningAttempt) {
  const attempt = owningAttempt ?? beginInteractiveAuthAttempt();
  if (attempt !== interactiveAttempt) throw supersededAuth();
  const data = await api.post('/auth/social/google', {
    auth: false,
    body: { idToken, challengeId },
  });
  // Reuse the exact same session-establishment path as password login/register.
  return acceptPrimaryResponse(data, attempt);
}

// --- Google account linking (B4.3A) ----------------------------------
//
// Account management for an ALREADY authenticated WeCooked user. Both calls go
// out with the normal bearer token (`auth` defaults to true), and neither
// touches the session:
//
//   POST /auth/social/challenge/link  body { provider: 'google' }
//        -> { challengeId, nonce, expiresAt }   (bound server-side to req.auth)
//   POST /auth/social/google/link     body { idToken, challengeId }
//        -> { user }                            (NO tokens in the response)
//
// The link challenge's owner is the authenticated backend principal — the app
// never sends, and could not choose, a userId.

export function getSocialLinkChallenge() {
  return api.post('/auth/social/challenge/link', {
    body: { provider: 'google' },
  });
}

/**
 * Attaches a Google identity to the current user and returns the updated
 * public user.
 *
 * Deliberately does NOT go through establishSession(): the backend issues no
 * tokens here and the caller's session must survive untouched, so this writes
 * neither the access token nor the refresh token and never clears the session.
 */
export async function linkGoogleAccount({ idToken, challengeId }) {
  const data = await api.post('/auth/social/google/link', {
    body: { idToken, challengeId },
  });
  return data.user;
}

export async function register({ name, email, password }) {
  // Registration issues NO session: the backend emails a verification link and
  // login refuses the account until it is used. Nothing touches tokenStore.
  const data = await api.post('/auth/register', {
    auth: false,
    body: { name, email, password },
  });
  if (data?.verificationRequired !== true) {
    throw new ApiError('Registration response is invalid.', { code: 'AUTH_RESPONSE_INVALID' });
  }
  return { verificationRequired: true, email };
}

// --- MFA enrollment (Security screen; contract 4.3) ----------------------
// The seed and the one-time recovery codes only ever pass through return values: never stored, logged,
// put in navigation params or copied. Callers keep them in component/context memory and drop them.

export async function startMfaEnrollment() {
  const data = await api.post('/auth/mfa/enrollment', { body: {} });
  if (typeof data?.enrollmentId !== 'string' || !data.enrollmentId ||
      typeof data.totp?.secret !== 'string' || !data.totp.secret) {
    throw new ApiError('Enrollment response is invalid.', { code: 'MFA_RESPONSE_INVALID' });
  }
  // The provisioning link lets the phone hand the key to an installed authenticator app.
  const uri = data.totp.provisioningUri;
  return {
    enrollmentId: data.enrollmentId,
    expiresAt: data.expiresAt,
    setupKey: data.totp.secret,
    ...(typeof uri === 'string' && uri.startsWith('otpauth://') ? { provisioningUri: uri } : {}),
  };
}

// Outcomes where the server may or may not have committed: the session is ended locally and a fresh
// login decides which factor state is real (contract: MFA_COMMIT_UNKNOWN -> fresh login, no replay).
const ENROLLMENT_UNCERTAIN_CODES = ['MFA_COMMIT_UNKNOWN', 'MFA_STATE_CHANGED'];

export async function confirmMfaEnrollment({ enrollmentId, code }) {
  let data;
  try {
    data = await api.post('/auth/mfa/enrollment/confirm', { body: { enrollmentId, code } });
  } catch (error) {
    if (error?.isNetworkError || error?.status >= 500 || ENROLLMENT_UNCERTAIN_CODES.includes(error?.code)) {
      await clearLocalSession();
    }
    throw error;
  }
  // The factor is active and this session is invalid on the server from the commit onward; mobile must
  // drop local credentials before any code is displayed, whether or not the body is usable.
  await clearLocalSession();
  const codes = data?.recoveryCodes;
  if (data?.enabled !== true || data.sessionInvalidated !== true || data.recoveryCodesDisplayRequired !== true ||
      !Array.isArray(codes) || codes.length !== 10 || !codes.every((value) => typeof value === 'string' && value)) {
    throw new ApiError('Enrollment response is invalid.', { code: 'MFA_RESPONSE_INVALID' });
  }
  return codes.slice();
}

// Turning two-factor off needs a live proof of the current factor (authenticator code or a recovery code)
// and a recent sign-in; the server rate-limits, audits and, on success, ends EVERY session including this
// one. Local credentials are dropped on success and on any outcome where the commit is uncertain.
export async function disableMfa({ type, code }) {
  let data;
  try {
    data = await api.del('/auth/mfa/factor', { body: { currentFactor: { type, code } } });
  } catch (error) {
    if (error?.isNetworkError || error?.status >= 500 || ENROLLMENT_UNCERTAIN_CODES.includes(error?.code)) {
      await clearLocalSession();
    }
    throw error;
  }
  await clearLocalSession();
  if (data?.enabled !== false) throw new ApiError('Response is invalid.', { code: 'MFA_RESPONSE_INVALID' });
}

// --- authenticated password change (Security screen) -------------------
//
//   POST /auth/change-password  body { currentPassword, newPassword }
//        -> { passwordChanged: true }
//
// Needs a valid access token (the shared client transparently refresh+retries
// once). The backend revokes EVERY session for this user on success — this
// device's tokens are dead the instant the response lands, so the caller must
// follow a success with AuthContext.signOut() rather than keep using the
// session. Deliberately not part of establishSession/endSession: it issues no
// tokens of its own.
export function changePassword({ currentPassword, newPassword }) {
  return api.post('/auth/change-password', {
    body: { currentPassword, newPassword },
  });
}

export async function logout() {
  const sessionRevision = getLocalSessionRevision();
  try {
    // Revokes just this session server-side. Needs a valid access token; the
    // shared client will transparently refresh+retry once if it has expired.
    await api.post('/auth/logout');
  } catch {
    // Best effort — local cleanup below must happen regardless of the result.
  }
  // Authoritative: local WeCooked session is now cleared. Provider-side (Google)
  // logout hygiene is not this module's concern — the React auth boundary
  // (AuthContext) triggers it best-effort, detached, after the state flip.
  return clearLocalSession(sessionRevision);
}

export async function logoutAll() {
  const sessionRevision = getLocalSessionRevision();
  try {
    await api.post('/auth/logout-all');
  } catch {
    // Best effort — see logout().
  }
  return clearLocalSession(sessionRevision);
}

// --- startup session restore ----------------------------------------

/**
 * Rebuilds the session from the persisted refresh token on app launch.
 * Returns the current user on success, or null (signed-out) otherwise.
 * On a definitive auth failure the stored token is cleared; on a transient
 * network failure it is left in place so a later attempt can succeed.
 */
export async function restoreSession() {
  const attempt = interactiveAttempt;
  const refreshToken = await tokenStore.getRefreshToken();
  if (!refreshToken) return null;

  const refreshed = await performRefresh();
  if (!refreshed || attempt !== interactiveAttempt) return null;
  const revision = localSessionRevision;

  try {
    const restored = await fetchCurrentUser();
    return attempt === interactiveAttempt && revision === localSessionRevision ? restored : null;
  } catch (err) {
    if (err instanceof ApiError && err.isNetworkError) {
      // Refresh succeeded and rotated; we just can't confirm identity right
      // now. Stay signed-out for this launch without discarding the token.
      return null;
    }
    await clearLocalSession(revision, attempt);
    return null;
  }
}
