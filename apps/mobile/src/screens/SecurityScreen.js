import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, ActivityIndicator, Share, Linking, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import TopBar from '../components/TopBar';
import Input, { PasswordRequirements } from '../components/Input';
import Button from '../components/Button';
import { useAuth } from '../context/AuthContext';
import * as authService from '../api/authService';
import { isAvailable as isGoogleAvailable } from '../auth/googleAuthFlow';
import {
  getAuthErrorMessage,
  getAuthFieldErrors,
  getEmailValidationError,
  getLegacyPasswordValidationError,
  getNewPasswordValidationError,
} from '../api/errorMessages';

// Where to get an authenticator if none is installed yet. The phone's own link handler picks the app
// for "Open in authenticator" (Android shows a chooser; iOS opens whichever app claims the link), so
// these are plain store pages and make no claim about which installed app will open.
const AUTHENTICATOR_STORES = [
  { key: 'google', name: 'Google Authenticator', ios: 'https://apps.apple.com/app/google-authenticator/id388497605', android: 'market://details?id=com.google.android.apps.authenticator2' },
  { key: 'microsoft', name: 'Microsoft Authenticator', ios: 'https://apps.apple.com/app/microsoft-authenticator/id983156458', android: 'market://details?id=com.azure.authenticator' },
  { key: 'authy', name: 'Authy', ios: 'https://apps.apple.com/app/twilio-authy/id494168017', android: 'market://details?id=com.authy.authy' },
];

