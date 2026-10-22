import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import Badge from '../components/Badge';
import TopBar from '../components/TopBar';
import { getSubstitutesFor, isCanonicalIngredientId } from '../api/substitutionService';
import { getSubstitutionErrorMessage } from '../api/substitutionErrors';
import { unitLabel } from '../api/recipeOptions';
import { computeSwapAmount, formatSwapRatio } from '../utils/swapRatio';
import IngredientIcon from '../components/IngredientIcon';

const PAGE_SIZE = 5;

// Full-screen swap picker opened from Cook Mode's "Gather your ingredients".
// It never writes the shopping list, servings or recipe. "Use this swap" applies
// the moderator's catalog ratio to the original amount (no typing) and returns to
// the EXISTING Cook Mode screen with popTo, so its checklist state is kept and no
// second Cook Mode is pushed. The choice travels as plain route params tagged with
// the request token Cook Mode issued; Cook Mode decides whether it still applies.
export default function CookSwapScreen({ navigation, route }) {
  const { colors } = useTheme();
  const styles = makeStyles(colors);
  const insets = useSafeAreaInsets();
  const params = route?.params || {};
  const ingredient = params.ingredient || {};
  const ingredientId = isCanonicalIngredientId(ingredient.ingredientId) ? ingredient.ingredientId.trim() : null;
  const name = typeof ingredient.name === 'string' && ingredient.name ? ingredient.name : 'this ingredient';

  const [state, setState] = useState({ phase: 'loading', substitutes: [], error: null });
  const [retryTick, setRetryTick] = useState(0);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState({});
  const generation = useRef(0);

  useEffect(() => {
    const gen = ++generation.current;
    if (!ingredientId) {
      setState({ phase: 'error', substitutes: [], error: 'This ingredient has no catalog entry to look up.' });
      return undefined;
    }
    setState({ phase: 'loading', substitutes: [], error: null });
    getSubstitutesFor(ingredientId).then(
      (result) => {
        if (gen !== generation.current) return;
        setState({ phase: 'ready', substitutes: result.substitutes, error: null });
      },
      (error) => {
        if (gen !== generation.current) return;
        setState({ phase: 'error', substitutes: [], error: getSubstitutionErrorMessage(error) });
      },
    );
    return () => { generation.current += 1; };
  }, [ingredientId, retryTick]);

  // Ratio-derived amount for this ingredient, or null when the original has no
  // measurable amount (to taste, unknown unit) — then the ratio is guidance only.
  const amountFor = (item) => computeSwapAmount(ingredient, item.ratio);

  const apply = (item) => {
    const amount = amountFor(item);
    const selection = amount
      ? { substitution: item, quantity: amount.quantity, unit: amount.unit, quantityConfirmed: true }
      : { substitution: item, quantity: null, unit: null, quantityConfirmed: false };
    navigation.popTo('CookMode', {
      swapResult: { requestToken: params.requestToken, usageKey: params.usageKey, selection },
    }, { merge: true });
  };

  const shown = state.substitutes.slice(0, visibleCount);
  const remaining = state.substitutes.length - shown.length;

  return (
    <View style={styles.root}>
      <TopBar
        mode="back"
        title="Ingredient Swaps"
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xxl }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.eyebrow}>SWAPS FOR</Text>
        <Text style={styles.title} accessibilityRole="header">{name}</Text>
        {ingredient.qty ? <Text style={styles.original}>Original amount: {ingredient.qty}</Text> : null}

        {state.phase === 'loading' ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.sageDeep} accessibilityLabel="Loading substitutes" />
          </View>
        ) : state.phase === 'error' ? (
          <View style={styles.center}>
            <Ionicons name="cloud-offline-outline" size={26} color={colors.inkFaint} />
            <Text style={styles.centerText}>{state.error}</Text>
            {ingredientId ? (
              <Pressable
                style={styles.retry}
                onPress={() => setRetryTick((tick) => tick + 1)}
                accessibilityRole="button"
                accessibilityLabel="Retry substitutes"
              >
                <Ionicons name="refresh" size={14} color={colors.sageDeep} />
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            ) : null}
          </View>
        ) : state.substitutes.length === 0 ? (
          <View style={styles.center}>
            <Ionicons name="swap-horizontal" size={26} color={colors.inkFaint} />
            <Text style={styles.centerText}>No substitutions available.</Text>
          </View>
        ) : (
          <View>
            <Text style={styles.count}>
              {state.substitutes.length} {state.substitutes.length === 1 ? 'option' : 'options'}
            </Text>
            {shown.map((item) => {
              const key = item.id || item.substitute.id;
              const open = !!expanded[key];
              const primary = item.contexts[0] || 'Catalog';
              return (
                <Pressable
                  key={key}
                  style={[styles.card, open && styles.cardOpen]}
                  onPress={() => setExpanded((current) => ({ ...current, [key]: !open }))}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityLabel={`${item.substitute.name}, ${primary}`}
                >
                  <View style={styles.cardHead}>
                    <View style={styles.icon}>
                      <IngredientIcon name={item.substitute.name} size={26} />
                    </View>
                    <View style={styles.cardHeadText}>
                      <View style={styles.titleRow}>
                        <Text style={styles.subName} numberOfLines={2}>{item.substitute.name}</Text>
                        <Badge label={primary} tone="sage" />
                      </View>
                      <Text style={styles.note} numberOfLines={open ? undefined : 1}>
                        {item.notes || 'Catalog substitution option.'}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.cardFoot}>
                    <View style={styles.guidanceChip}>
                      <Ionicons name="swap-horizontal" size={12} color={colors.sageDeep} />
                      <Text style={styles.guidanceChipText}>
                        {amountFor(item) ? `≈ ${amountFor(item).quantity} ${unitLabel(amountFor(item).unit)}` : formatSwapRatio(item.ratio)}
                      </Text>
                    </View>
                    <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.inkFaint} />
                  </View>
                  {open ? (
                    <>
                      {item.contexts.length > 1 ? (
                        <View style={styles.chipRow}>
                          {item.contexts.slice(1).map((context) => <Badge key={context} label={context} tone="sage" />)}
                        </View>
                      ) : null}
                      <Text style={styles.note}>
                        {formatSwapRatio(item.ratio)}
                        {amountFor(item) ? ` — about ${amountFor(item).quantity} ${unitLabel(amountFor(item).unit)} for your ${ingredient.qty}.` : '.'}
                      </Text>
                      <Pressable
                        style={styles.select}
                        onPress={() => apply(item)}
                        accessibilityRole="button"
                        accessibilityLabel={`Select ${item.substitute.name}`}
                      >
                        <Ionicons name="swap-horizontal" size={15} color={colors.onAccent} />
                        <Text style={styles.selectText}>Use this swap</Text>
                      </Pressable>
                    </>
                  ) : null}
                </Pressable>
              );
            })}
            {remaining > 0 ? (
              <Pressable
                style={styles.showMore}
                onPress={() => setVisibleCount((count) => count + PAGE_SIZE)}
                accessibilityRole="button"
                accessibilityLabel={`Show ${Math.min(PAGE_SIZE, remaining)} more swaps`}
              >
                <Text style={styles.showMoreText}>Show more ({remaining} left)</Text>
              </Pressable>
            ) : null}
            <Text style={styles.footnote}>
              Amounts come from the WeCooked catalog ratio applied to your recipe. Adjust to taste.
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.cream },
    scroll: { padding: spacing.lg },
    eyebrow: { fontFamily: typography.body.semibold, fontSize: 11, letterSpacing: 1, color: colors.inkFaint },
    title: { fontFamily: typography.display.fontFamily, fontSize: typography.sizes.xl, color: colors.ink, marginTop: 2 },
    original: { marginTop: spacing.xs, fontFamily: typography.body.fontFamily, fontSize: typography.sizes.sm, color: colors.inkSoft },
    count: { marginTop: spacing.md, marginBottom: spacing.sm, fontFamily: typography.body.fontFamily, fontSize: typography.sizes.sm, color: colors.inkSoft },
    center: { alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xxl, gap: spacing.md },
    centerText: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm, color: colors.inkSoft, textAlign: 'center' },
    retry: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.hairline, borderRadius: radius.pill, paddingHorizontal: spacing.lg, minHeight: 44 },
    retryText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.sm, color: colors.sageDeep },
    card: { marginTop: spacing.md, backgroundColor: colors.paper, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.hairline, padding: spacing.md, gap: spacing.sm },
    cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    cardHeadText: { flex: 1 },
    icon: { width: 46, height: 46, borderRadius: radius.md, backgroundColor: colors.creamDeep, alignItems: 'center', justifyContent: 'center' },
    titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
    cardOpen: { borderColor: colors.sageDeep },
    cardFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    guidanceChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.sagePale },
    guidanceChipText: { fontFamily: typography.body.medium, fontSize: 11, color: colors.sageDeep },
    cardEyebrow: { fontFamily: typography.body.semibold, fontSize: 11, letterSpacing: 0.8, color: colors.inkFaint },
    subName: { flexShrink: 1, fontFamily: typography.body.semibold, fontSize: typography.sizes.md, color: colors.ink },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    note: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.sm, lineHeight: 19, color: colors.inkSoft },
    more: { marginTop: 2, fontFamily: typography.body.semibold, fontSize: typography.sizes.xs, color: colors.sageDeep },
    select: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, borderRadius: radius.pill, backgroundColor: colors.sageDeep },
    selectText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.sm, color: colors.onAccent },
    showMore: { marginTop: spacing.md, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: colors.sageDeep },
    showMoreText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.sm, color: colors.sageDeep },
    footnote: { marginTop: spacing.lg, fontFamily: typography.body.fontFamily, fontSize: typography.sizes.xs, lineHeight: 16, color: colors.inkFaint },
    fieldLabel: { marginTop: spacing.lg, marginBottom: spacing.xs, fontFamily: typography.body.medium, fontSize: typography.sizes.sm, color: colors.inkSoft },
    input: { height: 48, paddingHorizontal: spacing.md, backgroundColor: colors.paper, borderRadius: radius.md, borderWidth: 1, borderColor: colors.hairline, fontFamily: typography.body.fontFamily, fontSize: typography.sizes.base, color: colors.ink },
    unitGroup: { marginBottom: spacing.xs },
    unitGroupLabel: { marginBottom: 4, fontFamily: typography.body.medium, fontSize: typography.sizes.xs, color: colors.inkFaint },
    unitRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    unitChip: { paddingHorizontal: spacing.md, minHeight: 40, justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: colors.hairline, backgroundColor: colors.paper },
    unitChipActive: { backgroundColor: colors.sageDeep, borderColor: colors.sageDeep },
    unitChipText: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm, color: colors.inkSoft },
    unitChipTextActive: { color: colors.onAccent },
    errorText: { marginTop: spacing.md, fontFamily: typography.body.medium, fontSize: typography.sizes.sm, color: colors.error },
    primary: { marginTop: spacing.lg, minHeight: 48, borderRadius: radius.pill, backgroundColor: colors.sageDeep, alignItems: 'center', justifyContent: 'center' },
    primaryText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.base, color: colors.onAccent },
    secondary: { marginTop: spacing.sm, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    secondaryText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.sm, color: colors.sageDeep },
  });
}
