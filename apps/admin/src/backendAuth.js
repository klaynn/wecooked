// Backend local-auth session for the Staff Portal.
//
// This is the authoritative gate for the dashboard and for every WeCooked REST
// API call: register/login establishes the session, GET /api/v1/users/me keeps
// the current backend identity available, and /staff/me determines the portal
// destination. A client-supplied role is never sent or trusted.
//
// Token handling in this development slice (see
// docs/architecture/admin-api-integration.md — "temporary compromises"):
//   - access token: in memory only (module scope), never persisted.
//   - refresh token: kept in memory, and mirrored to sessionStorage so a page
//     reload can restore the session instead of forcing re-login. sessionStorage
//     (not localStorage) is per-tab and cleared when the tab closes. The
//     long-term target is an HttpOnly Secure refresh cookie — that is a later
//     auth-hardening task and is intentionally NOT implemented here.

import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, setAuthAdapter } from './apiClient.js';
import { registrationPayload } from './staffContracts.js';
import { isUncertainMfaOutcome } from './staffMfa.js';

const REFRESH_STORAGE_KEY = 'wecooked.admin.refreshToken';

let accessToken = null;
let refreshToken = null;
let refreshInFlight = null;
let sessionGeneration = 0;

// MFA challenge (SEC2). The opaque challenge id lives only in this module's
// memory: never in React state, storage or the URL. The server owns real expiry;
// the local deadline is the contract's fixed 5-minute lifetime from receipt.
const MFA_CHALLENGE_LIFETIME_MS = 5 * 60 * 1000;
const MFA_MAX_PROOF_ATTEMPTS = 5;
// Binds the MFA protocol family only; it grants no role or capability.
const ADMIN_CLIENT_HEADERS = Object.freeze({ 'X-WeCooked-Client': 'admin' });
const MFA_TERMINAL_CODES = new Set([
  'MFA_CHALLENGE_INVALID', 'MFA_CHALLENGE_EXPIRED', 'MFA_STATE_CHANGED', 'MFA_INVALID_REQUEST',
  'MFA_COMMIT_UNKNOWN', 'AUTH_RESPONSE_INVALID', 'ACCOUNT_NOT_AUTHORIZED',
]);
let pendingMfa = null;
let mfaVerifying = null;
// Set by the active useBackendAuth() hook so a hard session failure (refresh
// rejected) can flip the UI back to the sign-in screen.
let onSessionExpired = null;

