import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useSearchHistory } from '../context/SearchHistoryContext';
import { useShoppingList } from '../context/ShoppingListContext';
import TopBar from '../components/TopBar';
import RecipeImage from '../components/RecipeImage';
import FavoriteHeart from '../components/FavoriteHeart';
import HomeFeaturedCarousel from '../components/HomeFeaturedCarousel';
import { listRecipes } from '../api/recipeService';
import { getRecipeErrorMessage } from '../api/recipeErrors';
import { categoryLabel, RECIPE_CATEGORIES, difficultyLabel } from '../api/recipeOptions';
import { recipeTimeLabel } from '../utils/recipe';
import { shouldBlockRecipeFailure } from '../utils/recipeFreshnessState';
import useRecipeScreenRefresh from '../hooks/useRecipeScreenRefresh';
import { tabBarScrollClearance } from '../navigation/tabBarLayout';

// M2.1 — teammate Dashboard/Home visual port on top of our real data + routes.
//
// PRESENTATION comes from the audited teammate Dashboard (commit bae924b): time-of-day
// greeting, search + filter affordance, recent-search chips, a rotating
// daily-pick carousel, Browse Recipes row, and horizontal recipe rail.
//
// DATA + ROUTES stay ours and are NOT regressed:
//   - recipes come from the Express REST API via `listRecipes` (debounced,
//     generation-guarded search + a "latest" fetch). No mockData, no fake
//     loading, no local recipe arrays.
//   - recipe result rows keep the real `FavoriteHeart` (Favorites API), and
//     all recipe/category images use `RecipeImage` with a bundled fallback.
//   - navigation uses OUR route names/params: RecipeDetail takes
//     `{ recipeSource:'api', recipeId, initialRecipe }`; every Dashboard ->
//     Discover jump goes through `openDiscover(key)` which ALWAYS passes an
//     explicit `initialFilter` ('all' for the filter button / "See all"), so
//     the Discover screen never keeps a stale shortcut. No
//     MainTabs replace/reset; RANK1 adds only the dedicated Trending stack route.
//   - the header stays our shared `<TopBar mode="brand">` (wordmark + Saved +
//     bell), with the teammate Dashboard's `bookmark-outline` affordance wired
//     through TopBar's opt-in `onSavedPress` prop —
//     the only teammate-authoritative entry point into Saved/My Collections
//     (verified: no other teammate screen navigates there). Saved therefore
//     remains Dashboard-specific rather than automatic in brand mode.
//
// Teammate parts that need a backend we don't have yet are represented
// honestly, never faked:
//   - The browse row uses canonical Recipe categories and owner-provided images.
//   - "Today's Pick" is a deterministic daily selection FROM the real latest
//     recipes — not a curated/editorial "featured" flag (the backend has none).
//   - the notifications bell stays the shared TopBar affordance (a real
//     notifications feed is M9).
//
// Recent searches come from the shared account-scoped SearchHistory provider.
// The provider alone owns device-local hydration, normalization, persistence,
// account switching, and clear behavior; Dashboard only expresses user intent.

const SEARCH_DEBOUNCE_MS = 300;
const LATEST_LIMIT = 8;
const SEARCH_LIMIT = 20;
const TRENDING_LIMIT = 6;

// Canonical recipe categories from the shared API contract and owner-provided assets.
const BROWSE_SHORTCUTS = RECIPE_CATEGORIES.map((key) => ({
  key,
  label: categoryLabel(key),
  image: {
    breakfast: require('../assets/categories/breakfast.jpg'),
    lunch: require('../assets/categories/lunch.jpg'),
    dinner: require('../assets/categories/dinner.jpg'),
    snack: require('../assets/categories/snack.jpg'),
    dessert: require('../assets/categories/dessert.jpg'),
    ulam: require('../assets/categories/ulam.jpg'),
    soup: require('../assets/categories/soup.jpg'),
  }[key],
}));

