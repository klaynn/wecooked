import React from 'react';

jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => ({ children, ...props }) => React.createElement(name, props, children);
  return { View: host('View'), Text: host('Text'), TextInput: host('TextInput'), Pressable: host('Pressable'),
    StyleSheet: { create: (value) => value, flatten: (value) => value },
    Platform: { OS: 'ios', select: (value) => value.ios ?? value.default },
    AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
    BackHandler: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
  };
});
jest.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(message, options = {}) { super(message); Object.assign(this, { status: 0, code: 'UNKNOWN' }, options); }
    get isNetworkError() { return this.kind === 'network'; }
  }
  return { api: { post: jest.fn(), get: jest.fn() }, ApiError, setAuthAdapter: jest.fn() };
});
jest.mock('../src/api/tokenStore');
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('../src/auth/googleAuthFlow', () => ({ signInWithGoogle: jest.fn(), clearNativeState: jest.fn(), linkGoogleAccount: jest.fn() }));
jest.mock('../src/native/googleSignIn', () => ({ signIn: jest.fn(), isGoogleSignInAvailable: () => true }));
jest.mock('../src/notifications/nativePushLifecycle', () => ({ runBeforePushLogout: jest.fn(async () => {}) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: { cream: '#fff', ink: '#111', hairline: '#aaa', error: '#900' } }) }));

const { render, act, cleanup, fireEvent, waitFor } = require('@testing-library/react-native');
const { api, ApiError } = require('../src/api/client');
const store = require('../src/api/tokenStore');
const service = require('../src/api/authService');
const { AuthProvider, useAuth } = require('../src/context/AuthContext');
const MfaChallengeScreen = require('../src/screens/MfaChallengeScreen').default;
const google = require('../src/auth/googleAuthFlow');
const adapter = require('../src/api/client').setAuthAdapter.mock.calls[0][0];
const { BackHandler } = require('react-native');

