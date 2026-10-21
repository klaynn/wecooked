import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeContext';
import { typography, spacing, radius } from '../theme/theme';
import TimeWheelPicker, { fmtClock } from './TimeWheelPicker';

const DEFAULT_TIME = '09:00';
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

// "2026-10-23" -> "Friday, Oct 23" (local calendar date, never shifted by time zone)
export function describeReminderDay(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
  if (!match) return 'the planned day';
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

// One plain sentence about whether the alert will actually reach this phone.
export function describeReminderStatus({ hasReminder, status, awaitingCapacity }) {
  if (!hasReminder) return { tone: 'idle', text: null };
  if (awaitingCapacity) return { tone: 'warn', text: 'Saved. This phone can only hold a limited number of reminders; this one will be added as earlier ones pass.' };
  switch (status?.kind) {
    case 'scheduled': return { tone: 'ok', text: "On. You'll get a notification on this phone." };
    case 'unavailable': return { tone: 'warn', text: "Saved, but this phone can't show reminders yet. Turn on notifications to receive it." };
    case 'degraded': return { tone: 'warn', text: "Saved, but we couldn't set it up on this phone. Try again." };
    default: return { tone: 'idle', text: 'Saved. Setting it up on this phone…' };
  }
}

export default function MealPlanReminderSheet({ entry, visible, pending, error, status, onSave, onCancelReminder, onClose, onRetry, onManualRetry, onRequestPermission, onOpenSettings }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(colors);
  const [localTime, setLocalTime] = useState(DEFAULT_TIME);
  const [timeZone, setTimeZone] = useState('UTC');
  const [pickerKey, setPickerKey] = useState(0);

  useEffect(() => {
    if (!visible || !entry) return;
    setLocalTime(entry.reminder?.localTime || DEFAULT_TIME);
    setTimeZone(entry.reminder?.timeZone || deviceZone());
    setPickerKey((key) => key + 1);
  }, [visible, entry?.id]);

  if (!entry) return null;

  const hasReminder = !!entry.reminder;
  const title = entry.isAvailable !== false && entry.recipe?.title ? entry.recipe.title : 'this meal';
  const awaitingCapacity = hasReminder && status?.kind === 'scheduled' && !status?.selectedIds?.has(entry.id);
  const summary = describeReminderStatus({ hasReminder, status, awaitingCapacity });
  const alertsGranted = status?.permission === 'granted' || status?.permission === 'quiet' || status?.permission === 'temporary';
  const showAlertActions = hasReminder && !alertsGranted && status?.kind !== 'scheduled';
  const showRetry = hasReminder && (status?.kind === 'degraded' || status?.kind === 'pending');
  const zoneDiffers = timeZone !== deviceZone();
  const note = status?.permission === 'quiet' ? 'iOS will deliver this quietly.'
    : status?.permission === 'temporary' ? 'iOS permission is temporary.' : null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} disabled={pending} accessibilityLabel="Close cook reminder" />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]} accessibilityViewIsModal>
        <View style={styles.grabber} />
        <Text style={styles.title} accessibilityRole="header">Cook reminder</Text>
        <ScrollView style={styles.content} contentContainerStyle={styles.contentBody} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Text style={styles.copy}>
            We'll notify you on {describeReminderDay(entry.dateKey)} to cook {title}, even if the app is closed.
          </Text>

          <TimeWheelPicker key={pickerKey} value={localTime} onChange={setLocalTime} disabled={pending} />

          <Text style={styles.preview} accessibilityLiveRegion="polite">
            Reminder set for {fmtClock(localTime)}
          </Text>
          <View style={styles.zoneRow}>
            <Ionicons name="earth-outline" size={13} color={colors.inkFaint} />
            <Text style={styles.zoneText} numberOfLines={1}>{timeZone}</Text>
            {zoneDiffers ? (
              <Pressable onPress={() => setTimeZone(deviceZone())} disabled={pending} hitSlop={8} accessibilityRole="button" accessibilityLabel="Use current device zone">
                <Text style={styles.zoneLink}>Use this phone's zone</Text>
              </Pressable>
            ) : null}
          </View>

          {summary.text ? (
            <View style={[styles.statusBox, summary.tone === 'ok' && styles.statusOk, summary.tone === 'warn' && styles.statusWarn]} accessibilityLiveRegion="polite">
              <Ionicons
                name={summary.tone === 'ok' ? 'checkmark-circle' : summary.tone === 'warn' ? 'alert-circle' : 'time-outline'}
                size={16}
                color={summary.tone === 'ok' ? colors.sageDeep : summary.tone === 'warn' ? colors.stone : colors.inkFaint}
              />
              <Text style={styles.statusText}>{summary.text}</Text>
            </View>
          ) : null}
          {note ? <Text style={styles.copy}>{note}</Text> : null}
          {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}

          {showAlertActions || showRetry ? (
            <View style={styles.linksRow}>
              {showAlertActions ? (
                <Pressable onPress={onRequestPermission} disabled={pending} hitSlop={6} accessibilityRole="button" accessibilityLabel="Turn on notifications">
                  <Text style={styles.link}>Turn on notifications</Text>
                </Pressable>
              ) : null}
              {showAlertActions ? (
                <Pressable onPress={onOpenSettings} disabled={pending} hitSlop={6} accessibilityRole="button" accessibilityLabel="Open device settings">
                  <Text style={styles.link}>Open settings</Text>
                </Pressable>
              ) : null}
              {showRetry ? (
                <Pressable onPress={status?.kind === 'degraded' ? onManualRetry : onRetry} disabled={pending} hitSlop={6} accessibilityRole="button" accessibilityLabel="Try again">
                  <Text style={styles.link}>Try again</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {hasReminder ? (
            <Pressable style={styles.offRow} onPress={onCancelReminder} disabled={pending} accessibilityRole="button" accessibilityLabel="Turn reminder off">
              <Ionicons name="notifications-off-outline" size={14} color={colors.error} />
              <Text style={styles.offText}>Turn reminder off</Text>
            </Pressable>
          ) : null}

          <Pressable
            style={[styles.primary, pending && styles.primaryDisabled]}
            disabled={pending}
            onPress={() => onSave(localTime, timeZone)}
            accessibilityRole="button"
            accessibilityLabel="Save reminder"
          >
            {pending ? <ActivityIndicator size="small" color={colors.onAccent} /> : null}
            <Text style={styles.primaryText}>{pending ? 'Saving…' : hasReminder ? 'Update reminder' : 'Set reminder'}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

function makeStyles(colors) { return StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.overlay },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '90%', backgroundColor: colors.paper, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.xl, paddingTop: spacing.md },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.hairline, marginBottom: spacing.md },
  title: { fontFamily: typography.display.fontFamily, color: colors.ink, fontSize: 18 },
  content: { flexShrink: 1, marginTop: spacing.xs },
  contentBody: { gap: spacing.sm, paddingBottom: spacing.sm },
  copy: { fontFamily: typography.body.fontFamily, color: colors.inkSoft, fontSize: 12.5, lineHeight: 18 },
  preview: { fontFamily: typography.body.medium, color: colors.ink, fontSize: 14, textAlign: 'center', marginTop: spacing.xs },
  zoneRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  zoneText: { flexShrink: 1, fontFamily: typography.body.fontFamily, color: colors.inkFaint, fontSize: 12 },
  zoneLink: { fontFamily: typography.body.semibold, color: colors.sageDeep, fontSize: 12 },
  statusBox: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.creamDeep },
  statusOk: { backgroundColor: colors.sagePale },
  statusWarn: { backgroundColor: colors.stoneLight },
  statusText: { flex: 1, fontFamily: typography.body.medium, color: colors.ink, fontSize: 12.5, lineHeight: 18 },
  linksRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, justifyContent: 'center' },
  link: { color: colors.sageDeep, fontFamily: typography.body.semibold, fontSize: 13, paddingVertical: spacing.xs },
  offRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: spacing.sm },
  offText: { fontFamily: typography.body.semibold, fontSize: 13, color: colors.error },
  error: { color: colors.error, fontFamily: typography.body.medium, fontSize: 12.5 },
  primary: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.sm, height: 48, backgroundColor: colors.sageDeep, borderRadius: radius.pill },
  primaryDisabled: { opacity: 0.6 },
  primaryText: { color: colors.onAccent, fontFamily: typography.body.semibold, fontSize: 14 },
}); }
