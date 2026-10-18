import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, BackHandler } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';

// One-time recovery-code display (contract 4.3). The codes exist only in AuthContext memory: no storage,
// navigation params, clipboard, share sheet, analytics or logging. Acknowledging and leaving both discard
// them for good; this screen is rendered by MfaScreenLayout in place of every logged-out screen, so there
// is no authenticated context while it is up and no route that can show the codes a second time.
export default function MfaRecoveryCodesScreen() {
  const { recoveryCodes, dismissRecoveryCodes } = useAuth();
  const { colors } = useTheme();
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  // Back is swallowed so a stray gesture cannot silently throw the codes away; leaving takes an explicit choice.
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => back.remove();
  }, []);
  if (!recoveryCodes) return null;
  return <ScrollView style={{ backgroundColor: colors.cream }} contentContainerStyle={styles.page}>
    <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>Save your recovery codes</Text>
    <Text style={{ color: colors.ink }}>Two-factor sign-in is now on, and you have been signed out of every device, including this one.</Text>
    <Text style={{ color: colors.ink }}>These codes are shown only once and cannot be shown again. Each one works a single time if you lose access to your authenticator app. Write them down or store them somewhere private.</Text>
    <View accessibilityLabel={`${recoveryCodes.length} one-time recovery codes`} style={[styles.codes, { borderColor: colors.hairline }]}>
      {recoveryCodes.map((value, index) => (
        <Text key={index} selectable={false} accessibilityLabel={`Recovery code ${index + 1}: ${value}`}
          style={[styles.code, { color: colors.ink }]}>{value}</Text>
      ))}
    </View>
    {confirmingLeave
      ? <>
        <Text accessibilityRole="alert" style={{ color: colors.error }}>If you continue without saving, these codes are gone and cannot be shown again. You will need your authenticator app to sign in.</Text>
        <Pressable accessibilityRole="button" onPress={dismissRecoveryCodes} style={styles.button}>
          <Text style={{ color: colors.ink }}>Discard codes and continue</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setConfirmingLeave(false)} style={styles.button}>
          <Text style={{ color: colors.ink }}>Go back to my codes</Text>
        </Pressable>
      </>
      : <>
        <Pressable accessibilityRole="button" onPress={dismissRecoveryCodes} style={styles.button}>
          <Text style={{ color: colors.ink }}>I've saved these codes</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setConfirmingLeave(true)} style={styles.button}>
          <Text style={{ color: colors.ink }}>Continue without saving</Text>
        </Pressable>
      </>}
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 28, paddingTop: 72, gap: 20 }, title: { fontSize: 26, fontWeight: '700' },
  codes: { borderWidth: 1, borderRadius: 12, padding: 16, gap: 8 }, code: { fontSize: 18, fontFamily: 'monospace' },
  button: { padding: 16, minHeight: 48 } });
