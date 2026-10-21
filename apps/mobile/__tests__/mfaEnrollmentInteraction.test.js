import React from 'react';

// MOBILE-SEC2 contract 4.3: enrollment from the Security screen. The real SecurityScreen, AuthContext and
// authService run together; only the transport, storage and native modules are mocked.
jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => ({ children, ...props }) => React.createElement(name, props, children);
  return { View: host('View'), Text: host('Text'), TextInput: host('TextInput'), Pressable: host('Pressable'),
    ScrollView: host('ScrollView'), ActivityIndicator: host('ActivityIndicator'), Alert: { alert: jest.fn() },
    StyleSheet: { create: (value) => value, flatten: (value) => value },
    Platform: { OS: 'ios', select: (value) => value.ios ?? value.default },
    AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
    BackHandler: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
    Share: { share: jest.fn(async () => ({ action: 'sharedAction' })) },
    Linking: { openURL: jest.fn(async () => true) },
  };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../src/components/TopBar', () => ({ __esModule: true, default: () => null }));
jest.mock('../src/components/Input', () => ({
  __esModule: true,
  default: ({ label, error, ...props }) => require('react').createElement('Input', { accessibilityLabel: label, error, ...props }),
  PasswordRequirements: () => null,
}));
jest.mock('../src/components/Button', () => ({
  __esModule: true,
  default: ({ title, ...props }) => require('react').createElement('Button', { accessibilityLabel: title, ...props }),
}));
jest.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(message, options = {}) { super(message); Object.assign(this, { status: 0, code: 'UNKNOWN' }, options); }
    get isNetworkError() { return this.kind === 'network'; }
  }
  return { api: { post: jest.fn(), get: jest.fn() }, ApiError, setAuthAdapter: jest.fn() };
});
jest.mock('../src/api/tokenStore');
jest.mock('../src/auth/googleAuthFlow', () => ({ signInWithGoogle: jest.fn(), clearNativeState: jest.fn(), linkGoogleAccount: jest.fn(), isAvailable: () => false }));
jest.mock('../src/native/googleSignIn', () => ({ signIn: jest.fn(), isGoogleSignInAvailable: () => true }));
jest.mock('../src/notifications/nativePushLifecycle', () => ({ runBeforePushLogout: jest.fn(async () => {}) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ isDark: false, colors: {
  cream: '#fff', paper: '#fff', ink: '#111', inkSoft: '#333', inkFaint: '#666', sageDeep: '#353', sage: '#797',
  stone: '#b82', onAccent: '#fff', hairline: '#aaa', error: '#900' } }) }));

const { render, act, cleanup, fireEvent, waitFor } = require('@testing-library/react-native');
const { Text } = require('react-native');
const { api, ApiError } = require('../src/api/client');
const store = require('../src/api/tokenStore');
const service = require('../src/api/authService');
const { AuthProvider, useAuth } = require('../src/context/AuthContext');
const { MfaScreenLayout } = require('../src/screens/MfaChallengeScreen');
const SecurityScreen = require('../src/screens/SecurityScreen').default;