const user = { id: 'synthetic-owner', name: 'Synthetic User' };
const credentials = { email: 'synthetic@example.com', password: 'synthetic-password' };
const pending = () => ({ mfaRequired: true, challengeId: 'synthetic-token~opaque', expiresAt: new Date(Date.now() + 300000).toISOString() });
const completed = { user, accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', mfaAuthenticated: true };
let currentAuth;
function Probe({ showScreen = false }) {
  currentAuth = useAuth();
  return showScreen && currentAuth.mfaChallenge ? <MfaChallengeScreen /> : null;
}
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
async function provider(showScreen = false) {
  const result = render(<AuthProvider><Probe showScreen={showScreen} /></AuthProvider>);
  await waitFor(() => expect(currentAuth.status).toBe('unauthenticated'));
  return result;
}
beforeEach(async () => {
  await service.clearLocalSession();
  jest.clearAllMocks();
  store.setRefreshToken.mockResolvedValue(true);
  store.clearSession.mockResolvedValue(undefined);
  store.getRefreshToken.mockResolvedValue(null);
  api.get.mockResolvedValue({ user });
});
afterEach(async () => { cleanup(); await service.cancelMfaChallenge(); });

test('password and Google202 keep opaque challenges out of storage and never establish an authenticated session', async () => {
  for (const login of [() => service.login(credentials), () => service.googleLogin({ idToken: 'synthetic-google', challengeId: 'synthetic-nonce-id' })]) {
    const response = pending(); api.post.mockResolvedValueOnce(response);
    const result = await login();
    expect(result).toEqual({ mfaRequired: true, expiresAt: expect.any(String) });
    expect(Math.abs(Date.parse(result.expiresAt) - (Date.now() + 300000))).toBeLessThan(5000);
    expect(service.getPendingMfaChallenge()).not.toHaveProperty('challengeId');
  }
  expect(store.setAccessToken).not.toHaveBeenCalled(); expect(store.setRefreshToken).not.toHaveBeenCalled();
  expect(api.get).not.toHaveBeenCalled(); expect(store.clearSession).toHaveBeenCalledTimes(2);
});

test('malformed or credential-bearing pending response is rejected without storing partial credentials', async () => {
  for (const bad of [{ ...pending(), accessToken: 'forbidden' }, { ...pending(), user },
    { ...pending(), expiresAt: 'invalid' }, { ...pending(), expiresAt: undefined }, { ...pending(), expiresAt: 1760000000000 }, { ...pending(), expiresAt: '' }]) {
    api.post.mockResolvedValueOnce(bad);
    await expect(service.login(credentials)).rejects.toMatchObject({ code: 'MFA_CHALLENGE_INVALID' });
  }
  expect(store.setRefreshToken).not.toHaveBeenCalled(); expect(store.setAccessToken).not.toHaveBeenCalled();
});

test('verified login alone establishes tokens and authoritative identity with exact unauthenticated proof request', async () => {
  const challenge = pending(); api.post.mockResolvedValueOnce(challenge).mockResolvedValueOnce(completed);
  await service.login(credentials);
  await expect(service.verifyMfaChallenge({ factor: 'recovery', code: 'synthetic-one-use-code' })).resolves.toEqual(user);
  expect(api.post).toHaveBeenLastCalledWith('/auth/mfa/challenges/verify', { auth: false,
    body: { challengeId: challenge.challengeId, factor: 'recovery', code: 'synthetic-one-use-code' } });
  expect(store.setRefreshToken).toHaveBeenCalledWith('synthetic-refresh');
  expect(api.get).toHaveBeenCalledWith('/users/me'); expect(service.getPendingMfaChallenge()).toBeNull();
});

test('invalid proof retains the pending challenge, duplicate verification is blocked without a second request', async () => {
  api.post.mockResolvedValueOnce(pending()); await service.login(credentials);
  api.post.mockRejectedValueOnce(new ApiError('private backend payload', { code: 'MFA_INVALID_PROOF', status: 401 }));
  await expect(service.verifyMfaChallenge({ factor: 'totp', code: '000000' })).rejects.toMatchObject({ code: 'MFA_INVALID_PROOF' });
  expect(service.getPendingMfaChallenge()).not.toBeNull();
  const response = deferred(); api.post.mockReturnValueOnce(response.promise);
  const first = service.verifyMfaChallenge({ factor: 'totp', code: '123456' });
  await expect(service.verifyMfaChallenge({ factor: 'totp', code: '123456' })).rejects.toMatchObject({ code: 'MFA_IN_PROGRESS' });
  response.resolve(completed); await first;
  expect(api.post).toHaveBeenCalledTimes(3);
});

test('network loss or unknown commit abandons challenge and never automatically retries proof', async () => {
  for (const error of [new ApiError('private-network', { kind: 'network' }), new ApiError('private-commit', { code: 'MFA_COMMIT_UNKNOWN', status: 503 })]) {
    api.post.mockResolvedValueOnce(pending()).mockRejectedValueOnce(error);
    await service.login(credentials);
    await expect(service.verifyMfaChallenge({ factor: 'totp', code: '123456' })).rejects.toBe(error);
    expect(service.getPendingMfaChallenge()).toBeNull();
  }
  expect(api.post).toHaveBeenCalledTimes(4); expect(store.setRefreshToken).not.toHaveBeenCalled();
});

test('cancellation and a newer account login prevent late old proof from installing credentials', async () => {
  api.post.mockResolvedValueOnce(pending()); await service.login(credentials);
  const old = deferred(); api.post.mockReturnValueOnce(old.promise);
  const verification = service.verifyMfaChallenge({ factor: 'totp', code: '123456' }).catch((error) => error);
  await service.cancelMfaChallenge();
  const newUser = { id: 'new-owner' };
  api.post.mockResolvedValueOnce({ ...completed, user: newUser, refreshToken: 'new-refresh' }); api.get.mockResolvedValueOnce({ user: newUser });
  await service.login(credentials);
  old.resolve(completed);
  expect(await verification).toMatchObject({ code: 'AUTH_OPERATION_SUPERSEDED' });
  expect(store.setRefreshToken).toHaveBeenCalledTimes(1); expect(store.setRefreshToken).toHaveBeenCalledWith('new-refresh');
});

test('cancel during secure-storage write clears tentative credentials before releasing the token-mutation queue', async () => {
  api.post.mockResolvedValueOnce(pending()).mockResolvedValueOnce(completed); await service.login(credentials);
  let stored = null; const writing = deferred();
  store.setRefreshToken.mockImplementationOnce(async (value) => { await writing.promise; stored = value; return true; });
  store.clearSession.mockImplementation(async () => { stored = null; });
  const verification = service.verifyMfaChallenge({ factor: 'totp', code: '123456' }).catch((error) => error);
  await waitFor(() => expect(store.setRefreshToken).toHaveBeenCalledTimes(1));
  const cancellation = service.cancelMfaChallenge(); writing.resolve(true);
  expect(await verification).toMatchObject({ code: 'AUTH_OPERATION_SUPERSEDED' });
  // The tentative token must already be gone when the verifier settles, before cancel's own queued clear runs.
  expect(stored).toBeNull(); await cancellation; expect(stored).toBeNull();
  expect(api.get).not.toHaveBeenCalled();
});

test('late identity failure from cancelled MFA cannot clear a newer login session', async () => {
  api.post.mockResolvedValueOnce(pending()).mockResolvedValueOnce(completed); await service.login(credentials);
  const oldIdentity = deferred(); api.get.mockReturnValueOnce(oldIdentity.promise);
  const verifying = service.verifyMfaChallenge({ factor: 'totp', code: '123456' }).catch((error) => error);
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
  await service.cancelMfaChallenge();
  api.post.mockResolvedValueOnce({ ...completed, user: { id: 'new-owner' }, refreshToken: 'new-owner-refresh' });
  api.get.mockResolvedValueOnce({ user: { id: 'new-owner' } });
  await service.login(credentials);
  const clears = store.clearSession.mock.calls.length;
  oldIdentity.resolve(Promise.reject(new ApiError('old revoked session', { code: 'AUTH_SESSION_CHANGED', status: 401 })));
  await verifying;
  expect(store.clearSession).toHaveBeenCalledTimes(clears);
  expect(store.setRefreshToken).toHaveBeenLastCalledWith('new-owner-refresh');
});

test('cancellation while old tokens are clearing cannot resurrect a superseded challenge', async () => {
  const clearing = deferred(); store.clearSession.mockReturnValueOnce(clearing.promise);
  api.post.mockResolvedValueOnce(pending());
  const login = service.login(credentials).catch((error) => error);
  await waitFor(() => expect(store.clearSession).toHaveBeenCalledTimes(1));
  await service.cancelMfaChallenge(); clearing.resolve();
  expect(await login).toMatchObject({ code: 'AUTH_OPERATION_SUPERSEDED' });
  expect(service.getPendingMfaChallenge()).toBeNull();
});

test('older native Google attempt cannot exchange or replace a newer password login', async () => {
  const realGoogle = jest.requireActual('../src/auth/googleAuthFlow');
  const native = require('../src/native/googleSignIn');
  const nativeResponse = deferred(); native.signIn.mockReturnValueOnce(nativeResponse.promise);
  api.post.mockResolvedValueOnce({ challengeId: 'social-nonce', nonce: 'a'.repeat(43) });
  const oldGoogle = realGoogle.signInWithGoogle().catch((error) => error);
  await waitFor(() => expect(native.signIn).toHaveBeenCalledTimes(1));
  api.post.mockResolvedValueOnce(completed); await service.login(credentials);
  const requests = api.post.mock.calls.length;
  nativeResponse.resolve({ idToken: 'stale-google-id-token' });
  expect(await oldGoogle).toMatchObject({ code: 'GOOGLE_CANCELLED' });
  expect(api.post).toHaveBeenCalledTimes(requests);
  expect(store.setRefreshToken).toHaveBeenCalledTimes(1);
});

test('refresh persistence is serialized before entering pending MFA and cannot restore cleared credentials', async () => {
  let stored = 'old-refresh';
  store.getRefreshToken.mockImplementation(async () => stored);
  const writing = deferred();
  store.setRefreshToken.mockImplementationOnce(async (value) => { await writing.promise; stored = value; return true; });
  store.clearSession.mockImplementation(async () => { stored = null; });
  api.post.mockResolvedValueOnce({ accessToken: 'old-rotated-access', refreshToken: 'old-rotated-refresh' });
  const refresh = adapter.refreshAccessToken();
  await waitFor(() => expect(store.setRefreshToken).toHaveBeenCalledTimes(1));
  api.post.mockResolvedValueOnce(pending());
  let settled = false; const login = service.login(credentials).then((result) => { settled = true; return result; });
  await act(async () => { await Promise.resolve(); });
  expect(settled).toBe(false);
  writing.resolve(); await refresh; await login;
  expect(stored).toBeNull(); expect(service.getPendingMfaChallenge()).not.toBeNull();
  store.setRefreshToken.mockResolvedValue(true); store.clearSession.mockResolvedValue(undefined);
});

test('refresh callers share one backend request until secure persistence has finished', async () => {
  store.getRefreshToken.mockResolvedValue('single-flight-old-refresh');
  const writing = deferred(); store.setRefreshToken.mockReturnValueOnce(writing.promise);
  api.post.mockResolvedValueOnce({ accessToken: 'rotated', refreshToken: 'single-flight-new' });
  const first = adapter.refreshAccessToken();
  await waitFor(() => expect(store.setRefreshToken).toHaveBeenCalledTimes(1));
  const second = adapter.refreshAccessToken();
  await act(async () => { await Promise.resolve(); });
  expect(api.post).toHaveBeenCalledTimes(1);
  writing.resolve(true);
  await expect(first).resolves.toBe(true); await expect(second).resolves.toBe(true);
});

test('late refresh rejection cannot end or notify expiry for a newer login attempt', async () => {
  let stored = 'old-refresh';
  store.getRefreshToken.mockImplementation(async () => stored);
  store.setRefreshToken.mockImplementation(async (value) => { stored = value; return true; });
  store.clearSession.mockImplementation(async () => { stored = null; });
  const rejectedRefresh = deferred(); api.post.mockReturnValueOnce(rejectedRefresh.promise);
  const expired = jest.fn(); service.setOnSessionExpired(expired);
  const refresh = adapter.refreshAccessToken();
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  api.post.mockResolvedValueOnce({ ...completed, refreshToken: 'new-interactive-refresh' });
  await service.login(credentials);
  rejectedRefresh.resolve(Promise.reject(new ApiError('old revoked refresh', { status: 401 })));
  await expect(refresh).resolves.toBe(false);
  expect(stored).toBe('new-interactive-refresh'); expect(expired).not.toHaveBeenCalled();
  service.setOnSessionExpired(null);
  store.setRefreshToken.mockResolvedValue(true); store.clearSession.mockResolvedValue(undefined);
});

test('new login wins when cancellation cleanup was queued behind a still-persisting MFA attempt', async () => {
  api.post.mockResolvedValueOnce(pending()).mockResolvedValueOnce(completed); await service.login(credentials);
  const writing = deferred(); store.setRefreshToken.mockReturnValueOnce(writing.promise);
  const verifying = service.verifyMfaChallenge({ factor: 'totp', code: '123456' }).catch((error) => error);
  await waitFor(() => expect(store.setRefreshToken).toHaveBeenCalledTimes(1));
  const cancel = service.cancelMfaChallenge();
  api.post.mockResolvedValueOnce({ ...completed, refreshToken: 'newest-refresh' });
  const next = service.login(credentials);
  writing.resolve(true); await verifying; await cancel;
  await expect(next).resolves.toEqual(user);
  expect(store.setRefreshToken).toHaveBeenLastCalledWith('newest-refresh');
});

test('new login started during rejected-refresh storage cleanup is not expired or invalidated', async () => {
  store.getRefreshToken.mockResolvedValue('old-refresh');
  const clearing = deferred(); store.clearSession.mockReturnValueOnce(clearing.promise);
  api.post.mockRejectedValueOnce(new ApiError('old refresh rejected', { status: 401 }));
  const expired = jest.fn(); service.setOnSessionExpired(expired);
  const refresh = adapter.refreshAccessToken();
  await waitFor(() => expect(store.clearSession).toHaveBeenCalledTimes(1));
  api.post.mockResolvedValueOnce(completed);
  const login = service.login(credentials);
  clearing.resolve(); await refresh;
  await expect(login).resolves.toEqual(user); expect(expired).not.toHaveBeenCalled();
  service.setOnSessionExpired(null);
});

test('late restore identity rejection cannot erase a newer interactive session', async () => {
  let stored = 'restored-old-refresh';
  store.getRefreshToken.mockImplementation(async () => stored);
  store.setRefreshToken.mockImplementation(async (value) => { stored = value; return true; });
  store.clearSession.mockImplementation(async () => { stored = null; });
  api.post.mockResolvedValueOnce({ accessToken: 'restored-access', refreshToken: 'restored-rotated-refresh' });
  const identity = deferred(); api.get.mockReturnValueOnce(identity.promise);
  const restoring = service.restoreSession();
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
  api.post.mockResolvedValueOnce({ ...completed, refreshToken: 'latest-interactive-refresh' });
  api.get.mockResolvedValueOnce({ user }); await service.login(credentials);
  identity.resolve(Promise.reject(new ApiError('old restored identity rejected', { status: 401 })));
  await expect(restoring).resolves.toBeNull(); expect(stored).toBe('latest-interactive-refresh');
  store.setRefreshToken.mockResolvedValue(true); store.clearSession.mockResolvedValue(undefined);
});

test('AuthProvider pending state has no user/authenticated flag and only transitions after MFA success', async () => {
  await provider(); api.post.mockResolvedValueOnce(pending()).mockResolvedValueOnce(completed);
  await act(async () => { await currentAuth.signIn(credentials); });
  expect(currentAuth.status).toBe('mfa_required'); expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.user).toBeNull();
  expect(Object.keys(currentAuth.mfaChallenge)).toEqual(['expiresAt', 'exhausted']);
  await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }); });
  expect(currentAuth.isLoggedIn).toBe(true); expect(currentAuth.user).toEqual(user); expect(currentAuth.mfaChallenge).toBeNull();
});

