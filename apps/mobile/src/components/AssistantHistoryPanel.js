import React, { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';

export default function AssistantHistoryPanel({ state, onOpen, onDelete, onRefresh, refreshing, onMore, onNewChat }) {
  const { colors } = useTheme();
  const [confirmId, setConfirmId] = useState(null);
  const styles = StyleSheet.create({
    panel: { flex: 1 },
    content: { padding: spacing.xl, paddingBottom: spacing.lg, gap: 14 },
    panelHeader: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
    newChatButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill, backgroundColor: colors.sageDeep, minHeight: 40 },
    newChatText: { fontFamily: typography.body.semibold, color: colors.onAccent, fontSize: 12 },
    title: { fontFamily: typography.display.fontFamily, color: colors.ink, fontSize: 19 },
    empty: { fontFamily: typography.body.fontFamily, fontSize: 13, color: colors.inkSoft, textAlign: 'center', marginTop: spacing.xl },
    conversation: {
      padding: spacing.md,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.paper,
      gap: spacing.sm,
    },
    openRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
    copy: { flex: 1 },
    conversationTitle: { fontFamily: typography.body.semibold, color: colors.ink, fontSize: 13 },
    date: { fontFamily: typography.body.fontFamily, color: colors.inkSoft, fontSize: 10.5, marginTop: 3 },
    deleteButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    text: { fontFamily: typography.body.fontFamily, color: colors.inkSoft, fontSize: 13, lineHeight: 19 },
    button: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill, minHeight: 40, justifyContent: 'center', alignItems: 'center' },
    buttonPrimary: { backgroundColor: colors.sageDeep },
    buttonSecondary: { borderWidth: 1, borderColor: colors.hairline, backgroundColor: colors.paper },
    buttonText: { fontFamily: typography.body.semibold, color: colors.inkSoft, fontSize: 12 },
    buttonTextPrimary: { color: colors.onAccent },
    buttonTextDestructive: { color: colors.error },
    confirmBox: { padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.creamDeep, gap: spacing.xs },
  });
  const button = (label, onPress, disabled = false, text = label, variant = 'secondary') => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      disabled={disabled} accessibilityState={{ disabled }} style={[styles.button, variant === 'primary' && styles.buttonPrimary, variant === 'secondary' && styles.buttonSecondary, disabled && { opacity: 0.5 }]}>
      <Text style={[styles.buttonText, variant === 'primary' && styles.buttonTextPrimary, variant === 'destructive' && styles.buttonTextDestructive]}>{text}</Text>
    </Pressable>
  );
  return (
    <ScrollView
      style={styles.panel}
      contentContainerStyle={styles.content}
      accessibilityLabel="Saved conversation history"
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl
        refreshing={refreshing}
        onRefresh={onRefresh}
        tintColor={colors.sageDeep}
        colors={[colors.sageDeep]}
        accessibilityLabel="Refresh conversation history"
      />}
    >
      <View style={styles.panelHeader}>
        <Text style={styles.title} accessibilityRole="header">Chat history</Text>
          <Pressable style={styles.newChatButton} onPress={onNewChat} accessibilityRole="button" accessibilityLabel="New Chat">
            <Ionicons name="add" size={16} color={colors.onAccent} />
            <Text style={styles.newChatText}>New Chat</Text>
          </Pressable>
      </View>
      {state.listStatus === 'loading' ? <ActivityIndicator accessibilityLabel="Loading history" /> : null}
      {state.listError ? <>
        <Text accessibilityRole="alert" style={styles.text}>{state.listError}</Text>
        {button('Retry history', onRefresh, refreshing, 'Retry')}
      </> : null}
      {!state.conversations.length && state.listStatus !== 'loading' && !state.listError
        ? <Text style={styles.empty}>No saved conversations yet.</Text> : null}
        {state.conversations.map((row) => (
          <View key={row.id} style={styles.conversation}>
            <View style={styles.row}>
              <Pressable style={styles.openRow} onPress={() => onOpen(row.id)} accessibilityRole="button" accessibilityLabel={`Open chat ${new Date(row.createdAt).toLocaleString()}`}>
                <Ionicons name="chatbubble-ellipses-outline" size={17} color={colors.sageDeep} />
                <View style={styles.copy}>
                  <Text style={styles.conversationTitle}>Conversation</Text>
                  <Text style={styles.date}>{new Date(row.createdAt).toLocaleString()}</Text>
                </View>
                <Ionicons name="chevron-forward" size={15} color={colors.inkFaint} />
              </Pressable>
              <Pressable style={styles.deleteButton} onPress={() => setConfirmId(row.id)} disabled={state.deleteStatus === 'loading'} accessibilityRole="button" accessibilityLabel={`Delete chat ${new Date(row.createdAt).toLocaleString()}`} accessibilityState={{ disabled: state.deleteStatus === 'loading' }}>
                <Ionicons name="trash-outline" size={16} color={colors.error} />
              </Pressable>
            </View>
            {confirmId === row.id ? <View style={styles.confirmBox}>
              <Text style={styles.text}>Delete this saved conversation?</Text>
              {button('Confirm delete conversation', () => { setConfirmId(null); onDelete(row.id); }, state.deleteStatus === 'loading')}
              {button('Cancel delete', () => setConfirmId(null))}
            </View> : null}
          </View>
        ))}
      {state.listPage.hasMore ? button('Load more history', onMore, state.listStatus === 'loading', 'Load more chats') : null}
      {state.deleteStatus === 'loading' ? <ActivityIndicator accessibilityLabel="Deleting conversation" /> : null}
      {state.deleteError ? <Text accessibilityRole="alert" style={styles.text}>{state.deleteError}</Text> : null}
      {state.error ? <Text accessibilityRole="alert" style={styles.text}>{state.error}</Text> : null}
    </ScrollView>
  );
}
