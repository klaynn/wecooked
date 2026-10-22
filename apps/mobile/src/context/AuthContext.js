import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as authService from '../api/authService';
import * as googleAuthFlow from '../auth/googleAuthFlow';
import { runBeforePushLogout } from '../notifications/nativePushLifecycle';

const AuthContext = createContext(null);

// One-shot, non-sensitive notices shown on the guest screen a terminal MFA outcome returns to. They never
// say whether the account exists/has MFA, never carry challenge ids or server messages, and where the
// outcome is unknown they say so instead of claiming success or failure.
export const AUTH_NOTICES = {
  expired: 'Your sign-in timed out. Please sign in again.',
  staff_idle: 'You were signed out for security. Moderator and admin accounts sign out after 30 minutes of inactivity. Please sign in again.',
  restart: 'That sign-in could not be completed. Please sign in again.',
  uncertain: "We couldn't confirm your sign-in. Check your connection, then sign in again.",
  enrollment_uncertain: "We couldn't confirm whether two-factor was set up. Sign in again; if you're asked for a code, use your authenticator app.",
  enrollment_codes_unavailable: 'Two-factor sign-in may now be on, but your recovery codes could not be shown. Sign in with your authenticator app.',
};

function noticeForMfaFailure(error) {
  if (error?.code === 'AUTH_OPERATION_SUPERSEDED') return null;
  if (error?.code === 'MFA_CHALLENGE_EXPIRED') return 'expired';
  if (error?.isNetworkError || error?.status >= 500) return 'uncertain';
  return 'restart';
}

export function reconcileUser(prev, nextUser) {
  return prev && nextUser && prev.id === nextUser.id ? nextUser : prev;
}