test('Google context pending result stays unauthenticated and cancellation wins over late verify completion', async () => {
  await provider(); const challenge = pending();
  google.signInWithGoogle.mockImplementationOnce(() => { api.post.mockResolvedValueOnce(challenge); return service.googleLogin({ idToken: 'synthetic', challengeId: 'nonce' }); });
  await act(async () => { await currentAuth.signInWithGoogle(); });
  expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.status).toBe('mfa_required');
  const old = deferred(); api.post.mockReturnValueOnce(old.promise);
  let verification;
  await act(async () => { verification = currentAuth.completeMfa({ factor: 'totp', code: '123456' }).catch((error) => error); });
  await act(async () => { await currentAuth.cancelMfa(); });
  await act(async () => { old.resolve(completed); await verification; });
  expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.user).toBeNull();
  expect(store.setRefreshToken).not.toHaveBeenCalled();
});

test('challenge screen clears entered proof, offers recovery, uses safe errors and cancels through hardware back', async () => {
  const view = await provider(true); api.post.mockResolvedValueOnce(pending());
  await act(async () => { await currentAuth.signIn(credentials); });
  fireEvent.changeText(view.getByLabelText('Authenticator code'), '000000');
  api.post.mockRejectedValueOnce(new ApiError('secret-internal-message', { code: 'MFA_INVALID_PROOF', status: 401 }));
  await act(async () => { fireEvent.press(view.getByText('Verify code')); });
  expect(view.getByLabelText('Authenticator code').props.value).toBe('');
  expect(view.getByText('That code was not accepted. Enter a new code.')).toBeTruthy();
  expect(view.queryByText('secret-internal-message')).toBeNull();
  fireEvent.press(view.getByText('Use a recovery code'));
  expect(view.getByLabelText('Recovery code').props.secureTextEntry).toBe(true);
  const back = BackHandler.addEventListener.mock.calls.at(-1)[1];
  await act(async () => { expect(back()).toBe(true); });
  expect(currentAuth.status).toBe('unauthenticated'); expect(service.getPendingMfaChallenge()).toBeNull();
});