function greetingForNow(date = new Date()) {
  const h = date.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function firstNameOf(user) {
  const raw = (user && user.name ? String(user.name) : '').trim();
  if (!raw) return 'Chef';
  return raw.replace(/^chef\s+/i, '').split(/\s+/)[0] || 'Chef';
}

// Deterministic "pick of the day" so the hero rotates once per day rather than
// on every render — over the real latest recipes, not a curated flag.
function featureIndexForToday(length, date = new Date()) {
  if (!length) return 0;
  const dayNumber = Math.floor(date.getTime() / 86400000);
  return ((dayNumber % length) + length) % length;
}

function metaLine(recipe) {
  return [recipeTimeLabel(recipe), difficultyLabel(recipe.difficulty)]
    .filter(Boolean)
    .join(' · ');
}

export default function DashboardScreen({ navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(colors);
  const { user } = useAuth();
  const { recentSearches: recent, recordSearch, clearSearchHistory } = useSearchHistory();
  const { items: shoppingItems, status: shoppingStatus } = useShoppingList();

  const firstName = firstNameOf(user);
  const greeting = greetingForNow();
  const uncheckedShoppingCount = useMemo(
    () =>
      shoppingStatus === 'ready'
        ? shoppingItems.reduce((count, item) => count + (item.isChecked ? 0 : 1), 0)
        : null,
    [shoppingItems, shoppingStatus]
  );

  const [query, setQuery] = useState('');
  const trimmed = query.trim();
  const searching = trimmed.length > 0;

  const [latest, setLatest] = useState([]);
  const [latestLoading, setLatestLoading] = useState(true);
  const [latestError, setLatestError] = useState(null);
  const [trending, setTrending] = useState([]);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [trendingError, setTrendingError] = useState(null);

  const [results, setResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const [searchNonce, setSearchNonce] = useState(0);
  const featuredLayoutRef = useRef(null);
  const homeScrollMetricsRef = useRef({ offset: 0, viewportHeight: 0 });
  const featuredVisibilitySetterRef = useRef(null);

  const updateFeaturedVisibility = useCallback(() => {
    const layout = featuredLayoutRef.current;
    const { offset, viewportHeight } = homeScrollMetricsRef.current;
    if (!layout || viewportHeight <= 0 || !featuredVisibilitySetterRef.current) return;
    const visible = layout.y + layout.height > offset && layout.y < offset + viewportHeight;
    featuredVisibilitySetterRef.current(visible);
  }, []);

  const handleHomeScroll = useCallback((event) => {
    const { y } = event.nativeEvent.contentOffset;
    const { height } = event.nativeEvent.layoutMeasurement;
    homeScrollMetricsRef.current = { offset: y, viewportHeight: height };
    updateFeaturedVisibility();
  }, [updateFeaturedVisibility]);

  const handleHomeScrollLayout = useCallback((event) => {
    homeScrollMetricsRef.current.viewportHeight = event.nativeEvent.layout.height;
    updateFeaturedVisibility();
  }, [updateFeaturedVisibility]);

  const handleFeaturedLayout = useCallback((layout) => {
    featuredLayoutRef.current = layout;
    updateFeaturedVisibility();
  }, [updateFeaturedVisibility]);

  const registerFeaturedVisibilityHandler = useCallback((setter) => {
    featuredVisibilitySetterRef.current = setter;
    updateFeaturedVisibility();
  }, [updateFeaturedVisibility]);

  // Monotonic request generations — a slower earlier response is discarded once
  // a newer request (query change / retry / unmount) supersedes it.
  const mountedRef = useRef(true);
  const latestGenRef = useRef(0);
  const trendingGenRef = useRef(0);
  const searchGenRef = useRef(0);
  const ownerKey = String(user?.id || '');
  const ownerRef = useRef(ownerKey);
  ownerRef.current = ownerKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      latestGenRef.current += 1;
      trendingGenRef.current += 1;
      searchGenRef.current += 1;
    };
  }, []);

  const loadLatest = useCallback(async () => {
    const gen = ++latestGenRef.current;
    setLatestLoading(true);
    try {
      const { recipes } = await listRecipes({ sort: 'newest', limit: LATEST_LIMIT });
      if (!mountedRef.current || gen !== latestGenRef.current) return;
      setLatest(recipes);
      setLatestError(null);
    } catch (err) {
      if (!mountedRef.current || gen !== latestGenRef.current) return;
      setLatestError(getRecipeErrorMessage(err));
    } finally {
      if (mountedRef.current && gen === latestGenRef.current) setLatestLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLatest();
  }, [loadLatest]);

  const loadTrending = useCallback(async () => {
    const owner = ownerKey;
    const gen = ++trendingGenRef.current;
    setTrendingLoading(true);
    try {
      const { recipes } = await listRecipes({
        sort: 'topRated', page: 1, limit: TRENDING_LIMIT,
      });
      if (!mountedRef.current || owner !== ownerRef.current || gen !== trendingGenRef.current) return;
      setTrending(recipes);
      setTrendingError(null);
    } catch (err) {
      if (!mountedRef.current || owner !== ownerRef.current || gen !== trendingGenRef.current) return;
      setTrendingError(getRecipeErrorMessage(err));
    } finally {
      if (mountedRef.current && owner === ownerRef.current && gen === trendingGenRef.current) {
        setTrendingLoading(false);
      }
    }
  }, [ownerKey]);

  useEffect(() => {
    trendingGenRef.current += 1;
    setTrending([]);
    setTrendingError(null);
    loadTrending();
  }, [loadTrending]);

  useRecipeScreenRefresh(() => {
    loadLatest();
    loadTrending();
    if (searching) {
      // Invalidate immediately, before the debounced replacement request starts,
      // so an older search response cannot win during the debounce window.
      searchGenRef.current += 1;
      setSearchNonce((value) => value + 1);
    }
  });

  // Debounced search. Backend `search` matches TITLE or DESCRIPTION only. The
  // generation guard makes a late response harmless.
  useEffect(() => {
    if (!searching) {
      searchGenRef.current += 1; // abandon any pending/in-flight search
      setResults([]);
      setSearchError(null);
      setSearchLoading(false);
      return undefined;
    }

    setSearchLoading(true);

    const timer = setTimeout(async () => {
      const gen = ++searchGenRef.current;
      try {
        const { recipes } = await listRecipes({ search: trimmed, page: 1, limit: SEARCH_LIMIT });
        if (!mountedRef.current || gen !== searchGenRef.current) return;
        setResults(recipes);
        setSearchError(null);
      } catch (err) {
        if (!mountedRef.current || gen !== searchGenRef.current) return;
        setSearchError(getRecipeErrorMessage(err));
      } finally {
        if (mountedRef.current && gen === searchGenRef.current) setSearchLoading(false);
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [searching, trimmed, searchNonce]);

  const openRecipe = (recipe) => {
    // Opening a result means that query mattered — record it even if the user
    // never pressed the keyboard's search key.
    if (searching) recordSearch(trimmed);
    navigation.navigate('RecipeDetail', {
      recipeSource: 'api',
      recipeId: recipe.id,
      initialRecipe: recipe,
    });
  };

  // Every Dashboard -> Discover navigation passes an EXPLICIT filter key so the
  // Discover screen never keeps a stale shortcut. 'all' is a real
  // DISCOVER_FILTERS key (unfiltered) that Discover's param effect consumes, so
  // "See all" / the filter button reliably clear a previously chosen shortcut.
  const openDiscover = (filterKey) =>
    navigation.navigate('Discover', { initialFilter: filterKey || 'all' });
  const openCategory = (category) =>
    navigation.navigate('Discover', { initialCategory: category });

  const feature = useMemo(() => {
    if (latest.length === 0) return null;
    return latest[featureIndexForToday(latest.length)];
  }, [latest]);

  const featuredRecipes = useMemo(() => {
    if (!feature || latest.length === 0) return [];
    const startIndex = latest.findIndex((recipe) => recipe.id === feature.id);
    const slideCount = Math.min(5, latest.length);
    return Array.from(
      { length: slideCount },
      (_unused, offset) => latest[(startIndex + offset) % latest.length]
    );
  }, [feature, latest]);

  const featuredRecipeIds = useMemo(() => new Set(featuredRecipes.map((recipe) => recipe.id)), [featuredRecipes]);

  const rail = useMemo(
    () => (feature ? latest.filter((recipe) => !featuredRecipeIds.has(recipe.id)) : latest),
    [featuredRecipeIds, latest, feature]
  );

  const renderErrorBlock = (message, onRetry) => (
    <View style={styles.stateBlock}>
      <View style={styles.stateIcon}>
        <Ionicons name="alert-circle-outline" size={21} color={colors.sageDeep} />
      </View>
      <Text style={styles.errorText}>{message}</Text>
      <Pressable style={styles.retryBtn} onPress={onRetry} hitSlop={8} accessibilityRole="button" accessibilityLabel="Retry loading recipes">
        <Ionicons name="refresh" size={14} color={colors.sageDeep} />
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );

  const renderLoadingBlock = (message = 'Loading recipes…') => (
    <View style={styles.stateBlock}>
      <ActivityIndicator color={colors.sageDeep} accessible accessibilityLabel={message} accessibilityState={{ busy: true }} />
      <Text style={styles.stateMessage}>{message}</Text>
    </View>
  );

  const renderEmptyBlock = (message, icon = 'restaurant-outline') => (
    <View style={styles.stateBlock}>
      <View style={styles.stateIcon}>
        <Ionicons name={icon} size={21} color={colors.sageDeep} />
      </View>
      <Text style={styles.emptyText}>{message}</Text>
    </View>
  );

  // Horizontal rail card. The heart is a SIBLING of the navigating Pressable
  // (not a child) so a tap on it never also opens the recipe.
  const renderRailCard = (recipe) => (
    <View key={recipe.id} style={styles.railCard}>
      <Pressable
        style={styles.railMain}
        onPress={() => openRecipe(recipe)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${recipe.title}`}
      >
        <RecipeImage source={recipe.imageUrl} style={styles.railImage} resizeMode="cover" />
        <Text style={styles.railTitle} numberOfLines={1}>
          {recipe.title}
        </Text>
        <Text style={styles.railMeta} numberOfLines={1}>
          {metaLine(recipe)}
        </Text>
      </Pressable>
    </View>
  );

  const renderTrendingCard = (recipe) => (
    <View key={recipe.id} style={styles.railCard}>
      <Pressable
        style={styles.railMain}
        onPress={() => openRecipe(recipe)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${recipe.title}`}
      >
        <RecipeImage source={recipe.imageUrl} style={styles.railImage} resizeMode="cover" />
        <Text style={styles.railTitle} numberOfLines={1}>{recipe.title}</Text>
        <Text style={styles.railMeta} numberOfLines={1}>
          {`★ ${recipe.ratingSummary.averageRating.toFixed(1)} · ${recipe.ratingSummary.ratingCount}`}
        </Text>
      </Pressable>
    </View>
  );

  const renderSearchRow = (recipe) => (
    <View key={recipe.id} style={styles.resultRow}>
      <Pressable
        style={styles.resultMain}
        onPress={() => openRecipe(recipe)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${recipe.title}`}
      >
        <RecipeImage source={recipe.imageUrl} style={styles.resultThumb} />
        <View style={styles.resultTextWrap}>
          <Text style={styles.resultTitle} numberOfLines={1}>
            {recipe.title}
          </Text>
          <Text style={styles.resultMeta} numberOfLines={1}>
            {metaLine(recipe)}
          </Text>
        </View>
      </Pressable>
      <FavoriteHeart recipe={recipe} size={16} variant="plain" style={styles.resultHeart} />
    </View>
  );

  const renderBrowse = () => (
    <>
      <View style={styles.eyebrowRow}>
        <Text style={styles.eyebrow}>Browse Recipes</Text>
        <Pressable hitSlop={8} onPress={() => openCategory('')} accessibilityRole="button" accessibilityLabel="See all recipe categories">
          <Text style={styles.linkText}>See all</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.browseRow}>
        {BROWSE_SHORTCUTS.map((shortcut) => (
          <Pressable
            key={shortcut.key}
            style={styles.browseChip}
            onPress={() => openCategory(shortcut.key)}
            accessibilityRole="button"
            accessibilityLabel={`Browse ${shortcut.label} recipes`}
          >
            <RecipeImage source={shortcut.image} style={styles.browseImage} resizeMode="cover" />
            <Text style={styles.browseLabel} numberOfLines={2}>{shortcut.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </>
  );

  const renderTrending = () => (
    <>
      <View style={styles.eyebrowRow}>
        <Text style={styles.eyebrow}>Trending Meals</Text>
        <Pressable
          hitSlop={8}
          onPress={() => navigation.navigate('Trending')}
          accessibilityRole="button"
          accessibilityLabel="Open Trending Meals"
        >
          <Text style={styles.linkText}>See all</Text>
        </Pressable>
      </View>
      {trendingLoading && trending.length === 0 ? (
        renderLoadingBlock('Loading Trending Meals…')
      ) : shouldBlockRecipeFailure(trendingError, trending, { background: true }) ? (
        renderErrorBlock(trendingError, loadTrending)
      ) : trending.length === 0 ? (
        renderEmptyBlock('No rated recipes yet.')
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.railRow, { paddingBottom: spacing.xxl }]}
        >
          {trending.map(renderTrendingCard)}
        </ScrollView>
      )}
    </>
  );

  return (
    <View style={styles.root}>
      <TopBar
        mode="brand"
        variant="home"
        transparent
        onSavedPress={() => navigation.navigate('Saved')}
        onShoppingPress={() => navigation.navigate('List')}
        shoppingCount={uncheckedShoppingCount}
      />
      <ScrollView
        onLayout={handleHomeScrollLayout}
        onScroll={handleHomeScroll}
        scrollEventThrottle={100}
        contentContainerStyle={[styles.scroll, { paddingBottom: tabBarScrollClearance(insets.bottom) }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.greetingSub}>
          {greeting}, {firstName}
        </Text>
        <Text style={styles.greeting}>What shall we cook today?</Text>

        <View style={styles.searchRow}>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={16} color={colors.inkSoft} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search recipes by name..."
              placeholderTextColor={colors.inkFaint}
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => recordSearch(trimmed)}
              accessibilityLabel="Search recipes"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect={false}
              returnKeyType="search"
            />
            {searching && (
              <Pressable
                onPress={() => setQuery('')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
              >
                <Ionicons name="close-circle" size={17} color={colors.inkFaint} />
              </Pressable>
            )}
          </View>
          <Pressable
            style={styles.filterBtn}
            onPress={() => openDiscover()}
            accessibilityRole="button"
            accessibilityLabel="Open recipe filters"
          >
            <Ionicons name="options-outline" size={18} color={colors.onAccent} />
          </Pressable>
        </View>

        {recent.length > 0 && (
          <View style={styles.recentWrap}>
            <View style={styles.recentHead}>
              <Text style={styles.eyebrow}>Recent searches</Text>
              <Pressable
                hitSlop={8}
                onPress={clearSearchHistory}
                accessibilityRole="button"
                accessibilityLabel="Clear recent searches"
              >
                <Text style={styles.linkText}>Clear</Text>
              </Pressable>
            </View>
            <View style={styles.recentChips}>
              {recent.map((term) => (
                <Pressable
                  key={term}
                  style={styles.recentChip}
                  onPress={() => {
                    setQuery(term);
                    recordSearch(term);
                  }}
                >
                  <Ionicons name="time-outline" size={12} color={colors.inkFaint} />
                  <Text style={styles.recentChipText} numberOfLines={1}>
                    {term}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {searching ? (
          <View style={styles.searchSection}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionLabel}>Results for “{trimmed}”</Text>
              {searchLoading && results.length > 0 && (
                <ActivityIndicator size="small" color={colors.sageDeep} />
              )}
            </View>
            {searchLoading && results.length === 0 ? (
              renderLoadingBlock('Searching recipes…')
            ) : shouldBlockRecipeFailure(searchError, results, { background: true }) ? (
              renderErrorBlock(searchError, () => setSearchNonce((n) => n + 1))
            ) : results.length === 0 ? (
              renderEmptyBlock(`No recipes match “${trimmed}”.`, 'search-outline')
            ) : (
              <View style={styles.resultList}>{results.map(renderSearchRow)}</View>
            )}
          </View>
        ) : (
          <>
            {/* Today's Pick — a daily selection from the real latest recipes. */}
            {latestLoading && latest.length === 0 ? (
              <>{renderLoadingBlock()}</>
            ) : shouldBlockRecipeFailure(latestError, latest, { background: true }) ? (
              <>{renderErrorBlock(latestError, loadLatest)}</>
            ) : feature ? (
              <HomeFeaturedCarousel
                key={featuredRecipes.map((recipe) => recipe.id).join('|')}
                recipes={featuredRecipes}
                onOpenRecipe={openRecipe}
                navigation={navigation}
                onLayoutPosition={handleFeaturedLayout}
                registerVisibilityHandler={registerFeaturedVisibilityHandler}
              />
            ) : (
              <>{renderEmptyBlock('No recipes yet.')}</>
            )}
            {renderBrowse()}
            {renderTrending()}
            {feature ? (
              <>
                <View style={styles.eyebrowRow}>
                  <Text style={styles.eyebrow}>Latest recipes</Text>
                  <Pressable hitSlop={8} onPress={() => openDiscover()}>
                    <Text style={styles.linkText}>See all</Text>
                  </Pressable>
                </View>
                {rail.length === 0 ? (
                  renderEmptyBlock('No other recipes yet.')
                ) : (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.railRow}
                  >
                    {rail.map(renderRailCard)}
                  </ScrollView>
                )}
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.cream },
    scroll: {
      paddingHorizontal: spacing.xl,
      paddingTop: spacing.lg,
      paddingBottom: spacing.xxxl,
    },

    greetingSub: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.base,
      color: colors.inkSoft,
      marginTop: spacing.lg,
    },
    greeting: {
      fontFamily: typography.display.fontFamily,
      fontSize: 22,
      color: colors.ink,
      marginTop: 2,
      marginBottom: 0,
    },

    searchRow: { flexDirection: 'row', gap: 10, marginTop: spacing.lg, marginBottom: spacing.xl },
    searchBar: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.creamDeep,
      borderRadius: radius.md,
      paddingHorizontal: 14,
      height: 44,
    },
    searchInput: {
      flex: 1,
      fontFamily: typography.body.fontFamily,
      fontSize: 13,
      color: colors.ink,
      outlineStyle: 'none',
    },
    filterBtn: {
      width: 44,
      height: 44,
      borderRadius: radius.md,
      backgroundColor: colors.sageDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },

    recentWrap: { marginBottom: spacing.xl },
    recentHead: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      marginBottom: spacing.sm,
    },
    recentChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    recentChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      maxWidth: '100%',
      paddingHorizontal: spacing.md,
      paddingVertical: 7,
      borderRadius: radius.pill,
      backgroundColor: colors.creamDeep,
    },
    recentChipText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.inkSoft,
      flexShrink: 1,
    },

    eyebrowRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      marginBottom: spacing.md,
    },
    eyebrow: {
      fontFamily: typography.body.bold,
      fontSize: 11.5,
      letterSpacing: 1.1,
      textTransform: 'uppercase',
      color: colors.inkFaint,
    },
    linkText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.stone,
    },

    sectionHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing.md,
    },
    sectionLabel: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.base,
      color: colors.ink,
    },

    browseRow: { gap: 18, paddingBottom: spacing.xxl },
    browseChip: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      width: 64,
    },
    browseImage: {
      width: 64,
      height: 64,
      borderRadius: 32,
    },
    browseLabel: {
      textAlign: 'center',
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.inkSoft,
    },

    railRow: { gap: 18, paddingBottom: spacing.xxl },
    railCard: {
      width: 84,
      alignItems: 'center',
    },
    railMain: {
      width: '100%',
      alignItems: 'center',
    },
    railImage: {
      width: 76,
      height: 76,
      borderRadius: 38,
      backgroundColor: colors.creamDeep,
    },
    railTitle: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.sm,
      color: colors.ink,
      marginTop: spacing.xs,
      lineHeight: 16,
      textAlign: 'center',
    },
    railMeta: {
      fontFamily: typography.body.fontFamily,
      fontSize: 10.5,
      color: colors.inkFaint,
      marginTop: spacing.xs,
      textAlign: 'center',
    },

    searchSection: { marginTop: spacing.xs },
    resultList: { gap: 10 },
    resultRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
    },
    resultMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    resultThumb: {
      width: 56,
      height: 56,
      borderRadius: 10,
      backgroundColor: colors.creamDeep,
    },
    resultTextWrap: { flex: 1 },
    resultTitle: {
      fontFamily: typography.body.semibold,
      fontSize: 13.5,
      color: colors.ink,
    },
    resultMeta: {
      fontFamily: typography.body.fontFamily,
      fontSize: 11.5,
      color: colors.inkFaint,
      marginTop: 3,
    },
    resultHeart: { paddingHorizontal: spacing.xs },

    emptyText: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      color: colors.inkFaint,
      textAlign: 'center',
    },
    stateBlock: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.md,
      paddingVertical: spacing.xl,
      marginBottom: spacing.xl,
    },
    stateIcon: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.sagePale,
    },
    stateMessage: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      color: colors.inkFaint,
      textAlign: 'center',
    },
    errorText: {
      fontFamily: typography.body.fontFamily,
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
  });
}
