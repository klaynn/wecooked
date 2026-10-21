import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
  AccessibilityInfo,
  BackHandler,
  Modal,
  Keyboard,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import { BowlMark, GoogleGlyph } from '../theme/brandKit';
import {
  NEW_PASSWORD_ERROR_MESSAGES,
  PASSWORD_MIN_CHARS,
  validateNewPassword,
} from '@wecooked/contracts';
import { ApiError } from '../api/client';
import * as authService from '../api/authService';
import Input, { PasswordRequirements } from '../components/Input';
import Button from '../components/Button';
import StatusBanner from '../components/StatusBanner';
import useGoogleSignIn from '../hooks/useGoogleSignIn';
import { collapseWhitespace, getNameError } from '../utils/textValidation';
import { useAuth, AUTH_NOTICES } from '../context/AuthContext';
import {
  getAuthErrorMessage,
  getAuthFieldErrors,
  getEmailValidationError,
} from '../api/errorMessages';

const REGISTRATION_PASSWORD_TOO_LONG = 'Password is too long. Please shorten it.';
const REGISTRATION_UNSUPPORTED_CHARACTERS =
  "Some characters aren't supported. Please choose different characters.";
const REGISTRATION_PASSWORD_MESSAGES = new Map([
  [NEW_PASSWORD_ERROR_MESSAGES.MIN_CHARS, `Use at least ${PASSWORD_MIN_CHARS} characters in your password.`],
  [NEW_PASSWORD_ERROR_MESSAGES.UPPERCASE, 'Add an uppercase letter to your password.'],
  [NEW_PASSWORD_ERROR_MESSAGES.LOWERCASE, 'Add a lowercase letter to your password.'],
  [NEW_PASSWORD_ERROR_MESSAGES.DIGIT, 'Add a number to your password.'],
  [NEW_PASSWORD_ERROR_MESSAGES.SPECIAL, 'Add at least one supported symbol to your password.'],
  [NEW_PASSWORD_ERROR_MESSAGES.UNSUPPORTED, REGISTRATION_UNSUPPORTED_CHARACTERS],
  [NEW_PASSWORD_ERROR_MESSAGES.MAX_BYTES, REGISTRATION_PASSWORD_TOO_LONG],
]);

function registrationPasswordMessage(message) {
  return REGISTRATION_PASSWORD_MESSAGES.get(message) || message;
}

function registrationPasswordError(value) {
  if (value.length === 0) return 'Password is required.';
  const errors = validateNewPassword(value);
  const firstError = errors.includes(NEW_PASSWORD_ERROR_MESSAGES.MAX_BYTES)
    ? NEW_PASSWORD_ERROR_MESSAGES.MAX_BYTES
    : errors.includes(NEW_PASSWORD_ERROR_MESSAGES.UNSUPPORTED)
      ? NEW_PASSWORD_ERROR_MESSAGES.UNSUPPORTED
      : errors[0];
  return firstError ? registrationPasswordMessage(firstError) : null;
}

function registrationApiFieldErrors(err) {
  const fieldErrors = getAuthFieldErrors(err, ['name', 'email', 'password']);
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR' || !fieldErrors.password) {
    return fieldErrors;
  }
  const passwordMessages = err.details
    .filter((detail) =>
      typeof detail?.field === 'string' &&
      detail.field.split('.').pop() === 'password' &&
      typeof detail.message === 'string' && detail.message
    )
    .map((detail) => registrationPasswordMessage(detail.message));
  if (passwordMessages.length) fieldErrors.password = passwordMessages.join(' ');
  return fieldErrors;
}

function registrationFallbackError(err) {
  const message = getAuthErrorMessage(err);
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return message;
  const field = err.details?.[0]?.field;
  if (typeof field === 'string' && field.split('.').pop() !== 'password') return message;
  return registrationPasswordMessage(message);
}

export function getRegistrationPasswordAutofillProps(platform) {
  // On iOS, cancelling a generated Strong Password can visually clear the
  // native field without reporting an empty value to React. Without a native
  // cancellation event to reconcile that divergence, do not opt this one
  // registration field into the generated-password flow. Other platforms keep
  // the standard new-password hint.
  return platform === 'ios'
    ? { textContentType: 'none' }
    : { autoComplete: 'new-password' };
}

export function prepareRegistrationSubmission({ name, email, password }) {
  const trimmedName = collapseWhitespace(name);
  const trimmedEmail = email.trim();
  const fieldErrors = {
    name: getNameError(name),
    email: getEmailValidationError(email),
    password: registrationPasswordError(password),
  };

  return {
    fieldErrors,
    payload: Object.values(fieldErrors).some(Boolean)
      ? null
      : { name: trimmedName, email: trimmedEmail, password },
  };
}