export function AuthProvider({ children }) {
  const [status, setStatus] = useState('restoring');
  const [user, setUser] = useState(null);
  const [mfaChallenge, setMfaChallenge] = useState(null);
  const authAttemptRef = useRef(0);
  const [authNotice, setAuthNotice] = useState(null);
  const authNoticeRef = useRef(null);
  const userRoleRef = useRef(null);
  const [recoveryCodes, setRecoveryCodes] = useState(null); // Volatile: one-time codes, never persisted.
  const postNotice = useCallback((kind) => { authNoticeRef.current = kind; setAuthNotice(kind); }, []);
  const consumeAuthNotice = useCallback(() => {
    const kind = authNoticeRef.current;
    authNoticeRef.current = null; setAuthNotice(null);
    return kind;
  }, []);
  const [sessionIdentity, setSessionIdentity] = useState({
    ownerId: null,
    generation: 0,
    localSessionRevision: authService.getLocalSessionRevision(),
  });
  const mountedRef = useRef(true);
  const authStateRef = useRef({ ownerId: null, generation: 0 });

  const captureSession = useCallback(() => ({
    ownerId: authStateRef.current.ownerId,
    generation: authStateRef.current.generation,
    localSessionRevision: authService.getLocalSessionRevision(),
  }), []);

  const ownsAuthState = useCallback((session) => (
    session
    && authStateRef.current.ownerId === session.ownerId
    && authStateRef.current.generation === session.generation
  ), []);

  const ownsSession = useCallback((session) => (
    ownsAuthState(session)
    && authService.getLocalSessionRevision() === session.localSessionRevision
  ), [ownsAuthState]);

  const installAuthState = useCallback((nextUser, nextStatus) => {
    userRoleRef.current = nextUser?.role || null;
    if (nextStatus !== 'mfa_required') setMfaChallenge(null);
    if (nextStatus === 'authenticated') postNotice(null);
    if (nextStatus !== 'unauthenticated') setRecoveryCodes(null); // one-time codes never outlive the logged-out state
    const nextIdentity = {
      ownerId: nextUser?.id || null,
      generation: authStateRef.current.generation + 1,
      localSessionRevision: authService.getLocalSessionRevision(),
    };
    authStateRef.current = nextIdentity;
    setSessionIdentity(nextIdentity);
    setUser(nextUser);
    setStatus(nextStatus);
  }, [postNotice]);

  const cleanPushForSession = useCallback(async (session, options = {}) => {
    if (!ownsSession(session)) return false;
    let timeoutId;
    try {
      await Promise.race([
        runBeforePushLogout(options),
        new Promise((resolve) => { timeoutId = setTimeout(resolve, 1500); }),
      ]);
    } catch { /* Push cleanup is best effort and cannot block auth teardown. */ }
    finally { clearTimeout(timeoutId); }
    return ownsSession(session);
  }, [ownsSession]);

  useEffect(() => {
    mountedRef.current = true;
    authService.setOnSessionExpired(() => {
      if (!mountedRef.current) return;
      // Read the role before the state is cleared: staff sessions end after idle time, so say why.
      const wasStaff = userRoleRef.current === 'moderator' || userRoleRef.current === 'admin';
      authAttemptRef.current += 1;
      void runBeforePushLogout({ localOnly: true }).catch(() => {});
      installAuthState(null, 'unauthenticated');
      if (wasStaff) postNotice('staff_idle');
    });

    (async () => {
      const attempt = authAttemptRef.current;
      try {
        const restored = await authService.restoreSession();
        if (!mountedRef.current || attempt !== authAttemptRef.current) return;
        installAuthState(restored || null, restored ? 'authenticated' : 'unauthenticated');
      } catch {
        if (mountedRef.current && attempt === authAttemptRef.current) installAuthState(null, 'unauthenticated');
      }
    })();

    return () => {
      mountedRef.current = false;
      authAttemptRef.current += 1;
      void authService.cancelMfaChallenge().catch(() => {});
      authService.setOnSessionExpired(null);
    };
  }, [installAuthState]);

  const acceptLogin = useCallback((result, attempt) => {
    if (!mountedRef.current || attempt !== authAttemptRef.current) return;
    if (result?.mfaRequired === true) {
      setMfaChallenge({ expiresAt: result.expiresAt, exhausted: false });
      installAuthState(null, 'mfa_required');
    } else installAuthState(result, 'authenticated');
  }, [installAuthState]);

  const signIn = useCallback(async ({ email, password }) => {
    const attempt = ++authAttemptRef.current;
    postNotice(null);
    const nextUser = await authService.login({ email, password });
    acceptLogin(nextUser, attempt);
    return nextUser;
  }, [acceptLogin, postNotice]);

  const signInWithGoogle = useCallback(async () => {
    const attempt = ++authAttemptRef.current;
    postNotice(null);
    const nextUser = await googleAuthFlow.signInWithGoogle();
    acceptLogin(nextUser, attempt);
    return nextUser;
  }, [acceptLogin, postNotice]);

  // `reason: 'expired'` marks a deadline-driven cancel (timer/foreground); a user-initiated cancel
  // posts no notice because the user just chose to leave.
  const cancelMfa = useCallback(async (reason) => {
    const attempt = ++authAttemptRef.current;
    try { await authService.cancelMfaChallenge(); }
    finally {
      if (mountedRef.current && attempt === authAttemptRef.current) {
        if (reason === 'expired') postNotice('expired');
        installAuthState(null, 'unauthenticated');
      }
    }
  }, [installAuthState, postNotice]);

  const completeMfa = useCallback(async (proof) => {
    const attempt = authAttemptRef.current;
    try {
      const nextUser = await authService.verifyMfaChallenge(proof);
      acceptLogin(nextUser, attempt);
      return nextUser;
    } catch (error) {
      if (mountedRef.current && attempt === authAttemptRef.current) {
        const stillPending = authService.getPendingMfaChallenge();
        if (stillPending) {
          // Mirrors client-side attempt state (kept beside the pending challenge) so a remounted screen agrees.
          setMfaChallenge({ expiresAt: stillPending.expiresAt, exhausted: stillPending.exhausted });
        } else {
          // Terminal: the challenge is gone and this screen is about to unmount, so leave a one-shot notice.
          const kind = noticeForMfaFailure(error);
          if (kind) postNotice(kind);
          installAuthState(null, 'unauthenticated');
        }
      }
      throw error;
    }
  }, [acceptLogin, installAuthState, postNotice]);

  // Enrollment confirmation (contract 4.3): authService clears local credentials before anything is shown;
  // the one-time codes then live only in this state until acknowledged or dismissed.
  const confirmMfaEnrollment = useCallback(async (args) => {
    const revision = authService.getLocalSessionRevision();
    try {
      const codes = await authService.confirmMfaEnrollment(args);
      authAttemptRef.current += 1;
      void runBeforePushLogout({ localOnly: true }).catch(() => {});
      void googleAuthFlow.clearNativeState();
      if (mountedRef.current) { installAuthState(null, 'unauthenticated'); setRecoveryCodes(codes); }
    } catch (error) {
      if (mountedRef.current && authService.getLocalSessionRevision() !== revision) {
        authAttemptRef.current += 1;
        postNotice(error?.code === 'MFA_RESPONSE_INVALID' ? 'enrollment_codes_unavailable' : 'enrollment_uncertain');
        void runBeforePushLogout({ localOnly: true }).catch(() => {});
        installAuthState(null, 'unauthenticated');
      }
      throw error;
    }
  }, [installAuthState, postNotice]);

  // Turning two-factor off ends every session server-side, so a success (or an uncertain outcome) leaves
  // this device signed out; a plain rejection (wrong code, rate limit) leaves the session untouched.
  const disableMfa = useCallback(async (args) => {
    const revision = authService.getLocalSessionRevision();
    try {
      await authService.disableMfa(args);
      authAttemptRef.current += 1;
      void runBeforePushLogout({ localOnly: true }).catch(() => {});
      void googleAuthFlow.clearNativeState();
      if (mountedRef.current) installAuthState(null, 'unauthenticated');
    } catch (error) {
      if (mountedRef.current && authService.getLocalSessionRevision() !== revision) {
        authAttemptRef.current += 1;
        void runBeforePushLogout({ localOnly: true }).catch(() => {});
        installAuthState(null, 'unauthenticated');
      }
      throw error;
    }
  }, [installAuthState]);

  // Acknowledge and dismiss both discard the codes for good; the next screen is plain Login.
  const dismissRecoveryCodes = useCallback(() => { setRecoveryCodes(null); }, []);

  const signUp = useCallback(async ({ name, email, password }) => {
    postNotice(null);
    // No session is issued until the email is verified, so there is nothing to
    // accept: the caller shows the "check your inbox" state.
    return authService.register({ name, email, password });
  }, [postNotice]);

  const signOut = useCallback(async () => {
    const session = captureSession();
    const cleaned = await cleanPushForSession(session);
    if (!cleaned || !ownsSession(session)) return;
    const cleared = await authService.logout();
    if (cleared && mountedRef.current && ownsAuthState(session)) {
      installAuthState(null, 'unauthenticated');
      void googleAuthFlow.clearNativeState();
    }
  }, [captureSession, cleanPushForSession, installAuthState, ownsAuthState, ownsSession]);

  const signOutEverywhere = useCallback(async () => {
    const session = captureSession();
    const cleaned = await cleanPushForSession(session);
    if (!cleaned || !ownsSession(session)) return;
    const cleared = await authService.logoutAll();
    if (cleared && mountedRef.current && ownsAuthState(session)) {
      installAuthState(null, 'unauthenticated');
      void googleAuthFlow.clearNativeState();
    }
  }, [captureSession, cleanPushForSession, installAuthState, ownsAuthState, ownsSession]);

  const refreshUser = useCallback(async () => {
    const nextUser = await authService.fetchCurrentUser();
    if (mountedRef.current) setUser((prev) => reconcileUser(prev, nextUser));
    return nextUser;
  }, []);

  const endLocalSession = useCallback(async (
    session = captureSession(),
    { cleanPush = true } = {}
  ) => {
    if (!ownsSession(session)) return false;
    if (cleanPush && !(await cleanPushForSession(session, { localOnly: true }))) return false;
    const cleared = await authService.clearLocalSession(session.localSessionRevision);
    if (!cleared || !mountedRef.current || !ownsAuthState(session)) return false;
    installAuthState(null, 'unauthenticated');
    return true;
  }, [captureSession, cleanPushForSession, installAuthState, ownsAuthState, ownsSession]);

  const verifyEmailChange = useCallback(async (token) => {
    const session = captureSession();
    const cleaned = await cleanPushForSession(session);
    if (!cleaned || !ownsSession(session)) {
      throw new Error('Authentication session changed during email verification.');
    }
    const result = await authService.verifyEmailChange(token);
    await endLocalSession(session, { cleanPush: false });
    return result;
  }, [captureSession, cleanPushForSession, endLocalSession, ownsSession]);

  const deactivate = useCallback(async ({ currentPassword } = {}) => {
    const session = captureSession();
    const cleaned = await cleanPushForSession(session);
    if (!cleaned || !ownsSession(session)) return;
    await authService.deactivateAccount({ currentPassword });
    if (await endLocalSession(session, { cleanPush: false })) {
      void googleAuthFlow.clearNativeState();
    }
  }, [captureSession, cleanPushForSession, endLocalSession, ownsSession]);

  const syncUser = useCallback((nextUser) => {
    if (!mountedRef.current) return;
    setUser((prev) => reconcileUser(prev, nextUser));
  }, []);

  const linkGoogle = useCallback(async () => {
    syncUser(await googleAuthFlow.linkGoogleAccount());
  }, [syncUser]);

  const value = {
    mfaChallenge,
    completeMfa,
    cancelMfa,
    authNotice,
    consumeAuthNotice,
    recoveryCodes,
    confirmMfaEnrollment,
    disableMfa,
    dismissRecoveryCodes,
    status,
    sessionIdentity,
    user,
    isReady: status !== 'restoring',
    isLoggedIn: status === 'authenticated',
    signIn,
    signInWithGoogle,
    signUp,
    signOut,
    signOutEverywhere,
    refreshUser,
    endLocalSession,
    captureSession,
    verifyEmailChange,
    deactivate,
    syncUser,
    linkGoogle,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth() must be called from inside an <AuthProvider>');
  return ctx;
}
