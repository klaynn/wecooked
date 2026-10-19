import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet, Modal, Pressable, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import Badge from './Badge';
import { getSubstitutesFor } from '../api/substitutionService';
import { getSubstitutionErrorMessage } from '../api/substitutionErrors';

// Catalog lookup bottom-sheet. Default mode is informational; Cook Mode can
// opt into explicit session selection with onConfirmSelection. It never writes the
// shopping list, servings, or Favorites — it only displays what the backend
// returns for GET /api/v1/substitutions?sourceIngredientId=<id>.
//
// `ratio` is not requested/shown (see substitutionService.js): the backend
// gives no replacement-unit semantics, so the sheet shows canonical substitute
// names + optional notes + optional context tags only, plus an explicit
// "starting point, not exact amounts" footnote.
//
// Stale / lifecycle safety (all handled here):
//   - `genRef`      — monotonic, bumped on every effect run (fetch, cache hit,
//                     close). A `.then`/`.catch` whose captured `gen` is no
//                     longer current returns without touching state — a stale
//                     success cannot replace newer results, a stale error
//                     cannot clear them. There is NO shared "in-flight" ref: a
//                     settled request must never mutate state a newer request
//                     relies on.
//   - per-effect `cancelled` flag + the cleanup — switching ingredient / closing
//                     / unmounting abandons the in-flight request; no setState
//                     after unmount.
//   - render derives from `state` ONLY when `state.forId === ingredient.id`,
//                     otherwise it shows loading — so reopening for a different
//                     ingredient can never flash the previous ingredient's list,
//                     regardless of effect timing.
//   - de-dup of the realistic "impatient double-tap on the same row": the same
//                     `ingredient` object ref (from a stable `ingredientRows`
//                     memo) makes `setState`/re-render a no-op, and the string
//                     `ingredientId` effect dependency does not change, so the
//                     effect never re-runs and no second request is issued.
//                     Closing then reopening the same ingredient before its
//                     first response lands may issue one fresh (idempotent GET)
//                     request; the earlier one is dropped by `genRef`.
//
// `cacheRef` (a Map<ingredientId, substitutes[]>) is owned by the parent screen
// and survives sheet open/close and ingredient switches; it dies when the
// screen remounts (RecipeDetail container is keyed by recipeId). A cache hit
// renders instantly with no request.

const EMPTY_STATE = { forId: null, phase: 'loading', substitutes: [], error: null };