export default function RegisterScreen({ navigation }) {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(colors, isDark);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [activeAction, setActiveAction] = useState(null);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [legalAcknowledged, setLegalAcknowledged] = useState(false);
  const [legalError, setLegalError] = useState(null);
  const [legalDocument, setLegalDocument] = useState(null);
  const [sentTo, setSentTo] = useState(null);
  const [resendNote, setResendNote] = useState(null);
  const inFlightRef = useRef(false);

  // The SAME hook, and therefore the same real flow, that Login uses: there is
  // no separate Google signup path. The backend decides whether a given Google
  // identity is a new account or an existing one.
  const google = useGoogleSignIn();
  const { signUp, authNotice, consumeAuthNotice } = useAuth();

  // One-shot notice left by a terminal MFA outcome. Only the focused guest screen consumes it, once.
  useEffect(() => {
    if (!authNotice || navigation?.isFocused?.() === false) return;
    const kind = consumeAuthNotice();
    if (kind && AUTH_NOTICES[kind]) setError(AUTH_NOTICES[kind]);
  }, [authNotice, consumeAuthNotice, navigation]);

  const submitting = activeAction === 'register';
  const googleSubmitting = activeAction === 'google' || google.loading;
  const busy = activeAction !== null || google.loading;

  // Block only user back/gesture input while a request is active. Structural
  // removal by RootNavigator after AuthContext authenticates remains untouched.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !busy });
  }, [busy, navigation]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => inFlightRef.current
    );
    return () => subscription.remove();
  }, []);

  const goLogin = () => {
    if (inFlightRef.current) return;
    navigation.navigate('Login');
  };

  const openLegal = (route) => {
    if (inFlightRef.current) return;
    Keyboard.dismiss();
    setLegalDocument(route);
  };
  const closeLegal = () => setLegalDocument(null);

  const toggleLegalAcknowledgement = () => {
    setLegalAcknowledged((current) => !current);
    setLegalError(null);
  };

  const register = async () => {
    if (inFlightRef.current) return; // guard against rapid duplicate submissions
    google.cancel();
    setError(null);
    // Validate and submit one immutable snapshot so no fallback/default value
    // can differ from the password state represented by the checklist.
    const submission = prepareRegistrationSubmission({ name, email, password });
    setFieldErrors(submission.fieldErrors);
    if (!legalAcknowledged) {
      setLegalError('Acknowledge the Terms & Conditions and Privacy Policy to create an account.');
      // Android announces the new inline text through accessibilityLiveRegion.
      // iOS needs an explicit announcement for this submit attempt.
      if (Platform.OS === 'ios') {
        AccessibilityInfo.announceForAccessibility(
          'Acknowledge the Terms & Conditions and Privacy Policy to create an account.'
        );
      }
    }
    if (!submission.payload || !legalAcknowledged) {
      return;
    }
    setLegalError(null);
    inFlightRef.current = true;
    setActiveAction('register');
    try {
      // Only name/email/password are sent — role/status/emailVerified and any
      // other server-owned fields are never supplied. The backend creates a
      // normal, unverified user and issues no session; the user verifies the
      // emailed link and then logs in.
      await signUp(submission.payload);
      setSentTo(submission.payload.email);
    } catch (err) {
      const apiFieldErrors = registrationApiFieldErrors(err);
      setFieldErrors(apiFieldErrors);
      if (Object.keys(apiFieldErrors).length === 0) setError(registrationFallbackError(err));
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  const signInWithGoogle = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setActiveAction('google');
    setError(null);
    try {
      await google.signIn();
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  const resendVerification = async () => {
    if (inFlightRef.current || !sentTo) return;
    inFlightRef.current = true;
    setActiveAction('resend');
    setResendNote(null);
    try {
      await authService.resendVerification(sentTo);
      setResendNote('A new verification link is on its way.');
    } catch (err) {
      setResendNote(getAuthErrorMessage(err));
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  if (sentTo) {
    return (
      <View style={styles.root}>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.xl },
          ]}
        >
          <View style={styles.logoRow}>
            <BowlMark size={34} ring={false} color={colors.sageDeep} accent={colors.stone} />
            <Text style={styles.wordmark}>WeCooked</Text>
          </View>
          <Text style={styles.title} accessibilityRole="header">
            Check your inbox
          </Text>
          <Text style={styles.subtitle}>
            We sent a verification link to {sentTo}. Open it, then log in to start cooking.
          </Text>
          <StatusBanner tone="success" message={resendNote} />
          <Button title="Go to log in" onPress={goLogin} style={{ marginTop: spacing.md }} />
          <Button
            title="Resend verification email"
            variant="ghost"
            onPress={resendVerification}
            loading={activeAction === 'resend'}
          />
        </ScrollView>
      </View>
    );
  }

  let status = null;
  if (!error && submitting) status = { text: 'Creating your account…', tone: styles.statusMuted };

  return (
    <View style={styles.root}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.xl },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.logoRow}>
            <BowlMark size={34} ring={false} color={colors.sageDeep} accent={colors.stone} />
            <Text style={styles.wordmark}>WeCooked</Text>
          </View>

          <Text style={styles.title} accessibilityRole="header">
            Create your account
          </Text>
          <Text style={styles.subtitle}>Start your cooking journey with us.</Text>

          <Input
            label="Name"
            required
            icon="person-outline"
            value={name}
            onChangeText={(value) => {
              setName(value);
              setFieldErrors((current) => ({ ...current, name: null }));
            }}
            placeholder="Your name"
            autoCapitalize="words"
            autoComplete="name"
            textContentType="name"
            editable={!busy}
            error={fieldErrors.name}
          />
          <Input
            label="Email"
            required
            icon="mail-outline"
            value={email}
            onChangeText={(value) => {
              setEmail(value);
              setFieldErrors((current) => ({ ...current, email: null }));
            }}
            placeholder="youremail@gmail.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="email"
            textContentType="emailAddress"
            editable={!busy}
            error={fieldErrors.email}
          />
          <Input
            label="Password"
            required
            icon="lock-closed-outline"
            value={password}
            onChangeText={(value) => {
              setPassword(value);
              setFieldErrors((current) => ({ ...current, password: null }));
            }}
            placeholder="Use at least 8 characters"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            {...getRegistrationPasswordAutofillProps(Platform.OS)}
            editable={!busy}
            error={fieldErrors.password}
          />
          <PasswordRequirements value={password} />

          <View style={styles.legalSection}>
            <View style={styles.legalConsentRow}>
              <Pressable
                onPress={toggleLegalAcknowledgement}
                disabled={busy}
                style={styles.legalCheckboxTarget}
                hitSlop={8}
                accessibilityRole="checkbox"
                accessibilityLabel="I acknowledge the Terms & Conditions and Privacy Policy"
                accessibilityState={{ checked: legalAcknowledged, disabled: busy }}
                accessibilityHint={legalError || undefined}
              >
                <View style={[styles.legalCheckbox, legalAcknowledged && styles.legalCheckboxChecked]}>
                  {legalAcknowledged && <Text style={styles.legalCheckmark}>✓</Text>}
                </View>
              </Pressable>
              <Text style={styles.legalAcknowledgement}>
                I agree to the{' '}
                <Text
                  onPress={() => openLegal('Terms')}
                  disabled={busy}
                  style={styles.legalLink}
                  accessibilityRole="link"
                  accessibilityLabel="Terms & Conditions"
                  accessibilityState={{ disabled: busy }}
                >
                  Terms & Conditions
                </Text>
                {' and\u00a0'}
                <Text
                  onPress={() => openLegal('Privacy')}
                  disabled={busy}
                  style={styles.legalLink}
                  accessibilityRole="link"
                  accessibilityLabel="Privacy Policy"
                  accessibilityState={{ disabled: busy }}
                >
                  Privacy Policy
                </Text>
                .
              </Text>
            </View>
            {legalError && (
              <Text style={styles.legalError} accessibilityLiveRegion="polite">
                {legalError}
              </Text>
            )}
          </View>

          <StatusBanner tone="error" message={error} />
          {status && (
            <Text style={[styles.status, status.tone]} accessibilityLiveRegion="polite">
              {status.text}
            </Text>
          )}

          <Button
            title="Create account"
            onPress={register}
            loading={submitting}
            disabled={busy}
            style={{ marginTop: spacing.lg }}
          />

          <View style={styles.dividerRow}>
            <View style={styles.divider} />
            <Text style={styles.dividerText}>or continue with</Text>
            <View style={styles.divider} />
          </View>

          {/* The same compact presentation and real Google flow used by Login. */}
          <View style={styles.authRow}>
            <Pressable
              onPress={signInWithGoogle}
              disabled={busy}
              style={({ pressed }) => [
                styles.authBtn,
                pressed && styles.dim,
                busy && styles.dim,
                !google.ready && styles.authBtnUnavailable,
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                googleSubmitting ? 'Signing in with Google' : 'Continue with Google'
              }
              accessibilityState={{
                disabled: busy,
                busy: googleSubmitting,
              }}
            >
              {googleSubmitting ? (
                <ActivityIndicator size="small" color={colors.ink} />
              ) : (
                <GoogleGlyph size={20} />
              )}
            </Pressable>
          </View>

          {google.error && (
            <Text style={styles.googleError} accessibilityLiveRegion="polite">
              {google.error.message || 'Google sign-in failed. Try again.'}
            </Text>
          )}

          <View style={styles.signinRow}>
            <Text style={styles.signinText}>Already have an account? </Text>
            <Pressable
              onPress={goLogin}
              disabled={busy}
              hitSlop={8}
              style={({ pressed }) => [(pressed || busy) && styles.dim]}
              accessibilityRole="button"
              accessibilityLabel="Log in to an existing account"
              accessibilityState={{ disabled: busy }}
            >
              <Text style={styles.signinLink}>Log in</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      {legalDocument && (
        <RegistrationLegalSheet document={legalDocument} onClose={closeLegal} />
      )}
    </View>
  );
}