export default function SecurityScreen({ navigation }) {
  const { colors, isDark } = useTheme();
  const styles = makeStyles(colors, isDark);
  const insets = useSafeAreaInsets();
  const { user, signOut, signOutEverywhere, linkGoogle, refreshUser, deactivate, confirmMfaEnrollment, disableMfa } = useAuth();

  const mountedRef = useRef(true);
  useEffect(() => () => {
    mountedRef.current = false;
  }, []);
  const ownerRef = useRef(user?.id || null);
  const generationRef = useRef(0);
  const accountOperationRef = useRef(null);
  useEffect(() => {
    const ownerId = user?.id || null;
    if (ownerRef.current !== ownerId) {
      ownerRef.current = ownerId;
      generationRef.current += 1;
      accountOperationRef.current = null;
    }
  }, [user?.id]);
  const beginAccountOperation = (kind) => {
    if (!ownerRef.current || accountOperationRef.current) return null;
    const operation = { kind, ownerId: ownerRef.current, generation: generationRef.current };
    accountOperationRef.current = operation;
    return operation;
  };
  const ownsAccountOperation = (operation) => mountedRef.current
    && accountOperationRef.current === operation
    && ownerRef.current === operation.ownerId
    && generationRef.current === operation.generation;
  const finishAccountOperation = (operation) => {
    if (ownsAccountOperation(operation)) accountOperationRef.current = null;
  };

  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [emailChangeError, setEmailChangeError] = useState(null);
  const [emailChangeBusy, setEmailChangeBusy] = useState(false);
  const handleEmailChange = async () => {
    const emailError = getEmailValidationError(newEmail)
      || (newEmail.trim().toLowerCase() === (user?.email || '').trim().toLowerCase()
        ? 'That is already your current email.' : null)
      || (newEmail.trim().toLowerCase() === (user?.pendingEmailChange?.email || '').trim().toLowerCase()
        ? 'A verification link was already sent to that address.' : null);
    const passwordError = getLegacyPasswordValidationError(emailPassword, 'Current password');
    if (emailError || passwordError) {
      setEmailChangeError(emailError || passwordError);
      return;
    }
    const operation = beginAccountOperation('email-change');
    if (!operation) return;
    setEmailChangeBusy(true);
    setEmailChangeError(null);
    try {
      await authService.requestEmailChange({ newEmail: newEmail.trim(), currentPassword: emailPassword });
      if (!ownsAccountOperation(operation)) return;
      await refreshUser();
      if (ownsAccountOperation(operation)) {
        setNewEmail('');
        setEmailPassword('');
      }
    } catch (err) {
      if (ownsAccountOperation(operation)) setEmailChangeError(getAuthErrorMessage(err));
    } finally {
      if (ownsAccountOperation(operation)) setEmailChangeBusy(false);
      finishAccountOperation(operation);
    }
  };
  const handleCancelEmailChange = async () => {
    const operation = beginAccountOperation('email-change-cancel');
    if (!operation) return;
    setEmailChangeBusy(true);
    setEmailChangeError(null);
    try {
      await authService.cancelEmailChange();
      if (ownsAccountOperation(operation)) await refreshUser();
    } catch (err) {
      if (ownsAccountOperation(operation)) setEmailChangeError(getAuthErrorMessage(err));
    } finally {
      if (ownsAccountOperation(operation)) setEmailChangeBusy(false);
      finishAccountOperation(operation);
    }
  };

  const [deactivateConfirmation, setDeactivateConfirmation] = useState('');
  const [deactivatePassword, setDeactivatePassword] = useState('');
  const [deactivateError, setDeactivateError] = useState(null);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  // Keyboards add trailing spaces/lower-case; the server still receives the exact literal.
  const deactivationConfirmed = deactivateConfirmation.trim().toUpperCase() === 'DEACTIVATE';
  const handleDeactivate = async () => {
    if (!deactivationConfirmed) return;
    const operation = beginAccountOperation('deactivate');
    if (!operation) return;
    setDeactivateBusy(true);
    setDeactivateError(null);
    try {
      await deactivate({ currentPassword: deactivatePassword });
    } catch (err) {
      if (ownsAccountOperation(operation)) setDeactivateError(getAuthErrorMessage(err));
    } finally {
      if (ownsAccountOperation(operation)) setDeactivateBusy(false);
      finishAccountOperation(operation);
    }
  };

  // --- change password: the only real credential mutation this screen owns.
  // POST /auth/change-password revokes EVERY session for this user on
  // success (including this device's), so a successful change must be
  // followed by the real AuthContext.signOut() — never a fabricated "saved"
  // state that leaves a now-dead token in memory.
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwError, setPwError] = useState(null);
  const [pwFieldErrors, setPwFieldErrors] = useState({});
  const [pwSaving, setPwSaving] = useState(false);
  const pwSavingRef = useRef(false);

  const handleChangePassword = async () => {
    if (pwSavingRef.current) return;
    setPwError(null);

    const nextFieldErrors = {
      currentPassword: getLegacyPasswordValidationError(currentPassword, 'Current password'),
      newPassword: getNewPasswordValidationError(newPassword),
      confirmPassword: newPassword === confirmPassword ? null : 'Passwords do not match.',
    };
    if (Object.values(nextFieldErrors).some(Boolean)) {
      setPwFieldErrors(nextFieldErrors);
      return;
    }
    setPwFieldErrors({});

    pwSavingRef.current = true;
    setPwSaving(true);
    try {
      await authService.changePassword({ currentPassword, newPassword });
      Alert.alert(
        'Password changed',
        'For your security, you have been signed out of every device, including this one. Please log in again.',
        [{ text: 'OK', onPress: () => signOut() }]
      );
    } catch (err) {
      if (mountedRef.current) {
        const apiFieldErrors = getAuthFieldErrors(err, ['currentPassword', 'newPassword']);
        setPwFieldErrors(apiFieldErrors);
        if (Object.keys(apiFieldErrors).length === 0) setPwError(getAuthErrorMessage(err));
      }
    } finally {
      pwSavingRef.current = false;
      if (mountedRef.current) setPwSaving(false);
    }
  };

  // --- email verification: does NOT gate login or any feature — this is an
  // honest status readout plus a real resend action, nothing more. The
  // backend's resend-verification response is deliberately generic (identical
  // for eligible/ineligible), so this never learns or shows anything beyond
  // "a link was requested" — it cannot report send failure or ineligibility.
  const [resendState, setResendState] = useState('idle'); // idle | sending | sent
  const [resendError, setResendError] = useState(null);

  const handleResendVerification = async () => {
    if (resendState === 'sending' || !user?.email) return;
    setResendError(null);
    setResendState('sending');
    try {
      await authService.resendVerification(user.email);
      if (mountedRef.current) setResendState('sent');
    } catch (err) {
      if (mountedRef.current) {
        setResendState('idle');
        setResendError(getAuthErrorMessage(err));
      }
    }
  };

  // --- linked accounts: real (B4.3A) — user.authIdentities is server truth.
  // No unlink endpoint exists, so a linked provider is shown, never offered
  // an "Unlink" action that would fake a capability the backend doesn't have.
  const googleLinked = (user?.authIdentities || []).some((identity) => identity.provider === 'google');
  const googleAvailable = isGoogleAvailable();
  const [linking, setLinking] = useState(false);
  const linkingRef = useRef(false);
  const [linkError, setLinkError] = useState(null);

  // Two-factor enrollment (contract 4.3). The seed and code live only in this component's memory.
  const [mfaStep, setMfaStep] = useState('idle'); // idle | starting | confirm | confirming
  const [mfaEnrollment, setMfaEnrollment] = useState(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaError, setMfaError] = useState(null);
  const mfaBusyRef = useRef(false);
  // null = still loading. The server is the source of truth; a failed lookup falls back to "off" and the
  // server rejects a duplicate setup (MFA_ALREADY_ENABLED) or a pointless disable (MFA_NOT_ENABLED).
  const [mfaEnabled, setMfaEnabled] = useState(null);
  const [mfaDisableCode, setMfaDisableCode] = useState('');
  const [mfaUseRecovery, setMfaUseRecovery] = useState(false);
  const [mfaDisabling, setMfaDisabling] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => authService.fetchCurrentUser())
      .then((current) => { if (live) setMfaEnabled(current?.mfaEnabled === true); })
      .catch(() => { if (live) setMfaEnabled(false); });
    return () => { live = false; };
  }, []);
  const disableMfaMessage = (err) => {
    if (err?.code === 'MFA_RECENT_AUTH_REQUIRED') return 'For your security, sign out and sign in again, then turn off two-factor within five minutes.';
    if (err?.code === 'MFA_FACTOR_PROOF_REQUIRED' || err?.code === 'MFA_INVALID_PROOF' || err?.code === 'VALIDATION_ERROR' || err?.status === 400) return "That code wasn't accepted. Check it and try again.";
    if (err?.code === 'MFA_RATE_LIMITED' || err?.status === 429) return 'Too many attempts. Please wait before trying again.';
    if (err?.code === 'MFA_NOT_ENABLED') return 'Two-factor sign-in is already off.';
    return "Two-factor couldn't be turned off right now. Try again later.";
  };
  const runDisableMfa = async () => {
    if (mfaBusyRef.current) return;
    const code = mfaDisableCode.trim();
    if (mfaUseRecovery ? code.length === 0 : !/^[0-9]{6}$/.test(code)) {
      setMfaError(mfaUseRecovery ? 'Enter one of your recovery codes.' : 'Enter the 6-digit code from your authenticator app.');
      return;
    }
    mfaBusyRef.current = true;
    setMfaError(null);
    setMfaDisableCode('');
    setMfaDisabling(true);
    try {
      await disableMfa({ type: mfaUseRecovery ? 'recovery' : 'totp', code });
      Alert.alert('Two-factor turned off', 'You have been signed out of every device. Sign in again to continue.');
    } catch (err) {
      if (mountedRef.current) setMfaError(disableMfaMessage(err));
    } finally {
      mfaBusyRef.current = false;
      if (mountedRef.current) setMfaDisabling(false);
    }
  };
  const confirmDisableMfa = () => {
    Alert.alert(
      'Turn off two-factor?',
      'Your account will be protected by your password alone, and you will be signed out of every device. Your recovery codes stop working.',
      [
        { text: 'Keep it on', style: 'cancel' },
        { text: 'Turn off', style: 'destructive', onPress: runDisableMfa },
      ],
    );
  };

  // The setup key may be copied (press and hold) or sent to the share sheet, and the
  // provisioning link can open an installed authenticator app directly.
  const shareSetupKey = async () => {
    if (!mfaEnrollment?.setupKey) return;
    try {
      await Share.share({ message: mfaEnrollment.setupKey });
    } catch (_err) {
      setMfaError("Couldn't open the share sheet. Press and hold the key to copy it instead.");
    }
  };
  const openAuthenticatorApp = async () => {
    if (!mfaEnrollment?.provisioningUri) return;
    try {
      await Linking.openURL(mfaEnrollment.provisioningUri);
    } catch (_err) {
      setMfaError('No authenticator app was found on this phone. Copy the key and add it by hand.');
    }
  };

  const openAuthenticatorStore = async (store) => {
    try {
      await Linking.openURL(Platform.OS === 'android' ? store.android : store.ios);
    } catch (_err) {
      setMfaError(`Couldn't open the store page for ${store.name}.`);
    }
  };

  const mfaSetupMessage = (err, fallback) => {
    if (err?.code === 'MFA_RECENT_AUTH_REQUIRED') return 'For your security, sign out and sign in again, then set up two-factor within five minutes.';
    if (err?.code === 'MFA_ALREADY_ENABLED') return 'Two-factor sign-in is already on for this account.';
    if (err?.code === 'MFA_INVALID_PROOF' || err?.code === 'VALIDATION_ERROR' || err?.status === 400) return "That code wasn't accepted. Check your authenticator app and try again.";
    if (err?.code === 'MFA_RATE_LIMITED' || err?.status === 429) return 'Too many attempts. Please wait before trying again.';
    if (err?.isNetworkError) return 'Check your connection and try again.';
    return fallback;
  };

  const startMfaSetup = async () => {
    if (mfaBusyRef.current) return;
    mfaBusyRef.current = true;
    setMfaError(null);
    setMfaStep('starting');
    try {
      const enrollment = await authService.startMfaEnrollment();
      if (!mountedRef.current) return;
      setMfaEnrollment(enrollment);
      setMfaStep('confirm');
    } catch (err) {
      if (!mountedRef.current) return;
      setMfaError(mfaSetupMessage(err, "Two-factor setup isn't available right now. If you just tried, wait 5 minutes and try again."));
      setMfaStep('idle');
    } finally { mfaBusyRef.current = false; }
  };

  const cancelMfaSetup = () => {
    if (mfaBusyRef.current) return;
    setMfaEnrollment(null); setMfaCode(''); setMfaError(null); setMfaStep('idle');
  };

  const confirmMfaSetup = async () => {
    if (mfaBusyRef.current || !mfaEnrollment) return;
    const code = mfaCode.trim();
    if (!/^[0-9]{6}$/.test(code)) { setMfaError('Enter the 6-digit code from your authenticator app.'); return; }
    mfaBusyRef.current = true;
    setMfaError(null);
    setMfaCode('');
    setMfaStep('confirming');
    try {
      await confirmMfaEnrollment({ enrollmentId: mfaEnrollment.enrollmentId, code });
      // Success replaces this screen with the one-time recovery-code screen; nothing more to do here.
    } catch (err) {
      if (!mountedRef.current) return;
      if (err?.code === 'MFA_CHALLENGE_EXPIRED' || err?.code === 'MFA_TOKEN_CONSUMED') {
        setMfaEnrollment(null); setMfaStep('idle'); setMfaError('This setup expired. Start again.');
      } else { setMfaError(mfaSetupMessage(err, 'Setup could not be completed. Try again.')); setMfaStep('confirm'); }
    } finally { mfaBusyRef.current = false; }
  };

  const handleLinkGoogle = async () => {
    if (linkingRef.current) return;
    setLinkError(null);

    if (!googleAvailable) {
      setLinkError(getAuthErrorMessage({ code: 'GOOGLE_UNAVAILABLE' }));
      return;
    }

    linkingRef.current = true;
    setLinking(true);
    try {
      await linkGoogle();
    } catch (err) {
      if (err && err.code === 'GOOGLE_CANCELLED') {
        // Silent — the user backed out of the native picker.
      } else {
        setLinkError(getAuthErrorMessage(err));
      }
    } finally {
      linkingRef.current = false;
      if (mountedRef.current) setLinking(false);
    }
  };

  // --- sessions: no per-device list exists, but revoking every session at
  // once is real and already wired (used by admin suspension too). The
  // narrowest honest presentation of "sessions/devices" is one action, not a
  // fabricated device list.
  const handleSignOutEverywhere = () => {
    Alert.alert(
      'Sign out of all devices',
      'This ends every active WeCooked session, including this one.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign Out Everywhere', style: 'destructive', onPress: () => signOutEverywhere() },
      ]
    );
  };

  return (
    <View style={styles.root}>
      <TopBar mode="back" title="Security" onBack={() => navigation.goBack()} />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xxxl }]}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.groupTitle}>EMAIL CHANGE</Text>
        <View style={styles.card}>
          <View style={styles.emailSummary}>
            <View style={styles.emailSummaryContent}>
              <Text style={styles.emailSummaryLabel}>Current email</Text>
              <Text style={styles.emailSummaryValue}>{user?.email}</Text>
            </View>
            <Text style={styles.emailSummaryHelp}>
              Email changes require your current WeCooked password. Google-only accounts cannot change email here.
            </Text>
            {user?.pendingEmailChange ? (
              <View style={styles.pendingRow}>
                <Text style={styles.rowSub}>Pending: {user.pendingEmailChange.email}</Text>
                <Pressable onPress={handleCancelEmailChange} disabled={emailChangeBusy} accessibilityRole="button" accessibilityLabel="Cancel email change request">
                  <Text style={styles.linkAction}>Cancel request</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        </View>
        <Input label="New Email" icon="mail-outline" value={newEmail} onChangeText={(value) => { setNewEmail(value); setEmailChangeError(null); }} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" editable={!emailChangeBusy} />
        <Input label="Current Password" icon="lock-closed-outline" value={emailPassword} onChangeText={setEmailPassword} secureTextEntry editable={!emailChangeBusy} />
        {emailChangeError ? <Text style={styles.fieldError}>{emailChangeError}</Text> : null}
        <Button title="Send verification link" onPress={handleEmailChange} loading={emailChangeBusy} disabled={emailChangeBusy} />

        <Text style={[styles.groupTitle, styles.sectionAfterCard]}>CHANGE PASSWORD</Text>
        <Input
          label="Current Password"
          required
          icon="lock-closed-outline"
          value={currentPassword}
          onChangeText={(value) => {
            setCurrentPassword(value);
            setPwFieldErrors((current) => ({ ...current, currentPassword: null }));
          }}
          secureTextEntry
          placeholder="Enter current password"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="current-password"
          textContentType="password"
          editable={!pwSaving}
          error={pwFieldErrors.currentPassword}
        />
        <Input
          label="New Password"
          required
          icon="lock-closed-outline"
          value={newPassword}
          onChangeText={(value) => {
            setNewPassword(value);
            setPwFieldErrors((current) => ({ ...current, newPassword: null }));
          }}
          secureTextEntry
          placeholder="At least 8 characters"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="new-password"
          textContentType="newPassword"
          editable={!pwSaving}
          error={pwFieldErrors.newPassword}
        />
        <PasswordRequirements value={newPassword} />
        <Input
          label="Confirm New Password"
          required
          icon="lock-closed-outline"
          value={confirmPassword}
          onChangeText={(value) => {
            setConfirmPassword(value);
            setPwFieldErrors((current) => ({ ...current, confirmPassword: null }));
          }}
          secureTextEntry
          placeholder="Re-enter new password"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="new-password"
          textContentType="newPassword"
          editable={!pwSaving}
          error={pwFieldErrors.confirmPassword}
        />
        {pwError ? <Text style={styles.fieldError}>{pwError}</Text> : null}

        <Button
          title="Change Password"
          variant="primary"
          onPress={handleChangePassword}
          loading={pwSaving}
          disabled={pwSaving}
          style={{ marginTop: spacing.xxl }}
        />
        <Text style={[styles.groupTitle, { marginTop: spacing.md }]}>EMAIL VERIFICATION</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowLabel}>{user?.email}</Text>
              <Text style={styles.rowSub}>
                {user?.emailVerified ? 'Verified.' : 'Not verified yet.'}
              </Text>
            </View>
            {user?.emailVerified ? (
              <Ionicons name="checkmark-circle" size={20} color={colors.sageDeep} />
            ) : resendState === 'sending' ? (
              <ActivityIndicator size="small" color={colors.sageDeep} />
            ) : (
              <Pressable onPress={handleResendVerification} hitSlop={8} accessibilityRole="button" accessibilityLabel="Resend email verification">
                <Text style={styles.linkAction}>
                  {resendState === 'sent' ? 'Link sent' : 'Resend'}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
        {resendError ? <Text style={styles.fieldError}>{resendError}</Text> : null}
        {!user?.emailVerified && resendState === 'sent' ? (
          <Text style={styles.caption}>
            If that address can receive mail, a verification link is on its way.
          </Text>
        ) : null}

        <Text style={[styles.groupTitle, { marginTop: spacing.md }]}>LINKED ACCOUNTS</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowLabel}>Google</Text>
              <Text style={styles.rowSub}>
                {googleLinked
                  ? 'Linked to your WeCooked account.'
                  : googleAvailable
                    ? 'Not linked.'
                    : 'Not available in this build.'}
              </Text>
            </View>
            {googleLinked ? (
              <Ionicons name="checkmark-circle" size={20} color={colors.sageDeep} />
            ) : linking ? (
              <ActivityIndicator size="small" color={colors.sageDeep} />
            ) : (
              <Pressable onPress={handleLinkGoogle} disabled={!googleAvailable} hitSlop={8} accessibilityRole="button" accessibilityLabel="Link Google account">
                <Text style={[styles.linkAction, !googleAvailable && styles.linkActionDisabled]}>Link</Text>
              </Pressable>
            )}
          </View>
        </View>
        {linkError ? <Text style={styles.fieldError}>{linkError}</Text> : null}

        <Text style={[styles.groupTitle, { marginTop: spacing.md }]}>TWO-FACTOR AUTHENTICATION</Text>
        <View style={styles.card}>
          <View style={{ padding: spacing.lg, gap: spacing.md }}>
            <Text style={styles.rowLabel}>Authenticator app</Text>
            {mfaEnabled === null ? (
              <ActivityIndicator size="small" color={colors.sageDeep} />
            ) : mfaEnabled ? (
              <>
                <View style={styles.row}>
                  <Ionicons name="shield-checkmark" size={18} color={colors.sageDeep} />
                  <Text style={[styles.rowSub, { flex: 1 }]}>Two-factor is on. Every sign-in asks for a code.</Text>
                </View>
                <Text style={styles.rowSub}>
                  To turn it off, enter a current code from your authenticator app (or a recovery code). You must have signed in within the last five minutes, and you will be signed out of every device.
                </Text>
                <Input
                  label={mfaUseRecovery ? 'Recovery code' : 'Authenticator code'}
                  value={mfaDisableCode}
                  onChangeText={setMfaDisableCode}
                  keyboardType={mfaUseRecovery ? 'default' : 'number-pad'}
                  maxLength={mfaUseRecovery ? 64 : 6}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect={false}
                  importantForAutofill="no"
                  editable={!mfaDisabling}
                />
                <Pressable onPress={() => { setMfaUseRecovery((v) => !v); setMfaDisableCode(''); setMfaError(null); }} hitSlop={8} accessibilityRole="button">
                  <Text style={styles.linkAction}>{mfaUseRecovery ? 'Use authenticator code instead' : 'Use a recovery code instead'}</Text>
                </Pressable>
                <Button title="Turn off two-factor" variant="outline" onPress={confirmDisableMfa} loading={mfaDisabling} disabled={mfaDisabling || mfaDisableCode.trim().length === 0} />
              </>
            ) : mfaStep === 'idle' || mfaStep === 'starting' ? (
              <>
                <Text style={styles.rowSub}>
                  Adds a code from an authenticator app to every sign-in. When you finish, you will be shown
                  10 one-time recovery codes. They appear only once, and you will be signed out of every device.
                </Text>
                <Button title="Set up two-factor" onPress={startMfaSetup} loading={mfaStep === 'starting'} disabled={mfaStep === 'starting'} />
              </>
            ) : (
              <>
                <Text style={styles.rowSub}>
                  Add this key to your authenticator app, then enter the 6-digit code it shows. After you confirm,
                  your 10 recovery codes appear once and cannot be shown again.
                </Text>
                <View style={styles.setupKeyBox}>
                  <Text style={styles.setupKeyLabel}>SETUP KEY</Text>
                  <Text selectable accessibilityLabel={`Setup key: ${mfaEnrollment?.setupKey}`} style={styles.setupKey}>{mfaEnrollment?.setupKey}</Text>
                  <Text style={styles.rowSub}>Press and hold the key to copy it, or use the buttons below.</Text>
                  <View style={styles.setupKeyActions}>
                    <Pressable style={styles.setupKeyButton} onPress={shareSetupKey} accessibilityRole="button" accessibilityLabel="Copy or share setup key">
                      <Ionicons name="copy-outline" size={15} color={colors.sageDeep} />
                      <Text style={styles.setupKeyButtonText}>Copy / share key</Text>
                    </Pressable>
                    {mfaEnrollment?.provisioningUri ? (
                      <Pressable style={styles.setupKeyButton} onPress={openAuthenticatorApp} accessibilityRole="button" accessibilityLabel="Open in authenticator app">
                        <Ionicons name="open-outline" size={15} color={colors.sageDeep} />
                        <Text style={styles.setupKeyButtonText}>Open in authenticator</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <Text style={styles.rowSub}>
                    Using more than one authenticator? Copy the key and paste it into the one you want.
                  </Text>
                  <Text style={styles.setupKeyLabel}>NEED AN AUTHENTICATOR?</Text>
                  <View style={styles.setupKeyActions}>
                    {AUTHENTICATOR_STORES.map((store) => (
                      <Pressable key={store.key} style={styles.storeLink} onPress={() => openAuthenticatorStore(store)} accessibilityRole="link" accessibilityLabel={`Get ${store.name}`}>
                        <Text style={styles.storeLinkText}>{store.name}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
                <Input
                  label="Authenticator code"
                  value={mfaCode}
                  onChangeText={setMfaCode}
                  keyboardType="number-pad"
                  maxLength={6}
                  autoComplete="off"
                  autoCorrect={false}
                  importantForAutofill="no"
                  editable={mfaStep !== 'confirming'}
                />
                <Button title="Confirm and turn on" onPress={confirmMfaSetup} loading={mfaStep === 'confirming'} disabled={mfaStep === 'confirming'} />
                <Button title="Cancel setup" variant="outline" onPress={cancelMfaSetup} disabled={mfaStep === 'confirming'} />
              </>
            )}
            {mfaError ? <Text accessibilityRole="alert" style={styles.fieldError}>{mfaError}</Text> : null}
          </View>
        </View>

        <Text style={[styles.groupTitle, { marginTop: spacing.md }]}>SESSIONS</Text>
        <View style={styles.card}>
          <Pressable style={styles.row} onPress={handleSignOutEverywhere} accessibilityRole="button" accessibilityLabel="Sign out of all devices">
            <View style={{ flex: 1 }}>
              <Text style={styles.rowLabel}>Sign out of all devices</Text>
              <Text style={styles.rowSub}>
                WeCooked doesn't list individual devices yet — this ends every active session at
                once, including this one.
              </Text>
            </View>
            <Ionicons name="log-out-outline" size={18} color={colors.error} />
          </Pressable>
        </View>

        <Text style={[styles.groupTitle, { marginTop: spacing.md }]}>DEACTIVATE ACCOUNT</Text>
        <Text style={[styles.rowSub, styles.deactivationCopy]}>Deactivation is reversible. Sign in normally to reactivate your account. Enter your password and type DEACTIVATE to continue.</Text>
        <Input label="Current password" value={deactivatePassword} onChangeText={setDeactivatePassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" editable={!deactivateBusy} />
        <Input label="Confirmation" value={deactivateConfirmation} onChangeText={setDeactivateConfirmation} autoCapitalize="characters" autoCorrect={false} autoComplete="off" editable={!deactivateBusy} />
        {deactivateError ? <Text style={styles.fieldError}>{deactivateError}</Text> : null}
        <Button title="Deactivate Account" variant="outline" onPress={handleDeactivate} loading={deactivateBusy} disabled={deactivateBusy || !deactivationConfirmed} />
      </ScrollView>
    </View>
  );
}

function makeStyles(colors, isDark) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.cream },
    scroll: { padding: spacing.lg },
    sectionAfterCard: { marginTop: spacing.xxl },
    groupTitle: {
      fontFamily: typography.body.semibold,
      fontSize: 11,
      color: colors.inkFaint,
      letterSpacing: 1,
      marginBottom: spacing.sm,
    },
    card: {
      backgroundColor: colors.paper,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.hairline,
      overflow: 'hidden',
    },
    setupKeyBox: { padding: spacing.md, gap: spacing.xs, borderRadius: radius.md, backgroundColor: colors.sagePale },
    setupKeyLabel: { fontFamily: typography.body.bold, fontSize: 11, letterSpacing: 1, color: colors.inkFaint },
    setupKey: { fontFamily: typography.body.semibold, fontSize: typography.sizes.md, letterSpacing: 1.5, color: colors.ink },
    setupKeyActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
    setupKeyButton: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.sageDeep, backgroundColor: colors.paper },
    storeLink: { minHeight: 36, paddingHorizontal: spacing.md, justifyContent: 'center', borderRadius: radius.pill, backgroundColor: colors.paper },
    storeLinkText: { fontFamily: typography.body.medium, fontSize: 12.5, color: colors.sageDeep },
    setupKeyButtonText: { fontFamily: typography.body.semibold, fontSize: 13, color: colors.sageDeep },
    emailSummary: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, alignItems: 'stretch' },
    emailSummaryContent: { alignSelf: 'stretch' },
    emailSummaryLabel: { fontFamily: typography.body.medium, fontSize: typography.sizes.xs, color: colors.inkFaint },
    emailSummaryValue: { alignSelf: 'stretch', marginTop: 2, fontFamily: typography.body.semibold, fontSize: typography.sizes.sm, color: colors.ink, textAlign: 'left' },
    emailSummaryHelp: { fontFamily: typography.body.fontFamily, fontSize: 11, color: colors.inkSoft, lineHeight: 15, marginTop: spacing.xs },
    deactivationCopy: { marginBottom: spacing.sm },
    pendingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, minHeight: 48 },
    rowLabel: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.base,
      color: colors.ink,
    },
    rowSub: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.xs,
      color: colors.inkSoft,
      marginTop: 1,
      lineHeight: 17,
    },
    linkAction: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.sm,
      color: isDark ? colors.inkSoft : colors.sageDeep,
    },
    linkActionDisabled: { color: colors.inkSoft },
    fieldError: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.error,
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
    },
    caption: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.xs,
      color: colors.inkSoft,
      marginTop: spacing.xs,
    },
  });
}