test('recovery-code submission sends the recovery factor, clears the entry before the request resolves and only then authenticates', async () => {
  const view = await provider(true); api.post.mockResolvedValueOnce(pending());
  await act(async () => { await currentAuth.signIn(credentials); });
  fireEvent.press(view.getByText('Use a recovery code'));
  const input = () => view.getByLabelText('Recovery code');
  expect(input().props.secureTextEntry).toBe(true); expect(input().props.maxLength).toBe(64);
  fireEvent.changeText(input(), '  A1B2C3D4E5F60718293A4B5C6D7E8F9012345678  ');
  const response = deferred(); api.post.mockReturnValueOnce(response.promise);
  await act(async () => { fireEvent.press(view.getByText('Verify code')); });
  expect(api.post).toHaveBeenLastCalledWith('/auth/mfa/challenges/verify', { auth: false,
    body: expect.objectContaining({ factor: 'recovery', code: 'A1B2C3D4E5F60718293A4B5C6D7E8F9012345678' }) });
  expect(input().props.value).toBe(''); expect(currentAuth.isLoggedIn).toBe(false);
  expect(store.setRefreshToken).not.toHaveBeenCalled();
  await act(async () => { response.resolve(completed); });
  expect(currentAuth.isLoggedIn).toBe(true); expect(currentAuth.user).toEqual(user); expect(currentAuth.mfaChallenge).toBeNull();
});