function RegistrationLegalSheet({ document, onClose }) {
  // Reuse the existing policy text and back control without unmounting the form.
  const PolicyScreen = document === 'Terms'
    ? require('./TermsScreen').default
    : require('./PrivacyScreen').default;
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      allowSwipeDismissal
      onRequestClose={onClose}
    >
      <View style={{ flex: 1 }} accessibilityViewIsModal>
        <PolicyScreen navigation={{ goBack: onClose }} />
      </View>
    </Modal>
  );
}

function makeStyles(colors, isDark) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.cream },
    content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing.xl },

    logoRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.xl },
    wordmark: {
      fontFamily: typography.display.fontFamily,
      fontSize: typography.sizes.xl,
      color: colors.ink,
    },

    title: {
      fontFamily: typography.display.fontFamily,
      fontSize: typography.sizes.xxl,
      color: colors.ink,
      marginBottom: spacing.xs,
    },
    subtitle: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.base,
      color: colors.inkSoft,
      marginBottom: spacing.xxl,
    },

    dim: { opacity: 0.6 },

    status: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      lineHeight: 18,
      textAlign: 'center',
      marginTop: spacing.md,
    },
    statusError: { color: colors.error },
    statusMuted: { color: colors.inkFaint },

    legalSection: { marginTop: spacing.sm },
    legalConsentRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.xs,
    },
    legalCheckboxTarget: { width: 24, minHeight: 24, paddingTop: 3, alignItems: 'center', justifyContent: 'flex-start' },
    legalCheckbox: {
      width: typography.sizes.sm,
      height: typography.sizes.sm,
      borderWidth: 1.25,
      borderRadius: 3,
      borderColor: isDark ? '#FFFFFF' : '#000000',
      opacity: 0.45,
      alignItems: 'center',
      justifyContent: 'center',
    },
    legalCheckboxChecked: { backgroundColor: colors.sageDeep, borderColor: colors.sageDeep, opacity: 1 },
    legalCheckmark: { color: colors.onAccent, fontFamily: typography.body.bold, fontSize: 10, lineHeight: typography.sizes.sm },
    legalAcknowledgement: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      lineHeight: 18,
      color: colors.inkSoft,
      flex: 1,
      flexShrink: 1,
    },
    legalLink: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.sm,
      lineHeight: 18,
      color: isDark ? colors.sage : colors.textSecondary,
      textDecorationLine: 'underline',
      flexShrink: 1,
    },
    legalError: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.ink,
      marginTop: spacing.xs,
    },

    dividerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      marginVertical: spacing.xl,
    },
    divider: { flex: 1, height: 1, backgroundColor: colors.hairline },
    dividerText: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      color: colors.inkFaint,
    },

    authRow: { flexDirection: 'row', justifyContent: 'center' },
    authBtn: {
      width: 46,
      height: 46,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.paper,
    },
    authBtnUnavailable: { opacity: 0.55 },
    googleError: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.error,
      textAlign: 'center',
      marginTop: spacing.md,
    },

    signinRow: {
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      marginTop: spacing.xxl,
    },
    signinText: {
      fontFamily: typography.body.fontFamily,
      fontSize: 13.5,
      color: colors.inkSoft,
    },
    signinLink: {
      fontFamily: typography.body.bold,
      fontSize: 13.5,
      color: isDark ? colors.sage : colors.sageDeep,
    },
  });
}
