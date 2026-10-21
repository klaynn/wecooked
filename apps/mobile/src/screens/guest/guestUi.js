import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import RecipeImage from '../../components/RecipeImage';
import { useTheme } from '../../theme/ThemeContext';
import { typography, spacing, radius } from '../../theme/theme';
import { useGuest } from '../../context/GuestContext';
import { recipeBadges, recipeTimeLabel } from '../../utils/recipe';

// Shared pieces of the read-only guest surface. Nothing here reads a session,
// a token or any signed-in context: a guest can look, never change anything.

// Copy for every action a guest can attempt but not perform. Each opens the
// same gate; none of them calls the API.
export const GATED_ACTIONS = Object.freeze({
  save: { icon: 'heart-outline', title: 'Save this recipe', body: 'Create a free account to save recipes to your favorites and collections.' },
  plan: { icon: 'calendar-outline', title: 'Plan this meal', body: 'Create a free account to add recipes to your weekly meal plan.' },
  shop: { icon: 'cart-outline', title: 'Build a grocery list', body: 'Create a free account to add ingredients to your grocery list.' },
  cook: { icon: 'flame-outline', title: 'Start Cook Mode', body: 'Create a free account to cook step by step and keep your cooking history.' },
  review: { icon: 'star-outline', title: 'Rate and review', body: 'Create a free account to rate and review recipes.' },
  generic: { icon: 'person-outline', title: 'Create a free account', body: 'Accounts keep your saved recipes, meal plans and grocery lists with you.' },
});

/** Loads once on mount (and when `deps` change); exposes loading / error / retry. */
export function useGuestLoad(load, deps) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const run = useRef(0);

  const execute = useCallback(() => {
    const ticket = ++run.current;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    load().then(
      (data) => { if (ticket === run.current) setState({ loading: false, error: null, data }); },
      (error) => { if (ticket === run.current) setState({ loading: false, error, data: null }); }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    execute();
    return () => { run.current += 1; };
  }, [execute]);

  return { ...state, retry: execute };
}

export function guestErrorMessage(error) {
  if (error?.isNetworkError) return 'Unable to reach WeCooked. Check your connection and try again.';
  if (error?.isRateLimited) return 'Too many requests. Please wait a moment and try again.';
  if (error?.isNotFound) return 'That recipe is not available.';
  return 'Something went wrong. Please try again.';
}