test('consumed or replayed recovery code shows only the generic rejection, keeps the challenge pending and issues no credentials', async () => {
  const view = await provider(true); api.post.mockResolvedValueOnce(pending());
  await act(async () => { await currentAuth.signIn(credentials); });
  fireEvent.press(view.getByText('Use a recovery code'));
  fireEvent.changeText(view.getByLabelText('Recovery code'), 'synthetic-used-code');
  api.post.mockRejectedValueOnce(new ApiError('recovery verifier already consumed', { code: 'MFA_INVALID_PROOF', status: 401 }));
  await act(async () => { fireEvent.press(view.getByText('Verify code')); });
  expect(view.getByText('That code was not accepted. Enter a new code.')).toBeTruthy();
  expect(view.queryByText(/consumed|verifier|synthetic-used-code/)).toBeNull();
  expect(view.getByLabelText('Recovery code').props.value).toBe('');
  expect(currentAuth.status).toBe('mfa_required'); expect(currentAuth.isLoggedIn).toBe(false);
  expect(service.getPendingMfaChallenge()).not.toBeNull();
  expect(store.setRefreshToken).not.toHaveBeenCalled(); expect(store.setAccessToken).not.toHaveBeenCalled();
  api.post.mockRejectedValueOnce(new ApiError('limit', { code: 'MFA_RATE_LIMITED', status: 429 }));
  fireEvent.changeText(view.getByLabelText('Recovery code'), 'synthetic-other-code');
  await act(async () => { fireEvent.press(view.getByText('Verify code')); });
  expect(view.getByText('Too many attempts. Sign in again later.')).toBeTruthy();
  expect(view.queryByText(/15 minutes/)).toBeNull();
});

test('navigator screenLayout shows the challenge instead of any logged-out screen only while a challenge is pending, then restores it on cancel', async () => {
  const { MfaScreenLayout } = require('../src/screens/MfaChallengeScreen');
  const { Text } = require('react-native');
  const view = render(<AuthProvider><Probe /><MfaScreenLayout><Text>guest-screen</Text></MfaScreenLayout></AuthProvider>);
  await waitFor(() => expect(currentAuth.status).toBe('unauthenticated'));
  expect(view.getByText('guest-screen')).toBeTruthy();
  api.post.mockResolvedValueOnce(pending());
  await act(async () => { await currentAuth.signIn(credentials); });
  expect(view.queryByText('guest-screen')).toBeNull(); expect(view.getByText('Verify your sign-in')).toBeTruthy();
  await act(async () => { await currentAuth.cancelMfa(); });
  expect(view.getByText('guest-screen')).toBeTruthy(); expect(view.queryByText('Verify your sign-in')).toBeNull();
  api.post.mockResolvedValueOnce(pending()).mockResolvedValueOnce(completed);
  await act(async () => { await currentAuth.signIn(credentials); });
  await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }); });
  expect(currentAuth.isLoggedIn).toBe(true); expect(view.getByText('guest-screen')).toBeTruthy();
});

test('device clock skew never rejects a well-formed challenge; the deadline is the fixed 5 minutes from receipt (server stays authoritative)', async () => {
  for (const offset of [-600000, 600000, 2 * 3600000, -2 * 3600000, 24 * 3600000, -30 * 24 * 3600000, -Date.now()]) {
    api.post.mockResolvedValueOnce({ ...pending(), expiresAt: new Date(Date.now() + offset).toISOString() });
    const result = await service.login(credentials);
    expect(result.mfaRequired).toBe(true);
    expect(Math.abs(Date.parse(result.expiresAt) - (Date.now() + 300000))).toBeLessThan(5000);
    expect(service.getPendingMfaChallenge()).not.toHaveProperty('challengeId');
  }
});

test.each(['MFA_FACTOR_REQUIRED', 'MFA_RECOVERY_REQUIRED', 'MFA_INVALID_REQUEST', 'ACCOUNT_NOT_AUTHORIZED', 'MFA_STATE_CHANGED'])(
  'terminal verify error %s abandons the challenge and returns the app to sign-in', async (code) => {
    await provider(); api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    api.post.mockRejectedValueOnce(new ApiError('terminal', { code, status: 400 }));
    await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }).catch(() => {}); });
    expect(service.getPendingMfaChallenge()).toBeNull(); expect(currentAuth.status).toBe('unauthenticated');
    expect(currentAuth.mfaChallenge).toBeNull(); expect(store.setRefreshToken).not.toHaveBeenCalled();
  });

test('invalid proof and temporary lock keep the challenge pending', async () => {
  await provider(); api.post.mockResolvedValueOnce(pending());
  await act(async () => { await currentAuth.signIn(credentials); });
  for (const code of ['MFA_INVALID_PROOF', 'MFA_TEMPORARILY_LOCKED']) {
    api.post.mockRejectedValueOnce(new ApiError('retry', { code, status: 401 }));
    await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }).catch(() => {}); });
    expect(currentAuth.status).toBe('mfa_required'); expect(service.getPendingMfaChallenge()).not.toBeNull();
  }
});