const user = { id: 'synthetic-owner', name: 'Synthetic User', email: 'synthetic@example.com', authIdentities: [] };
const session = { user, accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh' };
const SECRET = 'JBSWY3DPEHPK3PXP';
const start = { enrollmentId: 'synthetic-enrollment~token', expiresAt: new Date(Date.now() + 600000).toISOString(), totp: { secret: SECRET, provisioningUri: 'otpauth://totp/WeCooked:x?secret=' + SECRET } };
const CODES = Array.from({ length: 10 }, (_, i) => `SYNTHETICRECOVERYCODE${String(i).padStart(2, '0')}`);
const confirmed = { enabled: true, factorVersion: 1, sessionInvalidated: true, recoveryCodes: CODES, recoveryCodesDisplayRequired: true };
const navigation = { goBack: jest.fn(), setOptions: jest.fn(), isFocused: () => true };

let currentAuth;
function Harness() {
  currentAuth = useAuth();
  return <MfaScreenLayout>{currentAuth.isLoggedIn ? <SecurityScreen navigation={navigation} /> : <Text>guest-login</Text>}</MfaScreenLayout>;
}
async function openSecurity() {
  const view = render(<AuthProvider><Harness /></AuthProvider>);
  await waitFor(() => expect(currentAuth.status).toBe('unauthenticated'));
  api.post.mockResolvedValueOnce(session);
  await act(async () => { await currentAuth.signIn({ email: user.email, password: 'synthetic-password' }); });
  expect(currentAuth.isLoggedIn).toBe(true);
  api.post.mockClear();
  return view;
}
async function begin(view) {
  api.post.mockResolvedValueOnce(start);
  await act(async () => { fireEvent.press(view.getByLabelText('Set up two-factor')); });
}
const enterCode = (view, value) => fireEvent.changeText(view.getByLabelText('Authenticator code'), value);
const press = async (view, label) => { await act(async () => { fireEvent.press(view.getByLabelText(label)); }); };

beforeEach(async () => {
  await service.clearLocalSession();
  jest.clearAllMocks();
  store.setRefreshToken.mockResolvedValue(true);
  store.clearSession.mockResolvedValue(undefined);
  store.getRefreshToken.mockResolvedValue(null);
  api.get.mockResolvedValue({ user });
});
afterEach(async () => { cleanup(); await service.cancelMfaChallenge(); });

test('starting enrollment posts an empty body to the authenticated endpoint and shows the key with the one-time warning', async () => {
  const view = await openSecurity();
  expect(view.getByText(/appear only once/)).toBeTruthy();
  await begin(view);
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith('/auth/mfa/enrollment', { body: {} });
  expect(view.getByText(SECRET)).toBeTruthy();
  expect(view.getByText(/cannot be shown again/)).toBeTruthy();
  expect(currentAuth.isLoggedIn).toBe(true);
});

test('the setup key is never persisted or sent anywhere except by the provider response and an explicit share', async () => {
  const view = await openSecurity();
  await begin(view);
  expect(view.getByText(SECRET).props.selectable).toBe(true);
  expect(store.setRefreshToken).toHaveBeenCalledTimes(1); // only the sign-in earlier in this test
  expect(JSON.stringify(store.setRefreshToken.mock.calls)).not.toContain(SECRET);
  expect(JSON.stringify(store.setAccessToken.mock.calls)).not.toContain(SECRET);
});

test('the setup key can be copied or shared, and opened straight in an authenticator app', async () => {
  const { Share, Linking } = require('react-native');
  const view = await openSecurity();
  await begin(view);
  expect(view.getByText('Press and hold the key to copy it, or use the buttons below.')).toBeTruthy();
  await press(view, 'Copy or share setup key');
  expect(Share.share).toHaveBeenCalledWith({ message: SECRET });
  await press(view, 'Open in authenticator app');
  expect(Linking.openURL).toHaveBeenCalledWith('otpauth://totp/WeCooked:x?secret=' + SECRET);
  expect(api.post).toHaveBeenCalledTimes(1); // nothing is sent to the server by copying
});

test('offers store links for the common authenticator apps without claiming which app will open', async () => {
  const { Linking, Platform } = require('react-native');
  const view = await openSecurity();
  await begin(view);
  expect(view.getByText('Using more than one authenticator? Copy the key and paste it into the one you want.')).toBeTruthy();
  await press(view, 'Get Google Authenticator');
  expect(Linking.openURL).toHaveBeenLastCalledWith('https://apps.apple.com/app/google-authenticator/id388497605');
  await press(view, 'Get Microsoft Authenticator');
  expect(Linking.openURL).toHaveBeenLastCalledWith('https://apps.apple.com/app/microsoft-authenticator/id983156458');
  Platform.OS = 'android';
  await press(view, 'Get Authy');
  expect(Linking.openURL).toHaveBeenLastCalledWith('market://details?id=com.authy.authy');
  Platform.OS = 'ios';
});

test('copy and open failures explain what to do instead of failing silently', async () => {
  const { Share, Linking } = require('react-native');
  Share.share.mockRejectedValueOnce(new Error('no share'));
  Linking.openURL.mockRejectedValueOnce(new Error('no app'));
  const view = await openSecurity();
  await begin(view);
  await press(view, 'Copy or share setup key');
  expect(view.getByText("Couldn't open the share sheet. Press and hold the key to copy it instead.")).toBeTruthy();
  await press(view, 'Open in authenticator app');
  expect(view.getByText('No authenticator app was found on this phone. Copy the key and add it by hand.')).toBeTruthy();
});

test.each([['', 'empty'], ['12345', 'short'], ['1234567', 'long'], ['12 456', 'inner space'], ['abcdef', 'letters']])(
  'a %s authenticator code (%s) is rejected locally without a request', async (value) => {
    const view = await openSecurity(); await begin(view);
    enterCode(view, value);
    await press(view, 'Confirm and turn on');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(view.getByText('Enter the 6-digit code from your authenticator app.')).toBeTruthy();
  });

test('an invalid code keeps the enrollment open, clears the entry and shows a generic message', async () => {
  const view = await openSecurity(); await begin(view);
  enterCode(view, '000000');
  api.post.mockRejectedValueOnce(new ApiError('server-internal-detail', { code: 'MFA_INVALID_PROOF', status: 401 }));
  await press(view, 'Confirm and turn on');
  expect(api.post).toHaveBeenLastCalledWith('/auth/mfa/enrollment/confirm', { body: { enrollmentId: start.enrollmentId, code: '000000' } });
  expect(view.getByLabelText('Authenticator code').props.value).toBe('');
  expect(view.getByText("That code wasn't accepted. Check your authenticator app and try again.")).toBeTruthy();
  expect(view.queryByText(/server-internal-detail/)).toBeNull();
  expect(currentAuth.isLoggedIn).toBe(true); expect(view.getByText(SECRET)).toBeTruthy();
});

test.each([['MFA_CHALLENGE_EXPIRED', 410], ['MFA_TOKEN_CONSUMED', 409]])('%s returns to the start state with a restart message', async (code, status) => {
  const view = await openSecurity(); await begin(view);
  enterCode(view, '123456');
  api.post.mockRejectedValueOnce(new ApiError('x', { code, status }));
  await press(view, 'Confirm and turn on');
  expect(view.getByText('This setup expired. Start again.')).toBeTruthy();
  expect(view.queryByText(SECRET)).toBeNull(); expect(view.getByLabelText('Set up two-factor')).toBeTruthy();
  expect(currentAuth.isLoggedIn).toBe(true);
});

test('start errors map to safe wording and leave the session intact', async () => {
  const view = await openSecurity();
  for (const [error, text] of [
    [new ApiError('x', { code: 'MFA_RECENT_AUTH_REQUIRED', status: 403 }), 'For your security, sign out and sign in again, then set up two-factor within five minutes.'],
    [new ApiError('x', { code: 'MFA_ALREADY_ENABLED', status: 409 }), 'Two-factor sign-in is already on for this account.'],
    [new ApiError('x', { code: 'MFA_STATE_CHANGED', status: 409 }), "Two-factor setup isn't available right now. If you just tried, wait 5 minutes and try again."],
    [new ApiError('x', { kind: 'network' }), 'Check your connection and try again.'],
  ]) {
    api.post.mockRejectedValueOnce(error);
    await press(view, 'Set up two-factor');
    expect(view.getByText(text)).toBeTruthy();
  }
  expect(currentAuth.isLoggedIn).toBe(true);
});

test('cancelling setup discards the key and makes no request', async () => {
  const view = await openSecurity(); await begin(view);
  await press(view, 'Cancel setup');
  expect(view.queryByText(SECRET)).toBeNull(); expect(api.post).toHaveBeenCalledTimes(1);
  expect(view.getByLabelText('Set up two-factor')).toBeTruthy();
});

test('confirmation clears local credentials first, then replaces the screen with the one-time codes while unauthenticated', async () => {
  const view = await openSecurity(); await begin(view);
  enterCode(view, '123456');
  let release; const held = new Promise((resolve) => { release = resolve; });
  api.post.mockReturnValueOnce(held);
  await press(view, 'Confirm and turn on');
  expect(currentAuth.isLoggedIn).toBe(true); expect(view.queryByText(CODES[0])).toBeNull();
  store.clearSession.mockClear();
  await act(async () => { release(confirmed); await held; });
  await waitFor(() => expect(currentAuth.recoveryCodes).toEqual(CODES));
  expect(store.clearSession).toHaveBeenCalled();
  expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.status).toBe('unauthenticated'); expect(currentAuth.user).toBeNull();
  expect(view.queryByText(SECRET)).toBeNull();
  for (const code of CODES) expect(view.getByText(code)).toBeTruthy();
  expect(store.setRefreshToken).toHaveBeenCalledTimes(1); // the earlier sign-in only: no token write after enrollment
});

