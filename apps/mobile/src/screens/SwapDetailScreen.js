import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import Badge from '../components/Badge';
import AddToListButton from '../components/AddToListButton';
import TopBar from '../components/TopBar';
import { defaultShoppingAmount } from '../utils/defaultUnit';
import { listedAmount } from '../utils/listedAmount';
import { useShoppingList } from '../context/ShoppingListContext';
import { isCanonicalIngredientId } from '../api/substitutionService';
import IngredientIcon from '../components/IngredientIcon';
import { computeSwapAmount, formatSwapRatio } from '../utils/swapRatio';
import { unitLabel } from '../api/recipeOptions';

// This screen presents only the source, substitute, contexts and notes returned
// by the catalog, plus its moderator-set ratio. No scientific property or photo is implied.
export default function SwapDetailScreen({ navigation, route }) {
  const { colors } = useTheme();
  const styles = makeStyles(colors);
  const insets = useSafeAreaInsets();
  const { addItem, isMutating, items: listItems } = useShoppingList();
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState(null);
  const sourceIngredient = route?.params?.sourceIngredient || null;
  const substitution = route?.params?.substitution || null;
  const substitute = substitution?.substitute || null;
  const sourceName = typeof sourceIngredient?.name === 'string' ? sourceIngredient.name.trim() : '';
  const substituteName = typeof substitute?.name === 'string' ? substitute.name.trim() : '';
  const sourceId = typeof sourceIngredient?.id === 'string' ? sourceIngredient.id.trim() : '';
  const relationSourceId = typeof substitution?.source?.id === 'string'
    ? substitution.source.id.trim()
    : '';
  const substituteId = typeof substitute?.id === 'string' ? substitute.id.trim() : '';
  const hasCatalogResult = Boolean(
    isCanonicalIngredientId(sourceId) &&
    sourceName &&
    isCanonicalIngredientId(substitution?.id) &&
    relationSourceId.toLowerCase() === sourceId.toLowerCase() &&
    isCanonicalIngredientId(substituteId) &&
    substituteName &&
    sourceId.toLowerCase() !== substituteId.toLowerCase()
  );

  // Never locked: the list merges by ingredient + unit, so adding again raises the total.
  const [cooldown, setCooldown] = useState(false);
  const cooldownTimer = useRef(null);
  useEffect(() => () => clearTimeout(cooldownTimer.current), []);
  const amount = hasCatalogResult ? computeSwapAmount(sourceIngredient, substitution.ratio) : null;
  const toAdd = amount || defaultShoppingAmount(substituteName);
  const inList = hasCatalogResult ? listedAmount(listItems, substituteId, toAdd.unit) : { listed: false, quantity: null };

  const addToList = async () => {
    setAddError(null);
    setAdding(true);
    let result;
    try {
      result = await addItem({ ingredientId: substituteId, unit: toAdd.unit, quantity: Number(toAdd.quantity) });
    } catch (err) {
      result = { ok: false };
    }
    setAdding(false);
    if (result?.ok) {
      setCooldown(true);
      clearTimeout(cooldownTimer.current);
      cooldownTimer.current = setTimeout(() => setCooldown(false), 1000);
    }
    if (!result?.ok) setAddError(result?.busy ? 'Another change is still saving. Try again in a moment.' : (result?.error || 'Couldn’t add that item. Please try again.'));
  };

  return (
    <View style={styles.root}>
      <TopBar mode="back" title="Substitution guidance" onBack={() => navigation.goBack()} />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.matchPill}>
          <Ionicons
            name={hasCatalogResult ? 'checkmark-circle-outline' : 'information-circle-outline'}
            size={15}
            color={colors.sageDeep}
          />
          <Text style={styles.matchText}>
            {hasCatalogResult ? 'LIVE CATALOG RESULT' : 'RESULT UNAVAILABLE'}
          </Text>
        </View>

        <View style={styles.pairCard}>
          <View style={styles.ingredientRow}>
            <View style={styles.ingredientIcon}>
              <IngredientIcon name={sourceName} size={24} />
            </View>
            <View style={styles.ingredientText}>
              <Text style={styles.blockLabel}>ORIGINAL INGREDIENT</Text>
              <Text style={styles.itemName} numberOfLines={2}>{sourceName || 'No ingredient selected'}</Text>
            </View>
          </View>

          <View style={styles.swapDivider}>
            <View style={styles.dividerLine} />
            <View style={styles.swapMark}>
              <Ionicons name="swap-vertical" size={16} color={colors.sageDeep} />
            </View>
            <View style={styles.dividerLine} />
          </View>

          <View style={styles.ingredientRow}>
            <View style={[styles.ingredientIcon, styles.substituteIcon]}>
              <IngredientIcon name={substituteName} size={24} />
            </View>
            <View style={styles.ingredientText}>
              <Text style={styles.blockLabel}>CATALOG SUBSTITUTE</Text>
              <Text style={styles.itemName} numberOfLines={2}>{substituteName || 'No substitute selected'}</Text>
            </View>
          </View>
        </View>

        {substitution?.contexts?.length ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Suggested context</Text>
            <View style={styles.contextRow}>
              {substitution.contexts.map((context) => (
                <Badge key={context} label={context} tone="sage" />
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.guidanceCard}>
          <View style={styles.guidanceHeader}>
            <Ionicons name="chatbubble-ellipses-outline" size={16} color={colors.sageDeep} />
            <Text style={styles.sectionTitle}>Catalog guidance</Text>
          </View>
          <Text style={styles.notesText}>
            {substitution?.notes || 'No additional notes are available for this catalog substitution.'}
          </Text>
          <View style={styles.disclosureRow}>
            <Ionicons name="information-circle-outline" size={15} color={colors.inkFaint} />
            <Text style={styles.disclosure}>
              {hasCatalogResult ? formatSwapRatio(substitution.ratio) : ''}
              {amount ? ` — about ${amount.quantity} ${unitLabel(amount.unit)} for your recipe amount.` : '. Adjust to taste.'}
            </Text>
          </View>
        </View>

        {!hasCatalogResult ? (
          <Text style={styles.unavailableText} accessibilityRole="alert">
            This substitute is no longer available. Return to Ingredient Swaps and refresh the catalog.
          </Text>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.lg }]}>
        <AddToListButton
          large
          label={amount ? `Add ${amount.quantity} ${unitLabel(amount.unit)}${inList.listed ? ' more' : ''} to Shopping` : inList.listed ? 'Add Substitute Again' : 'Add Substitute to Shopping'}
          onPress={addToList}
          busy={!hasCatalogResult || isMutating || adding}
          success={cooldown}
          accessibilityLabel={`Add ${substituteName || 'substitute'} to shopping list`}
        />
        {inList.listed ? (
          <Text style={styles.inListText}>
            {inList.quantity !== null ? `${inList.quantity} ${unitLabel(toAdd.unit)} already in your list` : 'Already in your list'}
          </Text>
        ) : null}
        {addError ? <Text style={styles.unavailableText} accessibilityRole="alert">{addError}</Text> : null}
      </View>

    </View>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.cream },
    inListText: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm, color: colors.sageDeep, textAlign: 'center', marginTop: spacing.xs },
    scroll: { padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.md },
    matchPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      alignSelf: 'flex-start',
      backgroundColor: colors.sagePale,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.md,
      paddingVertical: 6,
    },
    matchText: {
      fontFamily: typography.body.semibold,
      fontSize: 11,
      color: colors.sageDeep,
      letterSpacing: 0.4,
    },
    pairCard: {
      backgroundColor: colors.paper,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.hairline,
      padding: spacing.md,
    },
    ingredientRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    ingredientIcon: {
      width: 46,
      height: 46,
      borderRadius: radius.md,
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    substituteIcon: { backgroundColor: colors.sagePale },
    ingredientText: { flex: 1, gap: 2 },
    blockLabel: {
      fontFamily: typography.body.semibold,
      fontSize: 11,
      letterSpacing: 0.8,
      color: colors.inkFaint,
    },
    itemName: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.md,
      color: colors.ink,
    },
    swapDivider: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginVertical: spacing.sm },
    dividerLine: { flex: 1, height: 1, backgroundColor: colors.hairline },
    swapMark: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.sagePale,
      alignItems: 'center',
      justifyContent: 'center',
    },
    section: { gap: spacing.sm },
    sectionTitle: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.sm,
      color: colors.ink,
    },
    contextRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    guidanceCard: {
      backgroundColor: colors.paper,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.hairline,
      padding: spacing.md,
      gap: spacing.sm,
    },
    guidanceHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    notesText: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      lineHeight: 20,
      color: colors.inkSoft,
    },
    disclosureRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, paddingTop: spacing.xs },
    disclosure: {
      flex: 1,
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.xs,
      lineHeight: 16,
      color: colors.inkFaint,
    },
    unavailableText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.error,
      textAlign: 'center',
    },
    footer: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.md,
      borderTopWidth: 1,
      borderTopColor: colors.hairline,
      backgroundColor: colors.cream,
    },
  });
}
