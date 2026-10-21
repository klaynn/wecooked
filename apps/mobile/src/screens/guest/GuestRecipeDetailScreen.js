import React, { useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import RecipeImage from '../../components/RecipeImage';
import { useTheme } from '../../theme/ThemeContext';
import { typography, spacing, radius } from '../../theme/theme';
import { getRecipe } from '../../api/publicCatalogService';
import { unitLabel } from '../../api/recipeOptions';
import { recipeBadges, recipeTimeLabel } from '../../utils/recipe';
import { GuestGateSheet, StateView, useGuestLoad } from './guestUi';

// Read-only recipe: ingredients and steps are fully readable. Every action
// that would store something (save, plan, shop, cook, review) opens the
// account gate instead of calling the API. Tapping an ingredient opens the
// read-only swaps for it.
export default function GuestRecipeDetailScreen({ navigation, route }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const recipeId = route?.params?.recipeId;
  const [gate, setGate] = useState(null);
  const { loading, error, data: recipe, retry } = useGuestLoad(() => getRecipe(recipeId), [recipeId]);

  return (
    <View style={[styles.root, { backgroundColor: colors.cream }]}>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 120 }} showsVerticalScrollIndicator={false}>
        <View>
          <RecipeImage source={recipe?.imageUrl} style={styles.hero} resizeMode="cover" />
          <Pressable
            onPress={() => navigation.goBack()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            style={[styles.back, { top: insets.top + spacing.sm, backgroundColor: colors.paper }]}
          >
            <Ionicons name="chevron-back" size={20} color={colors.ink} />
          </Pressable>
        </View>

        <StateView loading={loading} error={error} onRetry={retry} />

        {recipe ? (
          <View style={styles.body}>
            <Text style={[styles.title, { color: colors.ink }]} accessibilityRole="header">{recipe.title}</Text>
            <Text style={[styles.meta, { color: colors.inkSoft }]}>
              {[recipeTimeLabel(recipe), recipe.servings ? `${recipe.servings} servings` : null, ...recipeBadges(recipe)]
                .filter(Boolean).join(' · ')}
            </Text>
            {recipe.description ? <Text style={[styles.desc, { color: colors.inkSoft }]}>{recipe.description}</Text> : null}

            <Text style={[styles.section, { color: colors.ink }]} accessibilityRole="header">Ingredients</Text>
            {recipe.ingredients.map((entry, index) => (
              <Pressable
                key={`${entry.ingredient.id}-${index}`}
                onPress={() => navigation.navigate('GuestSwapsFor', {
                  ingredientId: entry.ingredient.id,
                  ingredientName: entry.ingredient.name,
                })}
                accessibilityRole="button"
                accessibilityLabel={`${entry.ingredient.name}, see swaps`}
                style={[styles.row, { borderColor: colors.hairline }]}
              >
                <Text style={[styles.rowText, { color: colors.ink }]}>
                  {[entry.quantity, entry.unit ? unitLabel(entry.unit) : null].filter((v) => v !== null && v !== '').join(' ')}
                  {entry.quantity !== null || entry.unit ? ' ' : ''}
                  {entry.ingredient.name}
                  {entry.optional ? ' (optional)' : ''}
                </Text>
                <Ionicons name="swap-horizontal" size={15} color={colors.inkFaint} />
              </Pressable>
            ))}

            <Text style={[styles.section, { color: colors.ink }]} accessibilityRole="header">Steps</Text>
            {recipe.instructions.map((step, index) => (
              <View key={index} style={styles.step}>
                <View style={[styles.stepNo, { backgroundColor: colors.sagePale }]}>
                  <Text style={[styles.stepNoText, { color: colors.sageDeep }]}>{index + 1}</Text>
                </View>
                <Text style={[styles.stepText, { color: colors.ink }]}>{step}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>

      {recipe ? (
        <View style={[styles.bar, { backgroundColor: colors.cream, borderColor: colors.hairline, paddingBottom: insets.bottom + spacing.md }]}>
          <BarButton icon="heart-outline" label="Save" colors={colors} onPress={() => setGate('save')} />
          <BarButton icon="calendar-outline" label="Plan" colors={colors} onPress={() => setGate('plan')} />
          <BarButton icon="cart-outline" label="Shop" colors={colors} onPress={() => setGate('shop')} />
          <Pressable
            onPress={() => setGate('cook')}
            accessibilityRole="button"
            accessibilityLabel="Start Cook Mode"
            style={[styles.cook, { backgroundColor: colors.sageDeep }]}
          >
            <Ionicons name="flame-outline" size={16} color={colors.onAccent} />
            <Text style={[styles.cookText, { color: colors.onAccent }]}>Cook</Text>
          </Pressable>
        </View>
      ) : null}
      <GuestGateSheet action={gate} onClose={() => setGate(null)} />
    </View>
  );
}

function BarButton({ icon, label, colors, onPress }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.barBtn}>
      <Ionicons name={icon} size={20} color={colors.inkSoft} />
      <Text style={[styles.barLabel, { color: colors.inkSoft }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  hero: { width: '100%', height: 260 },
  back: { position: 'absolute', left: spacing.lg, width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  body: { padding: spacing.xl, gap: spacing.sm },
  title: { fontFamily: typography.display.fontFamilyBold, fontSize: 28, lineHeight: 34 },
  meta: { fontFamily: typography.body.medium, fontSize: typography.sizes.base },
  desc: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.base, lineHeight: 21, marginTop: spacing.xs },
  section: { fontFamily: typography.display.fontFamily, fontSize: typography.sizes.xl, marginTop: spacing.xl, marginBottom: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  rowText: { flex: 1, fontFamily: typography.body.fontFamily, fontSize: typography.sizes.md },
  step: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  stepNo: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  stepNoText: { fontFamily: typography.body.bold, fontSize: typography.sizes.sm },
  stepText: { flex: 1, fontFamily: typography.body.fontFamily, fontSize: typography.sizes.md, lineHeight: 22 },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  barBtn: { alignItems: 'center', gap: 2, minWidth: 44 },
  barLabel: { fontFamily: typography.body.medium, fontSize: typography.sizes.xs },
  cook: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, height: 46, borderRadius: radius.pill },
  cookText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.md },
});
