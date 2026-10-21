import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { validateFreeText } from '@wecooked/contracts';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';

// Must match REPORT_REASONS in the API (community-report.model.js).
export const REPORT_REASONS = Object.freeze([
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'misinformation', label: 'Misinformation' },
  { value: 'other', label: 'Something else' },
]);

// Matches REPORT_NOTE_MAX_LENGTH in the API (community-report.model.js).
export const REPORT_NOTE_MAX_LENGTH = 300;
export const REPORT_NOTE_MIN_LENGTH = 5;

// "Something else" needs a real description. Mirrors the API's free-text rules
// (shared contracts) and additionally requires mostly letters, so "--000" or
// "!!!!!" cannot be sent as a report.
export function getReportNoteError(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return 'Tell us what is wrong.';
  if (text.length < REPORT_NOTE_MIN_LENGTH) return `Add a little more detail (at least ${REPORT_NOTE_MIN_LENGTH} characters).`;
  if (text.length > REPORT_NOTE_MAX_LENGTH) return `Keep it to ${REPORT_NOTE_MAX_LENGTH} characters or fewer.`;
  const problems = validateFreeText(text, { requireLetter: true, allowNewlines: true, quality: true, maxWord: 45 });
  if (problems.length > 0) return problems[0];
  const visible = [...text.replace(/\s/gu, '')];
  const letters = visible.filter((char) => /\p{L}/u.test(char)).length;
  if (letters < visible.length / 2) return 'Describe the problem in words, using mostly letters.';
  return null;
}

export default function ReportReasonModal({ visible, title, busy = false, onSelect, onCancel }) {
  const { colors } = useTheme();
  const [stage, setStage] = useState('list');
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!visible) {
      setStage('list');
      setNote('');
      setTouched(false);
    }
  }, [visible]);

  const styles = React.useMemo(() => StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: colors.paper,
      borderTopLeftRadius: radius.lg,
      borderTopRightRadius: radius.lg,
      padding: spacing.lg,
      gap: spacing.xs,
      maxHeight: '90%',
    },
    title: { fontFamily: typography.body.semibold || typography.body.medium, fontSize: typography.sizes.md, color: colors.ink },
    hint: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.xs, color: colors.inkFaint, marginBottom: spacing.xs },
    option: { paddingVertical: spacing.sm + 2, borderBottomWidth: 1, borderBottomColor: colors.hairline },
    optionText: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm, color: colors.ink },
    cancel: { paddingVertical: spacing.md, alignItems: 'center' },
    cancelText: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm, color: colors.inkSoft },
    noteInput: {
      minHeight: 96, textAlignVertical: 'top', padding: spacing.md, backgroundColor: colors.cream,
      borderRadius: radius.md, borderWidth: 1, borderColor: colors.hairline,
      fontFamily: typography.body.fontFamily, fontSize: typography.sizes.base, color: colors.ink,
    },
    noteInputInvalid: { borderColor: colors.error },
    noteFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.sm },
    noteError: { flex: 1, fontFamily: typography.body.medium, fontSize: typography.sizes.xs, color: colors.error },
    counter: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.xs, color: colors.inkFaint },
    send: { marginTop: spacing.sm, minHeight: 48, borderRadius: radius.pill, backgroundColor: colors.sageDeep, alignItems: 'center', justifyContent: 'center' },
    sendDisabled: { opacity: 0.45 },
    sendText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.base, color: colors.onAccent },
    back: { paddingVertical: spacing.sm, alignItems: 'center' },
    backText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.sm, color: colors.sageDeep },
  }), [colors]);

  const noteError = getReportNoteError(note);
  const showNoteError = touched && noteError;

  const choose = (reason) => {
    if (reason === 'other') {
      setStage('other');
      return;
    }
    onSelect(reason);
  };

  const sendOther = () => {
    setTouched(true);
    if (getReportNoteError(note)) return;
    onSelect('other', note.trim());
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={busy ? undefined : onCancel}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdrop} onPress={busy ? undefined : onCancel} accessibilityLabel="Close report options">
          <Pressable style={styles.sheet} onPress={() => {}} accessibilityViewIsModal>
            <Text style={styles.title} accessibilityRole="header">{title}</Text>
            {stage === 'list' ? (
              <>
                <Text style={styles.hint}>Why are you reporting this? An admin will review it.</Text>
                {REPORT_REASONS.map((reason) => (
                  <Pressable
                    key={reason.value}
                    style={styles.option}
                    disabled={busy}
                    onPress={() => choose(reason.value)}
                    accessibilityRole="button"
                    accessibilityLabel={reason.label}
                  >
                    <Text style={styles.optionText}>{reason.label}</Text>
                  </Pressable>
                ))}
              </>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                <Text style={styles.hint}>Tell us what is wrong. Use a few words; an admin will read it.</Text>
                <TextInput
                  style={[styles.noteInput, showNoteError && styles.noteInputInvalid]}
                  value={note}
                  onChangeText={(value) => { setNote(value); setTouched(true); }}
                  placeholder="Describe the problem"
                  placeholderTextColor={colors.inkFaint}
                  multiline
                  maxLength={REPORT_NOTE_MAX_LENGTH}
                  editable={!busy}
                  autoFocus
                  accessibilityLabel="Report details"
                />
                <View style={styles.noteFooter}>
                  {showNoteError
                    ? <Text style={styles.noteError} accessibilityRole="alert">{noteError}</Text>
                    : <View style={{ flex: 1 }} />}
                  <Text style={styles.counter}>{note.length}/{REPORT_NOTE_MAX_LENGTH}</Text>
                </View>
                <Pressable
                  style={[styles.send, (busy || !!noteError) && styles.sendDisabled]}
                  disabled={busy || !!noteError}
                  onPress={sendOther}
                  accessibilityRole="button"
                  accessibilityLabel="Send report"
                  accessibilityState={{ disabled: busy || !!noteError }}
                >
                  <Text style={styles.sendText}>Send report</Text>
                </Pressable>
                <Pressable style={styles.back} disabled={busy} onPress={() => setStage('list')} accessibilityRole="button" accessibilityLabel="Back to report reasons">
                  <Text style={styles.backText}>Back</Text>
                </Pressable>
              </ScrollView>
            )}
            {busy
              ? <View style={styles.cancel}><ActivityIndicator size="small" color={colors.inkFaint} /></View>
              : stage === 'list' ? (
                <Pressable style={styles.cancel} onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel report">
                  <Text style={styles.cancelText}>Cancel</Text>
                </Pressable>
              ) : null}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}
