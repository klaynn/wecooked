import React from 'react';

// MOBILE-SEC2 contract 4.3: one-time recovery-code display and explicit acknowledgment.
jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => ({ children, ...props }) => React.createElement(name, props, children);
  return { View: host('View'), Text: host('Text'), TextInput: host('TextInput'), Pressable: host('Pressable'),
    ScrollView: host('ScrollView'),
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

const fs = require('fs');
const path = require('path');
const { render, act, cleanup, fireEvent, waitFor } = require('@testing-library/react-native');
const { Text, BackHandler } = require('react-native');
const { api } = require('../src/api/client');
const store = require('../src/api/tokenStore');
const service = require('../src/api/authService');
const { AuthProvider, useAuth } = require('../src/context/AuthContext');
const { MfaScreenLayout } = require('../src/screens/MfaChallengeScreen');

const user = { id: 'synthetic-owner', name: 'Synthetic User' };
const CODES = Array.from({ length: 10 }, (_, i) => `SYNTHETICRECOVERYCODE${String(i).padStart(2, '0')}`);
const confirmed = { enabled: true, factorVersion: 1, sessionInvalidated: true, recoveryCodes: CODES, recoveryCodesDisplayRequired: true };

let currentAuth;
function Harness({ mounted = true }) {
  currentAuth = useAuth();
  return mounted ? <MfaScreenLayout><Text>{currentAuth.isLoggedIn ? 'protected-home' : 'guest-login'}</Text></MfaScreenLayout> : null;
}
async function showCodes() {
  const view = render(<AuthProvider><Harness /></AuthProvider>);
  await waitFor(() => expect(currentAuth.status).toBe('unauthenticated'));
  api.post.mockResolvedValueOnce({ user, accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh' });
  await act(async () => { await currentAuth.signIn({ email: 'synthetic@example.com', password: 'synthetic-password' }); });
  expect(view.getByText('protected-home')).toBeTruthy();
  api.post.mockResolvedValueOnce(confirmed);
  await act(async () => { await currentAuth.confirmMfaEnrollment({ enrollmentId: 'synthetic-enrollment', code: '123456' }); });
  return view;
}
const press = async (view, text) => { await act(async () => { fireEvent.press(view.getByText(text)); }); };
const allCodesVisible = (view) => CODES.every((code) => view.queryByText(code));
const noCodesVisible = (view) => CODES.every((code) => !view.queryByText(code));

beforeEach(async () => {
  await service.clearLocalSession();
  jest.clearAllMocks();
  store.setRefreshToken.mockResolvedValue(true);
  store.clearSession.mockResolvedValue(undefined);
  store.getRefreshToken.mockResolvedValue(null);
  api.get.mockResolvedValue({ user });
});
afterEach(async () => { cleanup(); await service.cancelMfaChallenge(); });

test('all ten codes are shown in place of every protected and guest screen, with no authenticated context', async () => {
  const view = await showCodes();
  expect(allCodesVisible(view)).toBe(true);
  expect(view.queryByText('protected-home')).toBeNull(); expect(view.queryByText('guest-login')).toBeNull();
  expect(currentAuth.isLoggedIn).toBe(false); expect(currentAuth.user).toBeNull(); expect(currentAuth.status).toBe('unauthenticated');
  expect(store.clearSession).toHaveBeenCalled(); // local credentials were dropped before display
  expect(view.getByText('Save your recovery codes')).toBeTruthy();
});

test('the screen states that codes appear once and what leaving without saving means', async () => {
  const view = await showCodes();
  expect(view.getByText(/shown only once and cannot be shown again/)).toBeTruthy();
  await press(view, 'Continue without saving');
  expect(view.getByText(/these codes are gone and cannot be shown again\. You will need your authenticator app to sign in\./)).toBeTruthy();
  expect(allCodesVisible(view)).toBe(true); // still visible until the user decides
});

test('"Go back to my codes" returns to the normal view; nothing was discarded', async () => {
  const view = await showCodes();
  await press(view, 'Continue without saving');
  await press(view, 'Go back to my codes');
  expect(view.getByText("I've saved these codes")).toBeTruthy(); expect(allCodesVisible(view)).toBe(true);
  expect(currentAuth.recoveryCodes).toEqual(CODES);
});

test("explicit acknowledgment discards every code and routes to the guest login", async () => {
  const view = await showCodes();
  await press(view, "I've saved these codes");
  expect(noCodesVisible(view)).toBe(true); expect(currentAuth.recoveryCodes).toBeNull();
  expect(view.getByText('guest-login')).toBeTruthy(); expect(currentAuth.isLoggedIn).toBe(false);
});

test('leaving without saving needs the explicit second step and then also discards every code', async () => {
  const view = await showCodes();
  await press(view, 'Continue without saving');
  expect(currentAuth.recoveryCodes).toEqual(CODES); // the first press alone discards nothing
  await press(view, 'Discard codes and continue');
  expect(noCodesVisible(view)).toBe(true); expect(currentAuth.recoveryCodes).toBeNull();
  expect(view.getByText('guest-login')).toBeTruthy();
});

test('after acknowledgment a remount, a re-render or a new provider cannot show the codes again', async () => {
  const view = await showCodes();
  await press(view, "I've saved these codes");
  view.rerender(<AuthProvider><Harness mounted={false} /></AuthProvider>);
  view.rerender(<AuthProvider><Harness /></AuthProvider>);
  expect(noCodesVisible(view)).toBe(true);
  view.unmount();
  const fresh = render(<AuthProvider><Harness /></AuthProvider>);
  await waitFor(() => expect(currentAuth.status).toBe('unauthenticated'));
  expect(noCodesVisible(fresh)).toBe(true); expect(currentAuth.recoveryCodes).toBeNull();
});

test('unmounting the provider before acknowledgment drops the codes with it; nothing was persisted', async () => {
  const view = await showCodes();
  view.unmount();
  const fresh = render(<AuthProvider><Harness /></AuthProvider>);
  await waitFor(() => expect(currentAuth.status).toBe('unauthenticated'));
  expect(noCodesVisible(fresh)).toBe(true); expect(currentAuth.recoveryCodes).toBeNull();
  expect(store.setRefreshToken).toHaveBeenCalledTimes(1); // only the sign-in that preceded enrollment
  expect(JSON.stringify(store.setRefreshToken.mock.calls)).not.toContain('SYNTHETICRECOVERYCODE');
  expect(JSON.stringify(store.setAccessToken.mock.calls)).not.toContain('SYNTHETICRECOVERYCODE');
});

test('the hardware back button is swallowed so a stray gesture cannot discard the codes', async () => {
  const view = await showCodes();
  const back = BackHandler.addEventListener.mock.calls.at(-1)[1];
  expect(back()).toBe(true);
  expect(allCodesVisible(view)).toBe(true); expect(currentAuth.recoveryCodes).toEqual(CODES);
});

test('a new sign-in attempt cannot leave the codes covering an authenticated session', async () => {
  const view = await showCodes();
  api.post.mockResolvedValueOnce({ user, accessToken: 'synthetic-access-2', refreshToken: 'synthetic-refresh-2' });
  await act(async () => { await currentAuth.signIn({ email: 'synthetic@example.com', password: 'synthetic-password' }); });
  expect(currentAuth.isLoggedIn).toBe(true);
  expect(view.getByText('protected-home')).toBeTruthy(); expect(noCodesVisible(view)).toBe(true);
});

test('codes never reach logs, requests or storage', async () => {
  const spies = ['log', 'info', 'warn', 'error', 'debug'].map((name) => jest.spyOn(console, name).mockImplementation(() => {}));
  try {
    const view = await showCodes();
    await press(view, "I've saved these codes");
    expect(JSON.stringify(spies.flatMap((spy) => spy.mock.calls))).not.toContain('SYNTHETICRECOVERYCODE');
    expect(JSON.stringify(api.post.mock.calls)).not.toContain('SYNTHETICRECOVERYCODE');
  } finally { spies.forEach((spy) => spy.mockRestore()); }
});

describe('static guarantees', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/screens/MfaRecoveryCodesScreen.js'), 'utf8');
  const code = source.replace(/\/\/.*$/gm, '');
  test('the screen uses no storage, clipboard, sharing, logging or navigation params', () => {
    expect(code).not.toMatch(/AsyncStorage|SecureStore|tokenStore|Clipboard|Share\b|expo-sharing|expo-file-system|console[.]|useRoute|route[.]params|navigation[.]navigate/);
  });
  test('codes are rendered as non-selectable text with accessible labels and the controls are labelled buttons', () => {
    expect(code).toMatch(/selectable=\{false\}/);
    expect(code).toMatch(/accessibilityLabel=\{`Recovery code/);
    expect(code).toMatch(/accessibilityRole="header"/);
    expect((code.match(/accessibilityRole="button"/g) || []).length).toBeGreaterThanOrEqual(4);
  });
  test('the codes are only ever rendered through AuthContext state (no module-level copy)', () => {
    expect(code).not.toMatch(/^(let|var|const) .*recoveryCodes/m);
    expect(code).toMatch(/useAuth\(\)/);
  });
});