export function StateView({ loading, error, empty, emptyText, onRetry }) {
  const { colors } = useTheme();
  if (loading) {
    return (
      <View style={styles.center} accessibilityLabel="Loading">
        <ActivityIndicator color={colors.sageDeep} />
      </View>
    );
  }
  if (error) {
    return (
      <View style={styles.center}>
        <Text style={[styles.stateText, { color: colors.inkSoft }]}>{guestErrorMessage(error)}</Text>
        {onRetry ? (
          <Pressable onPress={onRetry} accessibilityRole="button" style={[styles.retry, { borderColor: colors.hairline }]}>
            <Text style={[styles.retryText, { color: colors.sageDeep }]}>Try again</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  if (empty) {
    return (
      <View style={styles.center}>
        <Text style={[styles.stateText, { color: colors.inkSoft }]}>{emptyText}</Text>
      </View>
    );
  }
  return null;
}

export function GuestRecipeCard({ recipe, onPress }) {
  const { colors } = useTheme();
  const badges = recipeBadges(recipe).slice(0, 2);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${recipe.title}, ${recipeTimeLabel(recipe)}`}
      style={({ pressed }) => [styles.card, { backgroundColor: colors.paper, borderColor: colors.hairline }, pressed && { opacity: 0.85 }]}
    >
      <RecipeImage source={recipe.imageUrl} style={styles.cardImage} resizeMode="cover" />
      <View style={styles.cardBody}>
        <Text style={[styles.cardTitle, { color: colors.ink }]} numberOfLines={2}>{recipe.title}</Text>
        <View style={styles.cardMeta}>
          <Ionicons name="time-outline" size={13} color={colors.inkFaint} />
          <Text style={[styles.cardMetaText, { color: colors.inkSoft }]}>{recipeTimeLabel(recipe)}</Text>
          {recipe.ratingSummary && recipe.ratingSummary.ratingCount > 0 ? (
            <>
              <Ionicons name="star" size={12} color={colors.stone} />
              <Text style={[styles.cardMetaText, { color: colors.inkSoft }]}>
                {recipe.ratingSummary.averageRating.toFixed(1)}
              </Text>
            </>
          ) : null}
        </View>
        {badges.length ? (
          <Text style={[styles.cardBadges, { color: colors.inkFaint }]} numberOfLines={1}>{badges.join(' · ')}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** The one place a guest is asked to sign up. It makes no network call. */
export function GuestGateSheet({ action, onClose }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { leaveGuestTo } = useGuest();
  const copy = GATED_ACTIONS[action] || GATED_ACTIONS.generic;

  return (
    <Modal visible={Boolean(action)} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { backgroundColor: colors.cream, paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={[styles.sheetIcon, { backgroundColor: colors.sagePale }]}>
          <Ionicons name={copy.icon} size={22} color={colors.sageDeep} />
        </View>
        <Text style={[styles.sheetTitle, { color: colors.ink }]}>{copy.title}</Text>
        <Text style={[styles.sheetBody, { color: colors.inkSoft }]}>{copy.body}</Text>
        <Pressable
          style={[styles.primary, { backgroundColor: colors.sageDeep }]}
          onPress={() => { onClose(); leaveGuestTo('Register'); }}
          accessibilityRole="button"
          accessibilityLabel="Create account"
        >
          <Text style={[styles.primaryText, { color: colors.onAccent }]}>Create Account</Text>
        </Pressable>
        <Pressable
          style={styles.secondary}
          hitSlop={8}
          onPress={() => { onClose(); leaveGuestTo('Login'); }}
          accessibilityRole="button"
          accessibilityLabel="Log in"
        >
          <Text style={[styles.secondaryText, { color: colors.ink }]}>I already have an account</Text>
        </Pressable>
        <Pressable style={styles.secondary} hitSlop={8} onPress={onClose} accessibilityRole="button" accessibilityLabel="Keep browsing">
          <Text style={[styles.secondaryText, { color: colors.inkSoft }]}>Keep browsing</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

/** Slim banner that keeps the signed-out state visible on every guest screen. */
export function GuestBanner({ onJoin }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.banner, { backgroundColor: colors.sagePale, borderColor: colors.hairline }]}>
      <Ionicons name="eye-outline" size={14} color={colors.sageDeep} />
      <Text style={[styles.bannerText, { color: colors.inkSoft }]} numberOfLines={1}>Browsing as a guest</Text>
      <Pressable onPress={onJoin} hitSlop={8} accessibilityRole="button" accessibilityLabel="Create a free account">
        <Text style={[styles.bannerLink, { color: colors.sageDeep }]}>Join free</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', padding: spacing.xxl, gap: spacing.md },
  stateText: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.base, textAlign: 'center' },
  retry: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  retryText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.base },

  card: { flexDirection: 'row', borderWidth: 1, borderRadius: radius.lg, overflow: 'hidden', marginBottom: spacing.md },
  cardImage: { width: 96, height: 96 },
  cardBody: { flex: 1, padding: spacing.md, justifyContent: 'center', gap: 4 },
  cardTitle: { fontFamily: typography.display.fontFamily, fontSize: typography.sizes.md },
  cardMeta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  cardMetaText: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm },
  cardBadges: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.xs },

  backdrop: { flex: 1 },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  sheetIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs },
  sheetTitle: { fontFamily: typography.display.fontFamilyBold, fontSize: typography.sizes.xl, textAlign: 'center' },
  sheetBody: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.base, lineHeight: 21, textAlign: 'center', marginBottom: spacing.md },
  primary: { alignSelf: 'stretch', height: 50, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.md },
  secondary: { paddingVertical: spacing.sm },
  secondaryText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.base },

  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    alignSelf: 'flex-start',
  },
  bannerText: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm },
  bannerLink: { fontFamily: typography.body.bold, fontSize: typography.sizes.sm },
});
