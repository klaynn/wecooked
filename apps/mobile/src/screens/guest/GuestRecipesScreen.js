import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, FlatList, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeContext';
import { typography, spacing, radius } from '../../theme/theme';
import { listRecipes } from '../../api/publicCatalogService';
import { GuestRecipeCard, StateView } from './guestUi';

const DIFFICULTIES = [
  { value: undefined, label: 'All' },
  { value: 'easy', label: 'Easy' },
  { value: 'medium', label: 'Medium' },
  { value: 'hard', label: 'Hard' },
];
const SEARCH_DEBOUNCE_MS = 350;

// Guest recipe search: text and difficulty only, paged by the server. The
// server caps page depth, so this never offers an unbounded "load everything".
export default function GuestRecipesScreen({ navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [difficulty, setDifficulty] = useState(undefined);
  const [state, setState] = useState({ items: [], page: 0, totalPages: 1, loading: true, error: null });
  const ticket = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => setSearch(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [text]);

  const load = useCallback(async (page) => {
    const mine = ++ticket.current;
    setState((prev) => ({ ...prev, loading: true, error: null, ...(page === 1 ? { items: [] } : {}) }));
    try {
      const result = await listRecipes({ search, difficulty, page });
      if (mine !== ticket.current) return;
      setState((prev) => ({
        items: page === 1 ? result.recipes : [...prev.items, ...result.recipes],
        page,
        totalPages: result.pagination.totalPages,
        loading: false,
        error: null,
      }));
    } catch (error) {
      if (mine === ticket.current) setState((prev) => ({ ...prev, loading: false, error }));
    }
  }, [search, difficulty]);

  useEffect(() => {
    load(1);
    return () => { ticket.current += 1; };
  }, [load]);

  const hasMore = state.page < state.totalPages;

  return (
    <View style={[styles.root, { backgroundColor: colors.cream, paddingTop: insets.top + spacing.lg }]}>
      <Text style={[styles.title, { color: colors.ink }]} accessibilityRole="header">Recipes</Text>
      <View style={[styles.search, { backgroundColor: colors.paper, borderColor: colors.hairline }]}>
        <Ionicons name="search" size={16} color={colors.inkFaint} />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Search recipes"
          placeholderTextColor={colors.inkFaint}
          maxLength={60}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="Search recipes"
          style={[styles.input, { color: colors.ink }]}
        />
      </View>
      <View style={styles.chips}>
        {DIFFICULTIES.map((option) => {
          const on = option.value === difficulty;
          return (
            <Pressable
              key={option.label}
              onPress={() => setDifficulty(option.value)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={[styles.chip, { borderColor: colors.hairline, backgroundColor: on ? colors.sageDeep : colors.paper }]}
            >
              <Text style={[styles.chipText, { color: on ? colors.onAccent : colors.inkSoft }]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <FlatList
        data={state.items}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <GuestRecipeCard recipe={item} onPress={() => navigation.navigate('GuestRecipeDetail', { recipeId: item.id })} />
        )}
        contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.xxxl }}
        onEndReachedThreshold={0.4}
        onEndReached={() => { if (hasMore && !state.loading && !state.error) load(state.page + 1); }}
        keyboardShouldPersistTaps="handled"
        ListFooterComponent={
          <StateView
            loading={state.loading}
            error={state.error}
            empty={!state.loading && !state.error && state.items.length === 0}
            emptyText="No recipes match your search."
            onRetry={() => load(Math.max(1, state.page + (state.items.length ? 1 : 0)))}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  title: { fontFamily: typography.display.fontFamilyBold, fontSize: typography.sizes.xxl, paddingHorizontal: spacing.xl },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.pill,
    marginHorizontal: spacing.xl,
    marginTop: spacing.md,
    paddingHorizontal: spacing.lg,
    height: 46,
  },
  input: { flex: 1, fontFamily: typography.body.fontFamily, fontSize: typography.sizes.md },
  chips: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.xl, marginVertical: spacing.md },
  chip: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: spacing.lg, paddingVertical: 7 },
  chipText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.sm },
});
