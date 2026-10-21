import React from 'react';
import { View, Text, FlatList, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeContext';
import { typography, spacing, radius } from '../../theme/theme';
import { listSubstitutions } from '../../api/publicCatalogService';
import { StateView, useGuestLoad } from './guestUi';

// Read-only catalog substitutions. Opened as a tab it lists the latest swaps;
// opened from a recipe ingredient (params.ingredientId) it lists what can be
// used instead of that ingredient. The app never shows a ratio, because the
// catalog attaches no unit semantics to it.
export default function GuestSwapsScreen({ navigation, route }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const ingredientId = route?.params?.ingredientId;
  const ingredientName = route?.params?.ingredientName;
  const { loading, error, data, retry } = useGuestLoad(
    () => listSubstitutions({ sourceIngredientId: ingredientId }),
    [ingredientId]
  );
  const items = data?.substitutions || [];

  return (
    <View style={[styles.root, { backgroundColor: colors.cream, paddingTop: insets.top + spacing.lg }]}>
      <View style={styles.head}>
        {ingredientId ? (
          <Pressable onPress={() => navigation.goBack()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Go back">
            <Ionicons name="chevron-back" size={22} color={colors.ink} />
          </Pressable>
        ) : null}
        <Text style={[styles.title, { color: colors.ink }]} accessibilityRole="header" numberOfLines={2}>
          {ingredientName ? `Instead of ${ingredientName}` : 'Ingredient swaps'}
        </Text>
      </View>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.xxxl, paddingTop: spacing.md }}
        renderItem={({ item }) => (
          <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.hairline }]}>
            <View style={styles.pair}>
              <Text style={[styles.name, { color: colors.ink }]} numberOfLines={1}>{item.source.name}</Text>
              <Ionicons name="swap-horizontal" size={16} color={colors.stone} />
              <Text style={[styles.name, { color: colors.sageDeep }]} numberOfLines={1}>{item.substitute.name}</Text>
            </View>
            {item.contexts.length ? (
              <Text style={[styles.meta, { color: colors.inkFaint }]}>Good for: {item.contexts.join(', ')}</Text>
            ) : null}
            {item.notes ? <Text style={[styles.notes, { color: colors.inkSoft }]}>{item.notes}</Text> : null}
          </View>
        )}
        ListFooterComponent={
          <StateView
            loading={loading}
            error={error}
            empty={!loading && !error && items.length === 0}
            emptyText="No swaps are listed for this ingredient yet."
            onRetry={retry}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.xl },
  title: { flex: 1, fontFamily: typography.display.fontFamilyBold, fontSize: typography.sizes.xxl },
  card: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.lg, marginBottom: spacing.md, gap: 6 },
  pair: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  name: { flexShrink: 1, fontFamily: typography.body.semibold, fontSize: typography.sizes.md },
  meta: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm },
  notes: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.base, lineHeight: 20 },
});
