import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import Badge from '../components/Badge';
import Button from '../components/Button';
import IngredientPickerModal from '../components/IngredientPickerModal';
import { useShoppingList } from '../context/ShoppingListContext';
import { isCanonicalIngredientId } from '../api/substitutionService';

// This screen presents only the source, substitute, contexts and notes returned
// by the catalog. It does not imply a ratio, scientific property or image data.
export default function SwapDetailScreen({ navigation, route }) {
  const { colors } = useTheme();
  const styles = makeStyles(colors);
  const insets = useSafeAreaInsets();
  const { addItem, isMutating } = useShoppingList();
  const [pickerVisible, setPickerVisible] = useState(false);
  const [added, setAdded] = useState(false);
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

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={styles.backRow}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Return to Ingredient Swaps"
        >
          <Ionicons name="arrow-back" size={18} color={colors.sageDeep} />
          <Text style={styles.backText}>Ingredient Swaps</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.eyebrow}>SUBSTITUTION DETAILS</Text>
        <Text style={styles.pageTitle}>A swap for your recipe</Text>
        <View style={styles.matchPill}>
          <Ionicons
            name={hasCatalogResult ? 'checkmark-circle-outline' : 'information-circle-outline'}
            size={16}
            color={colors.sageDeep}
          />
          <Text style={styles.matchText}>
            {hasCatalogResult ? 'LIVE CATALOG RESULT' : 'RESULT UNAVAILABLE'}
          </Text>
        </View>

        <View style={styles.pairCard}>
          <View style={styles.ingredientBlock}>
            <Text style={styles.blockLabel}>ORIGINAL INGREDIENT</Text>
            <View style={styles.ingredientRow}>
              <View style={styles.ingredientIcon}>
                <Ionicons name="nutrition-outline" size={26} color={colors.sageDeep} />
              </View>
              <Text style={styles.itemName}>{sourceName || 'No ingredient selected'}</Text>
            </View>
          </View>

          <View style={styles.swapDivider}>
            <View style={styles.dividerLine} />
            <View style={styles.swapMark}>
              <Ionicons name="swap-vertical" size={18} color={colors.sageDeep} />
            </View>
            <View style={styles.dividerLine} />
          </View>

          <View style={styles.ingredientBlock}>
            <Text style={styles.blockLabel}>CATALOG SUBSTITUTE</Text>
            <View style={styles.ingredientRow}>
              <View style={[styles.ingredientIcon, styles.substituteIcon]}>
                <Ionicons name="nutrition-outline" size={26} color={colors.sageDeep} />
              </View>
              <Text style={styles.itemName}>{substituteName || 'No substitute selected'}</Text>
            </View>
          </View>
        </View>

        {substitution?.contexts?.length ? (
          <View style={styles.contextSection}>
            <Text style={styles.sectionTitle}>Suggested context</Text>
            <View style={styles.contextRow}>
              {substitution.contexts.map((context) => (
                <Badge key={context} label={context} tone="sage" style={styles.contextBadge} />
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.guidanceCard}>
          <View style={styles.guidanceHeader}>
            <View style={styles.guidanceIcon}>
              <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.sageDeep} />
            </View>
            <Text style={styles.sectionTitle}>Catalog guidance</Text>
          </View>
          <Text style={styles.notesText}>
            {substitution?.notes || 'No additional notes are available for this catalog substitution.'}
          </Text>
          <View style={styles.disclosureRow}>
            <Ionicons name="information-circle-outline" size={16} color={colors.inkFaint} />
            <Text style={styles.disclosure}>
              No replacement ratio, confidence score, or automatic recipe conversion is assumed.
            </Text>
          </View>
        </View>

        <Button
          title={added ? 'Added to Shopping List' : 'Add Substitute to Shopping'}
          variant="primary"
          onPress={() => setPickerVisible(true)}
          disabled={!hasCatalogResult || isMutating || added}
          style={styles.shoppingButton}
        />
        {!hasCatalogResult ? (
          <Text style={styles.unavailableText} accessibilityRole="alert">
            This substitute is no longer available. Return to Ingredient Swaps and refresh the catalog.
          </Text>
        ) : null}
      </ScrollView>

      <IngredientPickerModal
        visible={pickerVisible}
        lockedIngredient={hasCatalogResult ? { id: substituteId, name: substituteName } : null}
        onClose={() => setPickerVisible(false)}
        onAdd={addItem}
        onAdded={() => setAdded(true)}
      />
    </View>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.cream },
    header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
    backRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 40 },
    backText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.sageDeep,
    },
    scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl },
    eyebrow: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.xs,
      color: colors.inkFaint,
      letterSpacing: 1,
      marginBottom: spacing.xs,
    },
    pageTitle: {
      fontFamily: typography.display.fontFamily,
      fontSize: 20,
      lineHeight: 26,
      color: colors.ink,
      marginBottom: spacing.md,
    },
    matchPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      alignSelf: 'flex-start',
      backgroundColor: colors.sagePale,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.md,
      paddingVertical: 7,
      marginBottom: spacing.lg,
    },
    matchText: {
      fontFamily: typography.body.semibold,
      fontSize: 10,
      color: colors.sageDeep,
      letterSpacing: 0.4,
    },
    pairCard: {
      backgroundColor: colors.paper,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.hairline,
      padding: spacing.md,
      marginBottom: spacing.sm,
    },
    ingredientBlock: { gap: spacing.sm },
    blockLabel: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.xs,
      color: colors.inkFaint,
      letterSpacing: 0.8,
    },
    ingredientRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    ingredientIcon: {
      width: 46,
      height: 46,
      flexShrink: 0,
      borderRadius: radius.md,
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    substituteIcon: { backgroundColor: colors.creamDeep },
    itemName: {
      flex: 1,
      fontFamily: typography.body.semibold,
      fontSize: 15,
      lineHeight: 20,
      color: colors.ink,
    },
    swapDivider: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginVertical: spacing.md },
    dividerLine: { flex: 1, height: 1, backgroundColor: colors.hairline },
    swapMark: {
      width: 32,
      height: 32,
      borderRadius: radius.pill,
      backgroundColor: colors.sagePale,
      alignItems: 'center',
      justifyContent: 'center',
    },
    contextSection: { marginBottom: spacing.lg },
    sectionTitle: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.md,
      color: colors.ink,
    },
    contextRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
    contextBadge: { paddingHorizontal: spacing.md },
    guidanceCard: {
      backgroundColor: colors.paper,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.hairline,
      padding: spacing.lg,
    },
    guidanceHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
    guidanceIcon: {
      width: 34,
      height: 34,
      borderRadius: radius.pill,
      backgroundColor: colors.sagePale,
      alignItems: 'center',
      justifyContent: 'center',
    },
    notesText: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      lineHeight: 20,
      color: colors.ink,
    },
    disclosureRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, marginTop: spacing.md },
    disclosure: {
      flex: 1,
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.xs,
      lineHeight: 17,
      color: colors.inkFaint,
    },
    shoppingButton: { marginTop: spacing.lg },
    unavailableText: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      lineHeight: 19,
      color: colors.error,
      marginTop: spacing.md,
    },
  });
}