test('recovery code with internal whitespace is normalized before submission', async () => {
  const view = await provider(true); api.post.mockResolvedValueOnce(pending());
  await act(async () => { await currentAuth.signIn(credentials); });
  fireEvent.press(view.getByText('Use a recovery code'));
  fireEvent.changeText(view.getByLabelText('Recovery code'), ' ABCD 1234	EF56 ');
  api.post.mockResolvedValueOnce(completed);
  await act(async () => { fireEvent.press(view.getByText('Verify code')); });
  expect(api.post).toHaveBeenLastCalledWith('/auth/mfa/challenges/verify', { auth: false,
    body: expect.objectContaining({ factor: 'recovery', code: 'ABCD1234EF56' }) });
});

test('registration issues no session: it stays unauthenticated and stores no tokens until the email is verified', async () => {
  await provider(); api.post.mockResolvedValueOnce({ user: { id: 'u1' }, verificationRequired: true });
  let result;
  await act(async () => { result = await currentAuth.signUp({ name: 'Synthetic', ...credentials }); });
  expect(result).toEqual({ verificationRequired: true, email: credentials.email });
  expect(currentAuth.status).toBe('unauthenticated'); expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.user).toBeNull();
  expect(store.setRefreshToken).not.toHaveBeenCalled(); expect(store.setAccessToken).not.toHaveBeenCalled();
});

test('returning to the foreground after the deadline cancels the challenge; before the deadline it does not', async () => {
  const { AppState } = require('react-native');
  const view = await provider(true); api.post.mockResolvedValueOnce(pending());
  await act(async () => { await currentAuth.signIn(credentials); });
  const resume = AppState.addEventListener.mock.calls.at(-1)[1];
  await act(async () => { resume('active'); });
  expect(currentAuth.status).toBe('mfa_required'); expect(view.getByText('Verify your sign-in')).toBeTruthy();
  const real = Date.now; Date.now = () => real() + 301000;
  try { await act(async () => { resume('active'); }); } finally { Date.now = real; }
  expect(currentAuth.status).toBe('unauthenticated'); expect(service.getPendingMfaChallenge()).toBeNull();
});

test('RootNavigator wires MfaScreenLayout as the single navigator screenLayout without a third auth branch', () => {
  const source = require('fs').readFileSync(require('path').join(__dirname, '../src/navigation/RootNavigator.js'), 'utf8');
  expect(source).toMatch(/<Stack\.Navigator[^>]*screenLayout=\{MfaScreenLayout\}/);
  expect((source.match(/<Stack\.Navigator\b/g) || []).length).toBe(1);
  expect(source).toMatch(/const \{ isLoggedIn \} = useAuth\(\)/);
  expect(source).not.toMatch(/name="MfaChallenge"/);
});

test('MfaScreenLayout is hook-free so the navigator can call it as a plain function once per route', () => {
  // React Navigation invokes screenLayout inside the navigator render, not as a component. A hook here
  // changes the navigator hook count whenever the route count changes ("order of Hooks" error).
  const { MfaScreenLayout } = require('../src/screens/MfaChallengeScreen');
  expect(() => MfaScreenLayout({ children: null })).not.toThrow();
  const source = require('fs').readFileSync(require('path').join(__dirname, '../src/screens/MfaChallengeScreen.js'), 'utf8');
  const body = source.match(/export function MfaScreenLayout[\s\S]*?\n\}/)[0];
  expect(body).not.toMatch(/\buse[A-Z]/);
});

async function openChallengeScreen() {
  const view = await provider(true); api.post.mockResolvedValueOnce(pending());
  await act(async () => { await currentAuth.signIn(credentials); });
  return view;
}
async function submitTotp(view, error) {
  fireEvent.changeText(view.getByLabelText('Authenticator code'), '123456');
  api.post.mockRejectedValueOnce(error);
  await act(async () => { fireEvent.press(view.getByText('Verify code')); });
}

test.each([
  ['RATE_LIMIT_EXCEEDED', 429, 'Too many requests. Please wait a moment before trying again.'],
  ['VALIDATION_ERROR', 400, 'That code is not in the expected format. Check it and try again.'],
  ['UNEXPECTED_SERVER_CODE', 418, 'Sign-in could not be completed. Try again.'],
])('retained-challenge error %s shows matching retry guidance, never a restart instruction, and keeps the challenge', async (code, status, message) => {
  const view = await openChallengeScreen();
  await submitTotp(view, new ApiError('internal-detail', { code, status }));
  expect(view.getByText(message)).toBeTruthy();
  expect(view.queryByText(/start sign-in again|sign in again|internal-detail/i)).toBeNull();
  expect(currentAuth.status).toBe('mfa_required'); expect(service.getPendingMfaChallenge()).not.toBeNull();
  expect(store.setRefreshToken).not.toHaveBeenCalled();
});

test('fifth invalid proof exhausts the challenge on the server, so the screen says so and stops accepting proofs', async () => {
  const view = await openChallengeScreen();
  for (let i = 1; i <= 4; i += 1) {
    await submitTotp(view, new ApiError('bad', { code: 'MFA_INVALID_PROOF', status: 401 }));
    expect(view.getByText('That code was not accepted. Enter a new code.')).toBeTruthy();
  }
  await submitTotp(view, new ApiError('bad', { code: 'MFA_INVALID_PROOF', status: 401 }));
  expect(view.getByText('Too many incorrect codes. Cancel and sign in again.')).toBeTruthy();
  const calls = api.post.mock.calls.length;
  fireEvent.changeText(view.getByLabelText('Authenticator code'), '654321');
  await act(async () => { fireEvent.press(view.getByText('Verify code')); });
  expect(api.post.mock.calls.length).toBe(calls);
  await act(async () => { fireEvent.press(view.getByText('Cancel sign-in')); });
  expect(currentAuth.status).toBe('unauthenticated');
});