test('a double press on Confirm sends a single request', async () => {
  const view = await openSecurity(); await begin(view);
  enterCode(view, '123456');
  let release; const held = new Promise((resolve) => { release = resolve; });
  api.post.mockReturnValueOnce(held);
  await act(async () => { fireEvent.press(view.getByLabelText('Confirm and turn on')); fireEvent.press(view.getByLabelText('Confirm and turn on')); });
  expect(api.post.mock.calls.filter(([path]) => path === '/auth/mfa/enrollment/confirm')).toHaveLength(1);
  await act(async () => { release(confirmed); await held; });
});

test.each([['MFA_COMMIT_UNKNOWN', 503], ['INTERNAL_ERROR', 500], ['MFA_STATE_CHANGED', 409]])(
  'uncertain confirmation outcome %s ends the local session, shows no codes and posts an unknown-outcome notice', async (code, status) => {
    const view = await openSecurity(); await begin(view);
    enterCode(view, '123456');
    api.post.mockRejectedValueOnce(new ApiError('x', { code, status }));
    await press(view, 'Confirm and turn on');
    expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.recoveryCodes).toBeNull();
    expect(currentAuth.authNotice).toBe('enrollment_uncertain');
    expect(view.getByText('guest-login')).toBeTruthy();
    expect(view.queryByText(/SYNTHETICRECOVERYCODE/)).toBeNull();
  });