export default function SubstitutionsSheet({ visible, ingredient, cacheRef, onClose, onConfirmSelection, originalUsage, selectionKey = null }) {
  const { colors } = useTheme();
  const styles = makeStyles(colors);
  const insets = useSafeAreaInsets();

  const ingredientId = ingredient && ingredient.id ? String(ingredient.id) : null;

  const [state, setState] = useState(EMPTY_STATE);
  const [retryTick, setRetryTick] = useState(0);
  const [selection, setSelection] = useState(null);
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState('');
  const [confirmationError, setConfirmationError] = useState('');
  const selectionRef = useRef(null);
  const mountedRef = useRef(true);
  const requestKey = JSON.stringify([ingredientId, visible, retryTick, selectionKey]);
  const liveRequestRef = useRef(requestKey);
  liveRequestRef.current = requestKey;
  const selectionMode = typeof onConfirmSelection === 'function';

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; selectionRef.current = null; };
  }, []);

  const genRef = useRef(0);
  const localCacheRef = useRef(new Map());
  const cache = cacheRef && cacheRef.current ? cacheRef.current : localCacheRef.current;

  useEffect(() => {
    // Every run bumps the generation: any earlier in-flight request now fails
    // its `gen === genRef.current` check and is dropped on arrival.
    const gen = ++genRef.current;
    selectionRef.current = null;
    setSelection(null);
    setAmount('');
    setUnit('');
    setConfirmationError('');

    if (!visible || !ingredientId) {
      // Closing, or opened with nothing selected — nothing to load.
      return undefined;
    }

    // Cache hit — render immediately, issue no request.
    if (cache.has(ingredientId)) {
      setState({ forId: ingredientId, requestKey, phase: 'ready', substitutes: cache.get(ingredientId), error: null });
      return undefined;
    }

    let cancelled = false;
    setState({ forId: ingredientId, requestKey, phase: 'loading', substitutes: [], error: null });

    getSubstitutesFor(ingredientId)
      .then((res) => {
        if (cancelled || gen !== genRef.current) return;
        cache.set(ingredientId, res.substitutes);
        setState({ forId: ingredientId, requestKey, phase: 'ready', substitutes: res.substitutes, error: null });
      })
      .catch((err) => {
        if (cancelled || gen !== genRef.current) return;
        setState({
          forId: ingredientId,
          requestKey,
          phase: 'error',
          substitutes: [],
          error: getSubstitutionErrorMessage(err),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [visible, ingredientId, retryTick, cache, requestKey]);

  const retry = () => { genRef.current += 1; setRetryTick((t) => t + 1); };
  const close = () => {
    genRef.current += 1;
    selectionRef.current = null;
    onClose();
  };

  // Only trust `state` when it belongs to the ingredient currently being shown;
  // otherwise fall back to a loading view (covers the first frame after the
  // sheet is reopened for a different ingredient, before the effect runs).
  const current = visible && state.forId === ingredientId && state.requestKey === requestKey ? state : EMPTY_STATE;
  const candidate = selection?.requestKey === requestKey ? selection : null;
  const renderGeneration = genRef.current;
  const choose = (substitution) => {
    if (!mountedRef.current || !visible || liveRequestRef.current !== requestKey
      || genRef.current !== renderGeneration || !current.substitutes.includes(substitution)) return;
    const next = { requestKey, substitution };
    selectionRef.current = next;
    setSelection(next);
    setAmount('');
    setUnit('');
    setConfirmationError('');
  };
  const confirm = (guidanceOnly = false) => {
    if (!mountedRef.current || !visible || liveRequestRef.current !== requestKey
      || genRef.current !== renderGeneration || !candidate || selectionRef.current !== candidate) return;
    const quantity = amount.trim();
    const confirmedUnit = unit.trim();
    if (!guidanceOnly && (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(quantity)
      || quantity.length > 24 || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0
      || !confirmedUnit || confirmedUnit.length > 40 || /[\x00-\x1f\x7f]/.test(confirmedUnit))) {
      setConfirmationError('Enter a positive amount and a unit, or choose guidance only.');
      return;
    }
    selectionRef.current = null;
    onConfirmSelection({
      substitution: candidate.substitution,
      quantity: guidanceOnly ? null : quantity,
      unit: guidanceOnly ? null : confirmedUnit,
      quantityConfirmed: !guidanceOnly,
    });
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={close}
      statusBarTranslucent
    >
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdropFill} onPress={close} accessibilityRole="button" accessibilityLabel="Close substitutes" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]} accessibilityViewIsModal>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.eyebrow}>SUBSTITUTES FOR</Text>
              <Text style={styles.title} numberOfLines={2}>
                {ingredient && ingredient.name ? ingredient.name : 'this ingredient'}
              </Text>
            </View>
            <Pressable onPress={close} hitSlop={10} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="Close substitution finder">
              <Ionicons name="close" size={22} color={colors.inkSoft} />
            </Pressable>
          </View>

          <View style={styles.body}>
            {candidate && selectionMode ? (
              <ScrollView style={styles.scrollArea} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
                <Text style={styles.subName}>{candidate.substitution.substitute.name}</Text>
                <Text style={styles.noticeText}>Original: {originalUsage?.name || ingredient?.name}{originalUsage?.qty ? ` · ${originalUsage.qty}` : ''}</Text>
                <Text style={styles.subNotes}>Enter the amount you intend to use. This amount is user-confirmed and unverified; the catalog does not provide an equivalent amount.</Text>
                <Text style={styles.inputLabel}>Substitute quantity</Text>
                <TextInput style={styles.confirmInput} value={amount} onChangeText={(value) => { setAmount(value); setConfirmationError(''); }} keyboardType="decimal-pad" maxLength={24} accessibilityLabel="Substitute quantity" />
                <Text style={styles.inputLabel}>Substitute unit</Text>
                <TextInput style={styles.confirmInput} value={unit} onChangeText={(value) => { setUnit(value); setConfirmationError(''); }} maxLength={40} accessibilityLabel="Substitute unit" placeholder="e.g. g, cup, piece" placeholderTextColor={colors.inkSoft} />
                {!!confirmationError && <Text style={styles.confirmError} accessibilityRole="alert">{confirmationError}</Text>}
                <Pressable style={styles.selectBtn} onPress={() => confirm()} accessibilityRole="button" accessibilityLabel="Confirm substitution and amount">
                  <Text style={styles.selectText}>Confirm substitution and amount</Text>
                </Pressable>
                <Pressable style={styles.guidanceBtn} onPress={() => confirm(true)} accessibilityRole="button" accessibilityLabel="Use as guidance only, quantity unconfirmed">
                  <Text style={styles.retryText}>Use as guidance only — no confirmed quantity</Text>
                </Pressable>
                <Pressable style={styles.guidanceBtn} onPress={() => { selectionRef.current = null; setSelection(null); }} accessibilityRole="button" accessibilityLabel="Choose a different substitute">
                  <Text style={styles.retryText}>Choose a different substitute</Text>
                </Pressable>
              </ScrollView>
            ) : current.phase === 'loading' ? (
              <View style={styles.centerBlock}>
                <ActivityIndicator color={colors.sageDeep} accessibilityLabel="Loading substitutes" />
              </View>
            ) : current.phase === 'error' ? (
              <View style={styles.centerBlock}>
                <Ionicons name="cloud-offline-outline" size={26} color={colors.inkFaint} />
                <Text style={styles.noticeText}>{current.error}</Text>
                <Pressable style={styles.retryBtn} onPress={retry} hitSlop={8} accessibilityRole="button" accessibilityLabel="Retry substitutes">
                  <Ionicons name="refresh" size={14} color={colors.sageDeep} />
                  <Text style={styles.retryText}>Try again</Text>
                </Pressable>
              </View>
            ) : current.substitutes.length === 0 ? (
              <View style={styles.centerBlock}>
                <Ionicons name="swap-horizontal" size={26} color={colors.inkFaint} />
                <Text style={styles.noticeText}>No substitutions available.</Text>
              </View>
            ) : (
              <ScrollView
                style={styles.scrollArea}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.list}
              >
                {current.substitutes.map((s) => (
                  <View key={s.id || s.substitute.id} style={styles.card}>
                    <View style={styles.cardHeading}>
                      <View style={styles.subIcon}>
                        <Ionicons name="nutrition-outline" size={22} color={colors.sageDeep} />
                      </View>
                      <View style={styles.cardHeadingCopy}>
                        <Text style={styles.cardEyebrow}>CATALOG SUBSTITUTE</Text>
                        <Text style={styles.subName}>{s.substitute.name}</Text>
                      </View>
                    </View>
                    {s.contexts.length > 0 && (
                      <View style={styles.chipRow}>
                        {s.contexts.map((c) => (
                          <Badge key={c} label={c} tone="sage" />
                        ))}
                      </View>
                    )}
                    {s.notes ? <Text style={styles.subNotes}>{s.notes}</Text> : null}
                    <View style={styles.cardFooter}>
                      <Ionicons name="swap-horizontal" size={15} color={colors.sageDeep} />
                      <Text style={styles.cardFooterText}>Catalog guidance</Text>
                    </View>
                    {selectionMode && (
                      <Pressable style={styles.selectBtn} onPress={() => choose(s)} accessibilityRole="button" accessibilityLabel={`Select ${s.substitute.name}`}>
                        <Text style={styles.selectText}>Select substitute</Text>
                      </Pressable>
                    )}
                  </View>
                ))}
                <Text style={styles.footnote}>
                  Suggestions from the WeCooked catalog — a starting point, not exact amounts. Adjust
                  to taste.
                </Text>
              </ScrollView>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
    backdropFill: { ...StyleSheet.absoluteFill },
    sheet: {
      backgroundColor: colors.cream,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.lg,
      maxHeight: '80%',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      marginBottom: spacing.md,
    },
    headerText: { flex: 1, paddingRight: spacing.md },
    eyebrow: {
      fontFamily: typography.body.semibold,
      fontSize: 10,
      letterSpacing: 1,
      color: colors.inkFaint,
      marginBottom: 2,
    },
    title: {
      fontFamily: typography.display.fontFamily,
      fontSize: typography.sizes.xl,
      color: colors.ink,
    },
    closeBtn: { minWidth: 48, minHeight: 48, padding: spacing.xs, alignItems: 'center', justifyContent: 'center' },
    inputLabel: { fontFamily: typography.body.semibold, fontSize: 13, color: colors.ink },
    confirmInput: { minHeight: 48, borderWidth: 1, borderColor: colors.hairline, borderRadius: radius.md, padding: spacing.md, backgroundColor: colors.paper, fontFamily: typography.body.fontFamily, fontSize: 16, color: colors.ink },
    confirmError: { fontFamily: typography.body.medium, fontSize: 13, color: colors.error },
    selectBtn: { minHeight: 48, justifyContent: 'center', alignItems: 'center', padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.sageDeep },
    selectText: { fontFamily: typography.body.semibold, fontSize: 13, color: colors.onAccent, textAlign: 'center' },
    guidanceBtn: { minHeight: 48, justifyContent: 'center', alignItems: 'center', padding: spacing.sm },
    // `flexShrink: 1` lets the body (and the scroll area inside it) give up
    // height once the sheet hits its `maxHeight` clamp, so a long substitutes
    // list scrolls inside the sheet instead of overflowing it. RN defaults
    // `flexShrink` to 0, so this must be explicit.
    body: { minHeight: 140, flexShrink: 1 },
    scrollArea: { flexShrink: 1 },
    centerBlock: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: spacing.xxl,
      gap: spacing.md,
    },
    noticeText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.inkSoft,
      textAlign: 'center',
    },
    retryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderWidth: 1,
      borderColor: colors.hairline,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.lg,
      paddingVertical: 8,
    },
    retryText: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.sm,
      color: colors.sageDeep,
    },
    list: { paddingBottom: spacing.md, gap: spacing.sm },
    card: {
      backgroundColor: colors.paper,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.hairline,
      padding: spacing.md,
      gap: spacing.md,
    },
    cardHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    subIcon: {
      width: 46,
      height: 46,
      borderRadius: radius.md,
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cardHeadingCopy: { flex: 1 },
    cardEyebrow: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.xs,
      letterSpacing: 0.8,
      color: colors.inkFaint,
      marginBottom: 2,
    },
    subName: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.md,
      lineHeight: 20,
      color: colors.ink,
    },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    subNotes: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      lineHeight: 19,
      color: colors.inkSoft,
    },
    cardFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingTop: spacing.sm,
      borderTopWidth: 1,
      borderTopColor: colors.hairline,
    },
    cardFooterText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.xs,
      color: colors.sageDeep,
    },
    footnote: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.xs,
      lineHeight: 16,
      color: colors.inkFaint,
      marginTop: spacing.sm,
    },
  });
}
