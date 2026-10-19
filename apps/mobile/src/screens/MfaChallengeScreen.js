import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, AppState, BackHandler } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import MfaRecoveryCodesScreen from './MfaRecoveryCodesScreen';

const EXHAUSTED = 'Too many incorrect codes. Cancel and sign in again.';

export default function MfaChallengeScreen() {
  const { mfaChallenge, completeMfa, cancelMfa } = useAuth();
  const { colors } = useTheme();
  const [factor, setFactor] = useState('totp');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  // Attempt state lives beside the pending challenge (authService) and reaches us through context, so a
  // remounted screen still knows the server has exhausted the challenge. Display/guard only: the server enforces.
  const exhausted = mfaChallenge?.exhausted === true;
  const alive = useRef(true);
  const expiry = Date.parse(mfaChallenge?.expiresAt);
  useEffect(() => {
    alive.current = true;
    const expire = () => { if (!Number.isFinite(expiry) || Date.now() >= expiry) void cancelMfa('expired').catch(() => {}); };
    const timer = setTimeout(expire, Math.max(0, expiry - Date.now()));
    const state = AppState.addEventListener('change', (next) => { if (next === 'active') expire(); });
    const back = BackHandler.addEventListener('hardwareBackPress', () => { void cancelMfa().catch(() => {}); return true; });
    return () => { alive.current = false; clearTimeout(timer); state.remove(); back.remove(); };
  }, [expiry, cancelMfa]);
  const submit = async () => {
    if (running.current || exhausted) return;
    if (!code.trim()) { setError('Enter your authenticator or recovery code.'); return; }
    running.current = true; setBusy(true); setError('');
    // Recovery codes only: the server accepts the bare 40-hex form, so drop whitespace and hyphens.
    const proof = factor === 'recovery' ? code.replace(/[\s-]+/g, '') : code.trim(); setCode('');
    if (!proof) { setError('Enter your authenticator or recovery code.'); running.current = false; setBusy(false); return; }
    try { await completeMfa({ factor, code: proof }); }
    catch (failure) {
      // Errors that end the challenge unmount this screen and leave a one-shot notice on the guest screen
      // (AuthContext), so every message here is for a still-open challenge. Exhaustion arrives via context.
      if (alive.current) setError(failure?.code === 'MFA_RATE_LIMITED' || failure?.code === 'MFA_TEMPORARILY_LOCKED'
        ? 'Too many attempts. Sign in again later.'
        : failure?.code === 'MFA_INVALID_PROOF' ? 'That code was not accepted. Enter a new code.'
          : failure?.code === 'RATE_LIMIT_EXCEEDED' || failure?.status === 429
            ? 'Too many requests. Please wait a moment before trying again.'
            : failure?.code === 'VALIDATION_ERROR' || failure?.status === 400
              ? 'That code is not in the expected format. Check it and try again.'
              : 'Sign-in could not be completed. Try again.');
    } finally { running.current = false; if (alive.current) setBusy(false); }
  };
  return <View style={[styles.page, { backgroundColor: colors.cream }]}>
    <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>Verify your sign-in</Text>
    <Text style={{ color: colors.ink }}>{factor === 'totp' ? 'Enter the code from your authenticator app.' : 'Enter one unused recovery code.'}</Text>
    <TextInput accessibilityLabel={factor === 'totp' ? 'Authenticator code' : 'Recovery code'} value={code} onChangeText={setCode}
      editable={!busy} maxLength={factor === 'totp' ? 6 : 64} secureTextEntry={factor === 'recovery'} autoCorrect={false}
      autoCapitalize="none" keyboardType={factor === 'totp' ? 'number-pad' : 'default'}
      autoComplete="off" importantForAutofill="no" style={[styles.input, { color: colors.ink, borderColor: colors.hairline }]} />
    {!!(exhausted ? EXHAUSTED : error) && <Text accessibilityRole="alert" style={{ color: colors.error }}>{exhausted ? EXHAUSTED : error}</Text>}
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || exhausted }} disabled={busy || exhausted} onPress={submit} style={styles.button}>
      <Text style={{ color: colors.ink }}>{busy ? 'Verifying…' : 'Verify code'}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setFactor(factor === 'totp' ? 'recovery' : 'totp'); setCode(''); setError(''); }} style={styles.button}>
      <Text style={{ color: colors.ink }}>{factor === 'totp' ? 'Use a recovery code' : 'Use authenticator app'}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" onPress={() => { setCode(''); void cancelMfa().catch(() => {}); }} style={styles.button}>
      <Text style={{ color: colors.ink }}>Cancel sign-in</Text>
    </Pressable>
  </View>;
}
// Navigator screenLayout: while AuthContext holds a pending challenge (never an authenticated
// session) every logged-out screen is replaced by the challenge, so the route list and the single
// isLoggedIn gate in RootNavigator stay unchanged and no guest screen is reachable mid-challenge.
function MfaGate({ children }) {
  const { mfaChallenge, recoveryCodes, isLoggedIn } = useAuth();
  // One-time recovery codes (enrollment) take over every logged-out screen until acknowledged or dismissed.
  if (recoveryCodes && !isLoggedIn) return <MfaRecoveryCodesScreen />;
  return mfaChallenge && !isLoggedIn ? <MfaChallengeScreen /> : children;
}
// React Navigation calls a screenLayout as a plain function inside the navigator render (once per route),
// so it must not use hooks itself: the hook count would change whenever the number of routes changes.
// The hooks live in MfaGate, which React renders as a real component.
export function MfaScreenLayout({ children }) {
  return <MfaGate>{children}</MfaGate>;
}
const styles = StyleSheet.create({ page: { flex: 1, padding: 28, paddingTop: 72, gap: 20 },
  title: { fontSize: 26, fontWeight: '700' }, input: { padding: 16, borderWidth: 1, borderRadius: 12, fontSize: 20 },
  button: { padding: 16, minHeight: 48 } });
