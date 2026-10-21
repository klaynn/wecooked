import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';

// One consistent in-flow message card for forms (errors, confirmations,
// "verify your email"). It owns its own spacing and sits in the normal layout, so
// nothing can overlap the link or button next to it. An optional action
// ("Resend verification email") lives inside the card.
const TONES = {
  error: { icon: 'alert-circle', fill: 'creamDeep', edge: 'error', ink: 'ink', accent: 'error' },
  warning: { icon: 'alert-circle', fill: 'stoneLight', edge: 'stone', ink: 'ink', accent: 'stone' },
  success: { icon: 'checkmark-circle', fill: 'sagePale', edge: 'sage', ink: 'ink', accent: 'sageDeep' },
  notice: { icon: 'information-circle', fill: 'sagePale', edge: 'hairline', ink: 'ink', accent: 'sageDeep' },
};

export default function StatusBanner({
  tone = 'notice', message, actionLabel, onAction, actionBusy = false, actionDisabled = false, style,
}) {
  const { colors } = useTheme();
  if (!message) return null;
  const palette = TONES[tone] || TONES.notice;
  const styles = makeStyles();
  return (
    <View
      style={[styles.card, { backgroundColor: colors[palette.fill], borderColor: colors[palette.edge] || colors.hairline }, style]}
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
    >
      <View style={styles.row}>
        <Ionicons name={palette.icon} size={18} color={colors[palette.accent]} style={styles.icon} />
        <Text style={[styles.text, { color: colors[palette.ink] }]}>{message}</Text>
      </View>
      {actionLabel && onAction ? (
        <Pressable
          onPress={actionDisabled || actionBusy ? undefined : onAction}
          disabled={actionDisabled || actionBusy}
          hitSlop={8}
          style={({ pressed }) => [styles.action, (pressed || actionDisabled) && styles.dim]}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          accessibilityState={{ disabled: actionDisabled || actionBusy, busy: actionBusy }}
        >
          {actionBusy ? <ActivityIndicator size="small" color={colors[palette.accent]} /> : null}
          <Text style={[styles.actionText, { color: colors.sageDeep }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function makeStyles() {
  return StyleSheet.create({
    card: {
      alignSelf: 'stretch', marginTop: spacing.md, marginBottom: spacing.sm,
      padding: spacing.md, borderRadius: radius.md, borderWidth: 1, gap: spacing.sm,
    },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
    icon: { marginTop: 1 },
    text: { flex: 1, fontFamily: typography.body.medium, fontSize: typography.sizes.sm, lineHeight: 19 },
    action: { alignSelf: 'flex-start', marginLeft: 26, minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    actionText: { fontFamily: typography.body.bold, fontSize: 13 },
    dim: { opacity: 0.6 },
  });
}