function readStoredRefreshToken() {
  try {
    return window.sessionStorage.getItem(REFRESH_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function writeStoredRefreshToken(token) {
  try {
    if (token) window.sessionStorage.setItem(REFRESH_STORAGE_KEY, token);
    else window.sessionStorage.removeItem(REFRESH_STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode, disabled) — the session just won't
    // survive a reload. Not fatal.
  }
}

function setTokens(tokens) {
  accessToken = tokens?.accessToken || null;
  refreshToken = tokens?.refreshToken || null;
  writeStoredRefreshToken(refreshToken);
}

function clearTokens() {
  sessionGeneration += 1;
  accessToken = null;
  refreshToken = null;
  writeStoredRefreshToken(null);
}

// Single-flight refresh. The backend ROTATES the refresh token, so two
// concurrent 401s must not both POST /auth/refresh — the second would present
// an already-consumed token and fail, tearing down an otherwise-valid session.
// `refreshInFlight` is checked and set synchronously (no `await` between the
// check and the assignment), so concurrent callers deterministically share the
// one in-flight promise; whoever wins starts it, everyone else awaits it and
// then retries with the freshly-set access token. Resolves true on success,
// false on failure (which clears the session exactly once).
async function performRefresh() {
  if (!refreshInFlight) {
    const current = refreshToken || readStoredRefreshToken();
    if (!current) return false;
    const generationAtStart = sessionGeneration;

    refreshInFlight = (async () => {
      try {
        const data = await api.post('/auth/refresh', {
          auth: false,
          body: { refreshToken: current },
        });
        // A password change/logout may have discarded the session while this
        // refresh was in flight. Never resurrect its now-revoked credentials.
        if (generationAtStart !== sessionGeneration) return false;
        setTokens(data);
        return true;
      } catch {
        clearTokens();
        if (onSessionExpired) onSessionExpired();
        return false;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

setAuthAdapter({
  getAccessToken: () => accessToken,
  refreshAccessToken: performRefresh,
});

// An enrolled account answers primary login with 202 { mfaRequired, challengeId,
// expiresAt } and no credentials. Anything else is a normal session response.
function validSessionResponse(data) {
  return Boolean(data) && data.mfaRequired !== true
    && typeof data.accessToken === 'string' && data.accessToken.length > 0
    && typeof data.refreshToken === 'string' && data.refreshToken.length > 0
    && Boolean(data.user) && typeof data.user === 'object';
}

function acceptPrimaryLoginResponse(data) {
  if (data?.mfaRequired === true) {
    const serverExpiry = typeof data.expiresAt === 'string' ? Date.parse(data.expiresAt) : NaN;
    if (typeof data.challengeId !== 'string' || !data.challengeId || data.challengeId.length > 194
      || !Number.isFinite(serverExpiry)
      || data.accessToken !== undefined || data.refreshToken !== undefined || data.user !== undefined) {
      pendingMfa = null;
      throw new ApiError('Authentication challenge is invalid.', { code: 'MFA_CHALLENGE_INVALID' });
    }
    clearTokens();
    pendingMfa = {
      challengeId: data.challengeId,
      expiresAt: new Date(Date.now() + MFA_CHALLENGE_LIFETIME_MS).toISOString(),
      invalidProofs: 0,
    };
    return { mfaRequired: true, expiresAt: pendingMfa.expiresAt };
  }
  if (!validSessionResponse(data)) {
    pendingMfa = null;
    throw new ApiError('Authentication response is invalid.', { code: 'AUTH_RESPONSE_INVALID' });
  }
  pendingMfa = null;
  setTokens(data);
  return data.user;
}

export function getPendingMfaChallenge() {
  return pendingMfa
    ? { mfaRequired: true, expiresAt: pendingMfa.expiresAt, exhausted: pendingMfa.invalidProofs >= MFA_MAX_PROOF_ATTEMPTS }
    : null;
}

export function cancelMfaChallenge() {
  pendingMfa = null;
  mfaVerifying = null;
}

export async function verifyMfaChallenge({ factor, code }) {
  const pending = pendingMfa;
  if (!pending || Date.parse(pending.expiresAt) <= Date.now()) {
    cancelMfaChallenge();
    throw new ApiError('Your sign-in challenge expired. Sign in again.', { code: 'MFA_CHALLENGE_EXPIRED', status: 410 });
  }
  // The server exhausts a challenge on its fifth invalid proof.
  if (pending.invalidProofs >= MFA_MAX_PROOF_ATTEMPTS) {
    throw new ApiError('Too many incorrect codes. Sign in again.', { code: 'MFA_ATTEMPTS_EXHAUSTED' });
  }
  if (mfaVerifying) throw new ApiError('Verification is already running.', { code: 'MFA_IN_PROGRESS', status: 409 });
  const operation = {};
  mfaVerifying = operation;
  try {
    const data = await api.post('/auth/mfa/challenges/verify', {
      auth: false,
      headers: ADMIN_CLIENT_HEADERS,
      body: { challengeId: pending.challengeId, factor, code },
    });
    if (pendingMfa !== pending) throw new ApiError('Sign-in was cancelled.', { code: 'MFA_CHALLENGE_INVALID' });
    if (data?.mfaAuthenticated !== true || !validSessionResponse(data)) {
      throw new ApiError('Authentication response is invalid.', { code: 'AUTH_RESPONSE_INVALID' });
    }
    setTokens(data);
    pendingMfa = null;
    return data.user;
  } catch (error) {
    if (pendingMfa === pending) {
      if (error?.code === 'MFA_INVALID_PROOF') pending.invalidProofs += 1;
      else if (error?.isNetworkError || error?.status >= 500 || MFA_TERMINAL_CODES.has(error?.code)) {
        // Unknown commit outcomes and server errors never resubmit the same proof.
        pendingMfa = null;
      }
    }
    throw error;
  } finally {
    if (mfaVerifying === operation) mfaVerifying = null;
  }
}

// --- MFA enrollment (Settings / required-setup screen) ---------------------
// The setup key and the one-time recovery codes only ever pass through return values:
// never stored, logged, put in a URL or kept in module state.

export async function startMfaEnrollment() {
  const data = await api.post('/auth/mfa/enrollment', { body: {} });
  if (typeof data?.enrollmentId !== 'string' || !data.enrollmentId
    || typeof data.totp?.secret !== 'string' || !data.totp.secret) {
    throw new ApiError('Enrollment response is invalid.', { code: 'MFA_RESPONSE_INVALID' });
  }
  return { enrollmentId: data.enrollmentId, expiresAt: data.expiresAt, setupKey: data.totp.secret };
}

export async function confirmMfaEnrollmentRequest({ enrollmentId, code }) {
  let data;
  try {
    data = await api.post('/auth/mfa/enrollment/confirm', { body: { enrollmentId, code } });
  } catch (error) {
    // The server may or may not have committed: drop the local session and let a fresh
    // sign-in decide which factor state is real.
    if (isUncertainMfaOutcome(error)) clearTokens();
    throw error;
  }
  // The factor is active and this session is invalid on the server from the commit
  // onward, so local credentials go before any code is displayed.
  clearTokens();
  const codes = data?.recoveryCodes;
  if (data?.enabled !== true || data.sessionInvalidated !== true || data.recoveryCodesDisplayRequired !== true
    || !Array.isArray(codes) || codes.length !== 10 || !codes.every((value) => typeof value === 'string' && value)) {
    throw new ApiError('Enrollment response is invalid.', { code: 'MFA_RESPONSE_INVALID' });
  }
  return codes.slice();
}

async function loginRequest(email, password) {
  const data = await api.post('/auth/login', {
    auth: false,
    headers: ADMIN_CLIENT_HEADERS,
    body: { email, password },
  });
  return acceptPrimaryLoginResponse(data);
}

async function registerRequest(details) {
  // Registration issues no session: the account must verify its email first,
  // then sign in. Nothing is stored here.
  const data = await api.post('/auth/register', {
    auth: false,
    body: registrationPayload(details),
  });
  return { verificationRequired: data?.verificationRequired === true };
}

async function logoutRequest() {
  try {
    await api.post('/auth/logout');
  } catch {
    // Best effort — the session is being discarded client-side regardless.
  }
  clearTokens();
}

function fetchCurrentUser() {
  return api.get('/users/me').then((data) => data.user);
}

// Rebuild a session from a persisted refresh token after a page reload.
async function restoreSession() {
  if (!readStoredRefreshToken()) return null;
  const refreshed = await performRefresh();
  if (!refreshed) return null;
  try {
    return await fetchCurrentUser();
  } catch {
    clearTokens();
    return null;
  }
}

/**
 * The one backend-auth entry point for React. Exposes:
 *   status: "checking" | "anonymous" | "authenticated"
 *   user:   backend user object (id, name, email, role, status, ...) | null
 *   login / logout / clearSession / refreshUser
 */
export function useBackendAuth() {
  const [status, setStatus] = useState('checking');
  const [user, setUser] = useState(null);
  // One-time recovery codes, held in memory only until the user acknowledges them.
  const [recoveryCodes, setRecoveryCodes] = useState(null);

  useEffect(() => {
    let cancelled = false;

    onSessionExpired = () => {
      if (cancelled) return;
      setUser(null);
      setStatus('anonymous');
    };

    (async () => {
      const restored = await restoreSession();
      if (cancelled) return;
      if (restored) {
        setUser(restored);
        setStatus('authenticated');
      } else {
        setUser(null);
        setStatus('anonymous');
      }
    })();

    return () => {
      cancelled = true;
      onSessionExpired = null;
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const userFromLogin = await loginRequest(email, password);
    // Enrolled accounts continue through the MFA challenge; no session exists yet.
    if (userFromLogin?.mfaRequired === true) return userFromLogin;
    // Derive admin access from a fresh backend read rather than only the login
    // response body.
    let currentUser = userFromLogin;
    try {
      currentUser = await fetchCurrentUser();
    } catch {
      // Keep the login-response user if /users/me is briefly unavailable.
    }
    setUser(currentUser);
    setStatus('authenticated');
    return currentUser;
  }, []);

  const completeMfa = useCallback(async ({ factor, code }) => {
    const verifiedUser = await verifyMfaChallenge({ factor, code });
    let currentUser = verifiedUser;
    try {
      currentUser = await fetchCurrentUser();
    } catch {
      // Keep the verification-response user if /users/me is briefly unavailable.
    }
    setUser(currentUser);
    setStatus('authenticated');
    return currentUser;
  }, []);

  const register = useCallback(async (details) => {
    return registerRequest(details);
  }, []);

  const logout = useCallback(async () => {
    await logoutRequest();
    setUser(null);
    setStatus('anonymous');
  }, []);

  // Used after a successful credential change. The backend has already
  // revoked every session, so making a logout or refresh request here would
  // only replay a dead credential. Discard both in-memory tokens and the
  // sessionStorage refresh token synchronously, then return to sign-in.
  const clearSession = useCallback(() => {
    clearTokens();
    setUser(null);
    setStatus('anonymous');
  }, []);

  const refreshUser = useCallback(async () => {
    const fresh = await fetchCurrentUser();
    setUser(fresh);
    return fresh;
  }, []);

  const startMfa = useCallback(() => startMfaEnrollment(), []);

  // Turning a factor on invalidates this session on the server, so success returns the
  // user to sign-in and surfaces the recovery codes exactly once.
  const confirmMfa = useCallback(async ({ enrollmentId, code }) => {
    try {
      const codes = await confirmMfaEnrollmentRequest({ enrollmentId, code });
      setUser(null);
      setStatus('anonymous');
      setRecoveryCodes(codes);
    } catch (error) {
      if (isUncertainMfaOutcome(error)) { setUser(null); setStatus('anonymous'); }
      throw error;
    }
  }, []);

  const dismissRecoveryCodes = useCallback(() => setRecoveryCodes(null), []);

  return {
    status, user, login, completeMfa, register, logout, clearSession, refreshUser,
    startMfa, confirmMfa, recoveryCodes, dismissRecoveryCodes,
  };
}

// Test seam only: exposes the pure response handler without a network call.
export const __test = { acceptPrimaryLoginResponse };