test.each([['MFA_TEMPORARILY_LOCKED', 423], ['MFA_RATE_LIMITED', 429]])(
  'lockout %s uses the fixed wording, promises no 15-minute wait and keeps the pending challenge unchanged', async (code, status) => {
    const view = await openChallengeScreen();
    const before = service.getPendingMfaChallenge();
    await submitTotp(view, new ApiError('lock', { code, status }));
    expect(view.getByText('Too many attempts. Sign in again later.')).toBeTruthy();
    expect(view.queryByText(/15|minutes|wait/i)).toBeNull();
    expect(service.getPendingMfaChallenge()).toEqual(before);
  });

describe('recovery-code normalization', () => {
  const CANON = 'A1B2C3D4E5F60718293A4B5C6D7E8F9012345678'; // 40 hex characters (0-9, A-F only)
  const groups = CANON.match(/.{4}/g);
  test('fixture is a valid 40-character hexadecimal code', () => {
    expect(CANON).toMatch(/^[0-9A-F]{40}$/); expect(groups).toHaveLength(10);
  });
  test.each([
    ['bare', CANON],
    ['fully hyphenated', groups.join('-')],
    ['partially hyphenated', 'A1B2-C3D4 E5F60718-293A 4B5C6D7E8F90-1234 5678'],
    ['space separated', groups.join(' ')],
    ['mixed whitespace and edges', '  ' + groups.slice(0, 5).join('\t') + '\n' + groups.slice(5).join('  ') + '  '],
  ])('%s recovery input submits the same canonical hyphen-free value', async (_label, typed) => {
    const view = await openChallengeScreen();
    fireEvent.press(view.getByText('Use a recovery code'));
    fireEvent.changeText(view.getByLabelText('Recovery code'), typed);
    api.post.mockResolvedValueOnce(completed);
    await act(async () => { fireEvent.press(view.getByText('Verify code')); });
    expect(api.post).toHaveBeenLastCalledWith('/auth/mfa/challenges/verify', { auth: false,
      body: expect.objectContaining({ factor: 'recovery', code: CANON }) });
    expect(currentAuth.isLoggedIn).toBe(true);
  });
  test('authenticator codes are only trimmed: hyphens and inner spaces are not normalized', async () => {
    const view = await openChallengeScreen();
    fireEvent.changeText(view.getByLabelText('Authenticator code'), ' 12-3 4 ');
    api.post.mockRejectedValueOnce(new ApiError('bad', { code: 'MFA_INVALID_PROOF', status: 401 }));
    await act(async () => { fireEvent.press(view.getByText('Verify code')); });
    expect(api.post).toHaveBeenLastCalledWith('/auth/mfa/challenges/verify', { auth: false,
      body: expect.objectContaining({ factor: 'totp', code: '12-3 4' }) });
  });
});

describe('terminal challenge outcomes leave a one-shot, non-sensitive notice for the guest screen', () => {
  const { AUTH_NOTICES } = require('../src/context/AuthContext');
  const terminal = [
    ['MFA_CHALLENGE_INVALID', { status: 401 }, 'restart'],
    ['MFA_STATE_CHANGED', { status: 409 }, 'restart'],
    ['MFA_CHALLENGE_EXPIRED', { status: 410 }, 'expired'],
    ['ACCOUNT_NOT_AUTHORIZED', { status: 403 }, 'restart'],
    ['MFA_COMMIT_UNKNOWN', { status: 503 }, 'uncertain'],
    ['INTERNAL_ERROR', { status: 500 }, 'uncertain'],
    ['NETWORK', { kind: 'network' }, 'uncertain'],
  ];
  test.each(terminal)('%s ends the challenge, returns to unauthenticated and posts the %s notice exactly once', async (code, extra, kind) => {
    await provider(); api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    expect(currentAuth.authNotice).toBeNull();
    api.post.mockRejectedValueOnce(new ApiError('server-internal-detail', { code, ...extra }));
    await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }).catch(() => {}); });
    expect(currentAuth.status).toBe('unauthenticated'); expect(currentAuth.isLoggedIn).toBe(false);
    expect(currentAuth.authNotice).toBe(kind);
    const text = AUTH_NOTICES[kind];
    expect(text).not.toMatch(/server-internal-detail|synthetic-token|challenge|account|MFA|locked|blocked|suspended/i);
    let first; let second;
    act(() => { first = currentAuth.consumeAuthNotice(); second = currentAuth.consumeAuthNotice(); });
    expect(first).toBe(kind); expect(second).toBeNull(); expect(currentAuth.authNotice).toBeNull();
  });

  test('uncertain wording claims neither success nor failure of the sign-in', () => {
    expect(AUTH_NOTICES.uncertain).toMatch(/confirm/);
    expect(AUTH_NOTICES.uncertain).not.toMatch(/signed in|successful|failed|incorrect|wrong/i);
    expect(AUTH_NOTICES.enrollment_uncertain).not.toMatch(/successful|failed/i);
  });

  test('deadline expiry (foreground after 5 minutes) posts the expired notice; a user cancel posts none', async () => {
    const { AppState } = require('react-native');
    const view = await provider(true); api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    const resume = AppState.addEventListener.mock.calls.at(-1)[1];
    const real = Date.now; Date.now = () => real() + 301000;
    try { await act(async () => { resume('active'); }); } finally { Date.now = real; }
    expect(currentAuth.status).toBe('unauthenticated'); expect(currentAuth.authNotice).toBe('expired');
    act(() => { currentAuth.consumeAuthNotice(); });
    api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    await act(async () => { fireEvent.press(view.getByText('Cancel sign-in')); });
    expect(currentAuth.status).toBe('unauthenticated'); expect(currentAuth.authNotice).toBeNull();
  });

  test('a still-open challenge posts nothing, and starting a new attempt retires an unconsumed notice', async () => {
    await provider(); api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    api.post.mockRejectedValueOnce(new ApiError('retry', { code: 'MFA_INVALID_PROOF', status: 401 }));
    await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }).catch(() => {}); });
    expect(currentAuth.authNotice).toBeNull();
    api.post.mockRejectedValueOnce(new ApiError('bad', { code: 'MFA_CHALLENGE_INVALID', status: 401 }));
    await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }).catch(() => {}); });
    expect(currentAuth.authNotice).toBe('restart');
    api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    expect(currentAuth.authNotice).toBeNull();
  });

  test('Login and Register consume the notice once, and only while focused', () => {
    const fs = require('fs'); const path = require('path');
    for (const name of ['LoginScreen', 'RegisterScreen']) {
      const source = fs.readFileSync(path.join(__dirname, '../src/screens', name + '.js'), 'utf8');
      expect(source).toMatch(/consumeAuthNotice\(\)/);
      expect(source).toMatch(/isFocused\?\.\(\) === false/);
      expect(source).toMatch(/AUTH_NOTICES\[kind\]/);
    }
  });
});

