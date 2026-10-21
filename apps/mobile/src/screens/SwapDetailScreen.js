import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import Badge from '../components/Badge';
import Button from '../components/Button';
import TopBar from '../components/TopBar';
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
              <Ionicons name="nutrition-outline" size={22} color={colors.sageDeep} />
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
              <Ionicons name="nutrition-outline" size={22} color={colors.sageDeep} />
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
              No replacement ratio, confidence score, or automatic recipe conversion is assumed.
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
        <Button
          title={added ? 'Added to Shopping List' : 'Add Substitute to Shopping'}
          variant="primary"
          onPress={() => setPickerVisible(true)}
          disabled={!hasCatalogResult || isMutating || added}
        />
      </View>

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
      fontSize: 10,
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
