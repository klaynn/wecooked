import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import { BowlMark } from '../theme/brandKit';
import Input from '../components/Input';
import Button from '../components/Button';
import StatusBanner from '../components/StatusBanner';
import * as authService from '../api/authService';
import { getAuthErrorMessage, getAuthFieldErrors, getEmailValidationError } from '../api/errorMessages';

// Identical wording whether or not the address has an account, so this screen
// can never be used to find out who is registered.
export const RESET_REQUESTED =
  'If an account exists for that email, password reset instructions have been sent.';

// Request step only. It goes straight to authService because it carries no
// session authority: no tokens are issued. The reset itself is finished off
// device through the emailed link.
export default function ForgotPasswordScreen({ navigation, route }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(colors);

  const [email, setEmail] = useState(typeof route?.params?.email === 'string' ? route.params.email : '');
  const [fieldError, setFieldError] = useState(null);
  const [error, setError] = useState(null);
  const [sentTo, setSentTo] = useState(null);
  const [sending, setSending] = useState(false);
  const inFlightRef = useRef(false);

  const send = async () => {
    if (inFlightRef.current) return;
    setError(null);
    const emailError = getEmailValidationError(email);
    if (emailError) {
      setFieldError(emailError);
      return;
    }
    setFieldError(null);
    const trimmed = email.trim();
    inFlightRef.current = true;
    setSending(true);
    try {
      await authService.forgotPassword(trimmed);
      setSentTo(trimmed);
    } catch (err) {
      const apiFieldErrors = getAuthFieldErrors(err, ['email']);
      if (apiFieldErrors.email) setFieldError(apiFieldErrors.email);
      else setError(getAuthErrorMessage(err));
    } finally {
      inFlightRef.current = false;
      setSending(false);
    }
  };

  const backToLogin = () => {
    if (inFlightRef.current) return;
    if (navigation.canGoBack?.()) navigation.goBack();
    else navigation.navigate('Login');
  };

  return (
    <View style={styles.root}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.xl }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.logoRow}>
            <BowlMark size={34} ring={false} color={colors.sageDeep} accent={colors.stone} />
            <Text style={styles.wordmark}>WeCooked</Text>
          </View>

          <Text style={styles.title} accessibilityRole="header">Forgot your password?</Text>
          <Text style={styles.subtitle}>
            Enter the email you signed up with and we'll send you a link to choose a new password.
          </Text>

          <Input
            label="Email"
            required
            icon="mail-outline"
            value={email}
            onChangeText={(value) => { setEmail(value); setFieldError(null); setSentTo(null); }}
            placeholder="youremail@gmail.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="email"
            textContentType="emailAddress"
            editable={!sending}
            error={fieldError}
            returnKeyType="send"
            onSubmitEditing={send}
          />

          <StatusBanner tone="error" message={error} />
          <StatusBanner tone="success" message={sentTo ? RESET_REQUESTED : null} />

          <Button
            title={sentTo ? 'Send again' : 'Send reset link'}
            onPress={send}
            loading={sending}
            disabled={sending}
            style={{ marginTop: spacing.lg }}
          />

          <Pressable
            onPress={backToLogin}
            hitSlop={8}
            style={styles.backWrap}
            accessibilityRole="button"
            accessibilityLabel="Back to log in"
          >
            <Text style={styles.back}>Back to log in</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.cream },
    content: { paddingHorizontal: spacing.xl },
    logoRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xxl },
    wordmark: { fontFamily: typography.display.fontFamily, fontSize: typography.sizes.xl, color: colors.ink },
    title: { fontFamily: typography.display.fontFamily, fontSize: typography.sizes.xxl, color: colors.ink, marginBottom: spacing.xs },
    subtitle: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.base, color: colors.inkSoft, marginBottom: spacing.xxl },
    backWrap: { alignSelf: 'center', marginTop: spacing.xl, minHeight: 44, justifyContent: 'center' },
    back: { fontFamily: typography.body.bold, fontSize: 14, color: colors.sageDeep },
  });
}