describe('fifth-invalid-proof state survives a challenge-screen remount', () => {
  const bad = () => new ApiError('bad', { code: 'MFA_INVALID_PROOF', status: 401 });
  const EXHAUSTED_TEXT = 'Too many incorrect codes. Cancel and sign in again.';
  test('remounted screen shows the same terminal feedback, sends nothing and cannot authenticate', async () => {
    const view = await openChallengeScreen();
    for (let i = 0; i < 5; i += 1) await submitTotp(view, bad());
    expect(view.getByText(EXHAUSTED_TEXT)).toBeTruthy();
    expect(service.getPendingMfaChallenge()).toMatchObject({ exhausted: true });
    view.rerender(<AuthProvider><Probe showScreen={false} /></AuthProvider>);
    expect(view.queryByText(EXHAUSTED_TEXT)).toBeNull();
    view.rerender(<AuthProvider><Probe showScreen /></AuthProvider>);
    expect(view.getByText(EXHAUSTED_TEXT)).toBeTruthy();
    const calls = api.post.mock.calls.length;
    fireEvent.changeText(view.getByLabelText('Authenticator code'), '654321');
    await act(async () => { fireEvent.press(view.getByText('Verify code')); });
    expect(api.post.mock.calls.length).toBe(calls);
    expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.status).toBe('mfa_required');
    expect(store.setRefreshToken).not.toHaveBeenCalled(); expect(store.setAccessToken).not.toHaveBeenCalled();
  });

  test('the service itself refuses a sixth proof without a request', async () => {
    await provider(); api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    for (let i = 0; i < 5; i += 1) {
      api.post.mockRejectedValueOnce(bad());
      await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }).catch(() => {}); });
    }
    expect(currentAuth.mfaChallenge).toMatchObject({ exhausted: true });
    const calls = api.post.mock.calls.length;
    await expect(service.verifyMfaChallenge({ factor: 'totp', code: '123456' })).rejects.toMatchObject({ code: 'MFA_ATTEMPTS_EXHAUSTED' });
    expect(api.post.mock.calls.length).toBe(calls); expect(currentAuth.isLoggedIn).toBe(false);
  });

  test('attempt state clears atomically with the challenge: a new sign-in starts at zero', async () => {
    await provider(); api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    for (let i = 0; i < 5; i += 1) {
      api.post.mockRejectedValueOnce(bad());
      await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }).catch(() => {}); });
    }
    await act(async () => { await currentAuth.cancelMfa(); });
    expect(service.getPendingMfaChallenge()).toBeNull(); expect(currentAuth.mfaChallenge).toBeNull();
    api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    expect(currentAuth.mfaChallenge).toMatchObject({ exhausted: false });
    expect(service.getPendingMfaChallenge()).toMatchObject({ exhausted: false });
  });

  test('lock and rate-limit errors do not count toward exhaustion', async () => {
    await provider(); api.post.mockResolvedValueOnce(pending());
    await act(async () => { await currentAuth.signIn(credentials); });
    for (let i = 0; i < 6; i += 1) {
      api.post.mockRejectedValueOnce(new ApiError('lock', { code: i % 2 ? 'MFA_RATE_LIMITED' : 'MFA_TEMPORARILY_LOCKED', status: 429 }));
      await act(async () => { await currentAuth.completeMfa({ factor: 'totp', code: '123456' }).catch(() => {}); });
    }
    expect(service.getPendingMfaChallenge()).toMatchObject({ exhausted: false });
  });
});