test('a lost network response is treated as uncertain, not as failure or success', async () => {
  const view = await openSecurity(); await begin(view);
  enterCode(view, '123456');
  api.post.mockRejectedValueOnce(new ApiError('offline', { kind: 'network' }));
  await press(view, 'Confirm and turn on');
  expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.authNotice).toBe('enrollment_uncertain');
});

test.each([
  ['missing codes', { ...confirmed, recoveryCodes: undefined }],
  ['nine codes', { ...confirmed, recoveryCodes: CODES.slice(0, 9) }],
  ['empty code', { ...confirmed, recoveryCodes: [...CODES.slice(0, 9), ''] }],
  ['not enabled', { ...confirmed, enabled: false }],
  ['display flag absent', { ...confirmed, recoveryCodesDisplayRequired: undefined }],
])('a committed but malformed response (%s) displays nothing, ends the session and says the codes could not be shown', async (_label, body) => {
  const view = await openSecurity(); await begin(view);
  enterCode(view, '123456');
  api.post.mockResolvedValueOnce(body);
  await press(view, 'Confirm and turn on');
  expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.recoveryCodes).toBeNull();
  expect(currentAuth.authNotice).toBe('enrollment_codes_unavailable');
  expect(view.queryByText(/SYNTHETICRECOVERYCODE/)).toBeNull();
});

test('enrollment responses never reach logs', async () => {
  const spies = ['log', 'info', 'warn', 'error', 'debug'].map((name) => jest.spyOn(console, name).mockImplementation(() => {}));
  try {
    const view = await openSecurity(); await begin(view);
    enterCode(view, '123456');
    api.post.mockResolvedValueOnce(confirmed);
    await press(view, 'Confirm and turn on');
    await waitFor(() => expect(currentAuth.recoveryCodes).toEqual(CODES));
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    expect(logged).not.toContain('SYNTHETICRECOVERYCODE'); expect(logged).not.toContain(SECRET);
  } finally { spies.forEach((spy) => spy.mockRestore()); }
});
