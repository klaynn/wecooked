import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tabBarScrollClearance } from '../navigation/tabBarLayout';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import TopBar from '../components/TopBar';
import Badge from '../components/Badge';
import { searchIngredientsStrict } from '../api/ingredientService';
import { getIngredientErrorMessage } from '../api/ingredientErrors';
import { getSubstitutesFor } from '../api/substitutionService';
import { getSubstitutionErrorMessage } from '../api/substitutionErrors';
import { useAuth } from '../context/AuthContext';
import { useShoppingList } from '../context/ShoppingListContext';
import { defaultShoppingAmount } from '../utils/defaultUnit';
import { listedAmount } from '../utils/listedAmount';
import AddToListButton from '../components/AddToListButton';
import IngredientIcon from '../components/IngredientIcon';
import { computeSwapAmount, formatSwapRatio } from '../utils/swapRatio';
import { unitLabel } from '../api/recipeOptions';

const SEARCH_DELAY_MS = 300;
const SEARCH_LIMIT = 20;
const COMPACT_CONTEXT_MAX_LENGTH = 22;
const ASSISTANT_QUERY_MAX_LENGTH = 100;

function sourceMatchesSelection(selectedIngredientId, resultSourceIngredientId) {
  return Boolean(
    selectedIngredientId && selectedIngredientId === resultSourceIngredientId
  );
}

function compactContextLabel(value) {
  const context = typeof value === 'string' && value.trim() ? value.trim() : 'Catalog';
  return context.length > COMPACT_CONTEXT_MAX_LENGTH
    ? `${context.slice(0, COMPACT_CONTEXT_MAX_LENGTH - 1)}…`
    : context;
}

function recipeIngredientsFromRoute(context) {
  if (!context || typeof context.recipeId !== 'string' || !/^[a-f\d]{24}$/i.test(context.recipeId.trim()) ||
      !Array.isArray(context.ingredients)) return [];
  const seen = new Set();
  return context.ingredients.reduce((rows, entry) => {
    if (!entry || typeof entry.name !== 'string' || !entry.name.trim()) return rows;
    const candidateId = typeof entry.id === 'string' ? entry.id.trim() : '';
    const id = /^[a-f\d]{24}$/i.test(candidateId) ? candidateId : '';
    if (id && seen.has(id)) return rows;
    if (id) seen.add(id);
    const quantity = Number.isFinite(entry.quantity) && entry.quantity > 0 ? entry.quantity : null;
    rows.push({ id: id || null, name: entry.name.trim(), quantity, unit: quantity && typeof entry.unit === 'string' ? entry.unit : null });
    return rows;
  }, []);
}

// The teammate-inspired Ingredient Swaps shell reads only canonical catalog
// ingredients and real directed substitutions. The API does not define images,
// confidence, or scientific metrics, and its ratio lacks unit semantics, so none
// of those values are presented here.
export default function IngredientStudioScreen({ navigation, route }) {
  const { colors, shadow } = useTheme();
  const insets = useSafeAreaInsets();
  const { status: authStatus, user } = useAuth();
  const { addItem, items: listItems } = useShoppingList();
  const [addingId, setAddingId] = useState(null);
  const [addError, setAddError] = useState(null);
  // The button never locks: the list merges by ingredient + unit, so adding again
  // just raises the total. `listedAmount` reads what is already there, live, so
  // removing the item or clearing the list resets the hint by itself.
  const [cooldownId, setCooldownId] = useState(null);
  const cooldownTimer = useRef(null);
  useEffect(() => () => clearTimeout(cooldownTimer.current), []);
  const styles = makeStyles(colors, shadow);
  const asTab = route?.name === 'Swaps';
  const routeContext = asTab ? null : route?.params?.recipeContext;
  const authUserId = authStatus === 'authenticated' && typeof user?.id === 'string'
    ? user.id.trim()
    : '';

  const [query, setQuery] = useState('');
  const [recipeMode, setRecipeMode] = useState(!asTab);
  const [recipeIngredients, setRecipeIngredients] = useState(() => recipeIngredientsFromRoute(routeContext));
  const [ingredients, setIngredients] = useState([]);
  const [selected, setSelected] = useState(null);
  const [expandedSubstitutionId, setExpandedSubstitutionId] = useState(null);
  const [searchLoading, setSearchLoading] = useState(asTab);
  const [pagination, setPagination] = useState(null);
  const [pageLoading, setPageLoading] = useState(false);
  const [pageError, setPageError] = useState(null);
  const [pageErrorPage, setPageErrorPage] = useState(null);
  const pageBusyRef = useRef(false);
  const [searchError, setSearchError] = useState(null);
  const [searchNonce, setSearchNonce] = useState(0);
  const [confirmedEmptyQuery, setConfirmedEmptyQuery] = useState(null);

  const [substitutionState, setSubstitutionState] = useState({
    sourceIngredientId: null,
    substitutes: [],
    loading: false,
    error: null,
  });
  const [substitutesNonce, setSubstitutesNonce] = useState(0);

  const searchGeneration = useRef(0);
  const substitutesGeneration = useRef(0);
  const assistantHandoffRef = useRef(false);
  const authOwnerRef = useRef(authUserId);
  const previousAuthOwnerRef = useRef(authUserId);
  const accountStateIsCurrent = previousAuthOwnerRef.current === authUserId;
  authOwnerRef.current = authUserId;

  useEffect(() => {
    searchGeneration.current += 1;
    substitutesGeneration.current += 1;
    pageBusyRef.current = false;
    setRecipeMode(!asTab);
    setRecipeIngredients(recipeIngredientsFromRoute(routeContext));
    setQuery('');
    setIngredients([]);
    setSelected(null);
    setPagination(null);
    setSearchError(null);
    setPageError(null);
    setPageErrorPage(null);
    setPageLoading(false);
  }, [asTab, routeContext]);

  const clearSubstitutionState = () => {
    substitutesGeneration.current += 1;
    setSubstitutionState({
      sourceIngredientId: null,
      substitutes: [],
      loading: false,
      error: null,
    });
  };

  const changeQuery = (value) => {
    searchGeneration.current += 1;
    assistantHandoffRef.current = false;
    setQuery(value);
    setIngredients([]);
    setPagination(null);
    setPageError(null);
    setPageErrorPage(null);
    setPageLoading(false);
    pageBusyRef.current = false;
    setSelected(null);
    setSearchError(null);
    setConfirmedEmptyQuery(null);
    clearSubstitutionState();
  };

  useEffect(function resetForAuthenticatedOwnerChange() {
    if (previousAuthOwnerRef.current === authUserId) return;
    previousAuthOwnerRef.current = authUserId;
    searchGeneration.current += 1;
    substitutesGeneration.current += 1;
    assistantHandoffRef.current = false;
    setQuery('');
    setIngredients([]);
    setRecipeIngredients([]);
    setPagination(null);
    setPageError(null);
    setPageErrorPage(null);
    setPageLoading(false);
    pageBusyRef.current = false;
    setSelected(null);
    setSearchLoading(false);
    setSearchError(null);
    setConfirmedEmptyQuery(null);
    setSubstitutionState({
      sourceIngredientId: null,
      substitutes: [],
      loading: false,
      error: null,
    });
  }, [authUserId]);

  useEffect(function loadIngredientCatalog() {
    if (!accountStateIsCurrent || recipeMode) return undefined;
    const generation = ++searchGeneration.current;
    const ownerId = authUserId;
    const trimmed = query.trim();
    setSearchLoading(true);
    setSearchError(null);
    setIngredients([]);
    setSelected(null);
    setPagination(null);
    setPageError(null);
    setPageErrorPage(null);
    setPageLoading(false);
    pageBusyRef.current = false;
    setConfirmedEmptyQuery(null);

    const timer = setTimeout(async () => {
      try {
        const result = await searchIngredientsStrict({
          search: trimmed || undefined,
          limit: SEARCH_LIMIT,
          page: 1,
        });
        if (generation !== searchGeneration.current || ownerId !== authOwnerRef.current) return;
        const ids = new Set();
        setIngredients(result.ingredients.filter((item) => {
          if (ids.has(item.id)) return false;
          ids.add(item.id);
          return true;
        }));
        setPagination(result.pagination);
        setConfirmedEmptyQuery(trimmed && result.ingredients.length === 0 ? trimmed : null);
      } catch (err) {
        if (generation !== searchGeneration.current || ownerId !== authOwnerRef.current) return;
        setIngredients([]);
        setSelected(null);
        setConfirmedEmptyQuery(null);
        setSearchError(getIngredientErrorMessage(err));
      } finally {
        if (generation === searchGeneration.current && ownerId === authOwnerRef.current) {
          setSearchLoading(false);
        }
      }
    }, trimmed ? SEARCH_DELAY_MS : 0);

    return () => {
      clearTimeout(timer);
      if (generation === searchGeneration.current) searchGeneration.current += 1;
    };
  }, [accountStateIsCurrent, authUserId, recipeMode, query, searchNonce, routeContext]);

  const browseAll = () => {
    searchGeneration.current += 1;
    substitutesGeneration.current += 1;
    setSelected(null);
    setRecipeMode(false);
    setQuery('');
    setIngredients([]);
    setPagination(null);
    setPageError(null);
    setPageErrorPage(null);
    clearSubstitutionState();
  };

  const loadPage = async (requestedPage) => {
    if (recipeMode || searchLoading || pageBusyRef.current || !pagination ||
        requestedPage < 1 || requestedPage > pagination.totalPages ||
        (requestedPage === pagination.page && !pageError)) return;
    pageBusyRef.current = true;
    const generation = searchGeneration.current;
    const ownerId = authUserId;
    setPageLoading(true);
    setPageError(null);
    setPageErrorPage(null);
    try {
      const result = await searchIngredientsStrict({ search: query.trim() || undefined, limit: SEARCH_LIMIT, page: requestedPage });
      if (generation !== searchGeneration.current || ownerId !== authOwnerRef.current) return;
      setIngredients(() => {
        const ids = new Set();
        return result.ingredients.filter((item) => {
          if (ids.has(item.id)) return false;
          ids.add(item.id);
          return true;
        });
      });
      setPagination(result.pagination);
      setPageErrorPage(null);
    } catch (err) {
      if (generation === searchGeneration.current && ownerId === authOwnerRef.current) {
        setPageError(getIngredientErrorMessage(err));
        setPageErrorPage(requestedPage);
      }
    } finally {
      if (generation === searchGeneration.current && ownerId === authOwnerRef.current) {
        pageBusyRef.current = false;
        setPageLoading(false);
      }
    }
  };

  const askAssistant = () => {
    const currentQuery = query.trim();
    if (
      assistantHandoffRef.current ||
      !currentQuery ||
      confirmedEmptyQuery !== currentQuery ||
      searchLoading ||
      searchError ||
      selected
    ) return;
    assistantHandoffRef.current = true;
    const boundedQuery = currentQuery.slice(0, ASSISTANT_QUERY_MAX_LENGTH);
    navigation.navigate('Assistant', {
      initialPrompt: `I couldn't find "${boundedQuery}" in the ingredient catalog. What cooking alternatives can I use?`,
    });
  };

  useEffect(function loadSubstitutions() {
    if (!accountStateIsCurrent) return undefined;
    const generation = ++substitutesGeneration.current;
    const ownerId = authUserId;

    if (!selected?.id) {
      setSubstitutionState({
        sourceIngredientId: null,
        substitutes: [],
        loading: false,
        error: null,
      });
      return undefined;
    }

    setSubstitutionState({
      sourceIngredientId: selected.id,
      substitutes: [],
      loading: true,
      error: null,
    });
    getSubstitutesFor(selected.id)
      .then((result) => {
        if (
          generation === substitutesGeneration.current &&
          ownerId === authOwnerRef.current
        ) {
          setSubstitutionState({
            sourceIngredientId: selected.id,
            substitutes: result.substitutes,
            loading: false,
            error: null,
          });
        }
      })
      .catch((err) => {
        if (
          generation === substitutesGeneration.current &&
          ownerId === authOwnerRef.current
        ) {
          setSubstitutionState({
            sourceIngredientId: selected.id,
            substitutes: [],
            loading: false,
            error: getSubstitutionErrorMessage(err),
          });
        }
      });

    return () => {
      substitutesGeneration.current += 1;
    };
  }, [accountStateIsCurrent, authUserId, selected, substitutesNonce]);

  if (!accountStateIsCurrent) {
    return (
      <View style={styles.root}>
        <TopBar
          mode={asTab ? 'title' : 'back'}
          title="Ingredient Swaps"
          onBack={asTab ? undefined : () => navigation.goBack()}
        />
      </View>
    );
  }

  const substitutionStateIsCurrent = sourceMatchesSelection(
    selected?.id,
    substitutionState.sourceIngredientId
  );

  // Amount of a swap for the recipe ingredient being viewed (null outside a
  // recipe or for "to taste"/unknown-unit rows): original amount x catalog ratio.
  const amountFor = (substitution) => computeSwapAmount(selected, substitution.ratio);

  // The ratio decides the quantity when the recipe amount is known; otherwise one
  // default unit of the substitute is added. Either way it is one tap, no typing,
  // and the amount stays editable on the shopping list.
  const addAmountFor = (substitution) => amountFor(substitution) || defaultShoppingAmount(substitution.substitute.name);

  const addSubstitute = async (substitution) => {
    const target = { id: substitution.substitute.id, name: substitution.substitute.name };
    const amount = addAmountFor(substitution);
    setAddError(null);
    setAddingId(target.id);
    let result;
    try {
      result = await addItem({ ingredientId: target.id, unit: amount.unit, quantity: Number(amount.quantity) });
    } catch (err) {
      result = { ok: false };
    }
    setAddingId(null);
    if (result?.ok) {
      // Brief pause so an accidental double tap cannot add twice.
      setCooldownId(target.id);
      clearTimeout(cooldownTimer.current);
      cooldownTimer.current = setTimeout(() => setCooldownId(null), 1000);
    }
    if (!result?.ok) {
      setAddError(result?.busy ? 'Another change is still saving. Try again in a moment.' : (result?.error || 'Couldn’t add that item. Please try again.'));
    }
  };

  const renderSubstitutions = () => {
    if (!substitutionStateIsCurrent || substitutionState.loading) {
      return (
        <View style={styles.resultStatus} accessibilityLiveRegion="polite">
          <ActivityIndicator color={colors.sageDeep} />
          <Text style={styles.statusText}>Loading catalog substitutions…</Text>
        </View>
      );
    }

    if (substitutionState.error) {
      return (
        <Pressable
          style={styles.resultStatus}
          onPress={() => setSubstitutesNonce((n) => n + 1)}
          accessibilityRole="button"
          accessibilityLabel={`${substitutionState.error} Retry substitution lookup`}
        >
          <Ionicons name="refresh" size={20} color={colors.sageDeep} />
          <Text style={styles.errorText}>{substitutionState.error} Tap to retry.</Text>
        </Pressable>
      );
    }

    if (substitutionState.substitutes.length === 0) {
      return (
        <View style={styles.resultStatus}>
          <Ionicons name="information-circle-outline" size={22} color={colors.sageDeep} />
          <Text style={styles.statusTitle}>No substitutions available</Text>
          <Text style={styles.statusText}>
            The catalog does not currently list a substitute for {selected.name}.
          </Text>
        </View>
      );
    }

    return substitutionState.substitutes.map((substitution) => {
      const primaryContext = substitution.contexts[0] || 'Catalog';
      const substitutionKey = substitution.id || substitution.substitute.id;
      const expanded = expandedSubstitutionId === substitutionKey;
      return (
        <View key={substitutionKey} style={[styles.swapCard, expanded && styles.swapCardExpanded]}>
          <Pressable
            style={styles.swapCardInner}
            onPress={() => setExpandedSubstitutionId(expanded ? null : substitutionKey)}
            accessibilityRole="button"
            accessibilityLabel={`${expanded ? 'Hide' : 'Show'} ${substitution.substitute.name} substitution details. Context: ${primaryContext}`}
            accessibilityState={{ expanded }}
          >
            <View style={styles.swapTopRow}>
              <View style={styles.swapIconWrap}>
                <IngredientIcon name={substitution.substitute.name} size={26} />
              </View>
              <View style={styles.swapBody}>
                <View style={styles.swapHeaderRow}>
                  <Text style={styles.swapName} numberOfLines={2}>{substitution.substitute.name}</Text>
                  <View style={styles.contextBadgeWrap}>
                    <Badge label={compactContextLabel(primaryContext)} tone="sage" />
                  </View>
                </View>
                <Text style={styles.swapDesc} numberOfLines={expanded ? undefined : 2}>
                  {substitution.notes || 'Catalog substitution option. Open for available guidance.'}
                </Text>
              </View>
            </View>
            <View style={styles.swapCardFooter}>
              <View style={styles.guidancePill}>
                <Ionicons name="swap-horizontal" size={15} color={colors.sageDeep} />
                <Text style={styles.guidanceText}>
                  {amountFor(substitution) ? `${formatSwapRatio(substitution.ratio)} · ≈ ${amountFor(substitution).quantity} ${unitLabel(amountFor(substitution).unit)}` : formatSwapRatio(substitution.ratio)}
                </Text>
              </View>
              <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.inkFaint} />
            </View>
          </Pressable>
          {expanded ? (
            <View style={styles.expandedSwapDetails}>
              <Text style={styles.expandedSwapContext}>Catalog context: {primaryContext}</Text>
              {(() => {
                const target = addAmountFor(substitution);
                const inList = listedAmount(listItems, substitution.substitute.id, target.unit);
                return (
                  <>
                    {inList.listed ? (
                      <View style={styles.inListRow} accessibilityRole="text">
                        <Ionicons name="checkmark" size={14} color={colors.sageDeep} />
                        <Text style={styles.inListText}>
                          {inList.quantity !== null ? `${inList.quantity} ${unitLabel(inList.unit)} in your list` : 'In your list'}
                        </Text>
                      </View>
                    ) : null}
                    <AddToListButton
                      label={amountFor(substitution)
                        ? `Add ${target.quantity} ${unitLabel(target.unit)}${inList.listed ? ' more' : ''} to list`
                        : `Add ${substitution.substitute.name.toLowerCase()}${inList.listed ? ' again' : ''} to list`}
                      onPress={() => addSubstitute(substitution)}
                      busy={addingId !== null}
                      success={cooldownId === substitution.substitute.id}
                      accessibilityLabel={`Add ${substitution.substitute.name} to grocery list`}
                    />
                  </>
                );
              })()}
              {addError ? <Text style={styles.errorText} accessibilityRole="alert">{addError}</Text> : null}
              <Pressable
                style={styles.swapDetailAction}
                onPress={() => navigation.navigate('SwapDetail', { sourceIngredient: selected, substitution })}
                accessibilityRole="button"
                accessibilityLabel={`Open ${substitution.substitute.name} substitution guidance`}
              >
                <Text style={styles.swapDetailActionText}>View substitution guidance</Text>
                <Ionicons name="chevron-forward" size={15} color={colors.sageDeep} />
              </Pressable>
            </View>
          ) : null}
        </View>
      );
    });
  };

  return (
    <View style={styles.root}>
      <TopBar
        mode={asTab ? 'title' : 'back'}
        title="Ingredient Swaps"
        onBack={asTab ? undefined : () => navigation.goBack()}
      />

      {recipeMode ? (
        <Pressable
          style={styles.recipeBanner}
          onPress={browseAll}
          accessibilityRole="button"
          accessibilityLabel="Browse all ingredients"
        >
          <Ionicons name="restaurant-outline" size={13} color={colors.sageDeep} />
          <Text style={styles.recipeBannerText} numberOfLines={1}>In this recipe</Text>
          <Text style={styles.recipeBannerLink}>Browse all</Text>
        </Pressable>
      ) : null}

      <View style={styles.searchWrap}>
        {!recipeMode ? (
        <>
        <View style={styles.searchBar}>
          <Ionicons name="search" size={17} color={colors.inkFaint} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search an ingredient..."
            placeholderTextColor={colors.inkFaint}
            value={query}
            onChangeText={changeQuery}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="search"
            accessibilityLabel="Search ingredient catalog"
          />
          {query.length > 0 && (
            <Pressable
              onPress={() => changeQuery('')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear ingredient search"
            >
              <Ionicons name="close-circle" size={17} color={colors.inkFaint} />
            </Pressable>
          )}
        </View>

        {searchLoading && ingredients.length === 0 ? (
          <View style={styles.searchStatus} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={colors.sageDeep} />
            <Text style={styles.searchStatusText}>Searching the ingredient catalog…</Text>
          </View>
        ) : searchError ? (
          <Pressable
            style={styles.searchStatus}
            onPress={() => setSearchNonce((n) => n + 1)}
            accessibilityRole="button"
            accessibilityLabel={`${searchError} Retry ingredient search`}
          >
            <Text style={styles.searchErrorText}>{searchError} Tap to retry.</Text>
          </Pressable>
        ) : (
          <>
            <View style={styles.labelRow}>
              <Text style={styles.pickerLabel}>
                INGREDIENT CATALOG{pagination ? ` · ${pagination.total} ingredients` : ''}
              </Text>
              {pagination ? (
                <View style={styles.pager}>
                  <Pressable
                    style={[styles.pagerButton, (pagination.page <= 1 || pageLoading) && styles.pageButtonDisabled]}
                    onPress={() => loadPage(pagination.page - 1)}
                    disabled={pagination.page <= 1 || pageLoading}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="Previous ingredient page"
                    accessibilityState={{ disabled: pagination.page <= 1 || pageLoading }}
                  >
                    <Ionicons name="chevron-back" size={14} color={colors.sageDeep} />
                  </Pressable>
                  <View style={styles.pageStatus} accessibilityLiveRegion="polite">
                    {pageLoading ? <ActivityIndicator size="small" color={colors.sageDeep} accessibilityLabel="Loading ingredient page" /> : null}
                    <Text style={styles.pagerText} accessibilityLabel={`Page ${pagination.page} of ${pagination.totalPages}`}>
                      Page {pagination.page} of {pagination.totalPages}
                    </Text>
                  </View>
                  <Pressable
                    style={[styles.pagerButton, (pagination.page >= pagination.totalPages || pageLoading) && styles.pageButtonDisabled]}
                    onPress={() => loadPage(pagination.page + 1)}
                    disabled={pagination.page >= pagination.totalPages || pageLoading}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="Next ingredient page"
                    accessibilityState={{ disabled: pagination.page >= pagination.totalPages || pageLoading }}
                  >
                    <Ionicons name="chevron-forward" size={14} color={colors.sageDeep} />
                  </Pressable>
                </View>
              ) : null}
            </View>
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {ingredients.map((ingredient) => {
                const active = ingredient.id === selected?.id;
                return (
                  <Pressable
                    key={ingredient.id}
                    onPress={() => { clearSubstitutionState(); setSelected(ingredient); }}
                    style={[styles.chip, active && styles.chipActive]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={ingredient.name}
                  >
                    <IngredientIcon name={ingredient.name} category={ingredient.category} size={16} color={active ? colors.onAccent : colors.sageDeep} />
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {ingredient.name}
                    </Text>
                  </Pressable>
                );
              })}
              {ingredients.length === 0 && (
                <View style={styles.noMatchesWrap} accessibilityLiveRegion="polite">
                  <Text style={styles.noMatches}>
                    {query.trim() ? `No ingredients match “${query.trim()}”.` : 'No ingredients available.'}
                  </Text>
                  {confirmedEmptyQuery === query.trim() && query.trim() ? (
                    <Pressable
                      onPress={askAssistant}
                      accessibilityRole="button"
                      accessibilityLabel={`Ask Chef Assistant about ${query.trim()}`}
                      style={styles.assistantAction}
                    >
                      <Ionicons name="sparkles-outline" size={16} color={colors.onAccent} />
                      <Text style={styles.assistantActionText}>Ask Chef Assistant</Text>
                    </Pressable>
                  ) : null}
                </View>
              )}
            </ScrollView>
          </>
        )}
        {pageError ? <Pressable onPress={() => loadPage(pageErrorPage ?? pagination.page)} accessibilityRole="button" accessibilityLabel="Retry ingredient page" style={styles.pageRetry}><Text style={styles.searchErrorText}>{pageError} Tap to retry.</Text></Pressable> : null}
        </>
        ) : null}
        {recipeMode ? (
          <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chipRow}>
            {recipeIngredients.map((ingredient, index) => (
              <Pressable key={`${ingredient.id || 'missing'}-${index}`} disabled={!ingredient.id}
                onPress={() => { clearSubstitutionState(); setSelected(ingredient); }}
                accessibilityRole="button" accessibilityLabel={ingredient.id ? ingredient.name : `${ingredient.name}, catalog ID unavailable`}
                accessibilityState={{ disabled: !ingredient.id, selected: ingredient.id && ingredient.id === selected?.id }}
                style={[styles.chip, ingredient.id === selected?.id && ingredient.id && styles.chipActive]}>
                <IngredientIcon name={ingredient.name} size={16} color={ingredient.id === selected?.id && ingredient.id ? colors.onAccent : colors.sageDeep} />
                <Text style={[styles.chipText, ingredient.id === selected?.id && ingredient.id && styles.chipTextActive]}>{ingredient.name}{ingredient.id ? '' : ' · unavailable'}</Text>
              </Pressable>
            ))}
            {recipeIngredients.length === 0 ? <Text style={styles.noMatches}>No ingredients listed for this recipe.</Text> : null}
          </ScrollView>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          asTab && { paddingBottom: tabBarScrollClearance(insets.bottom) },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {selected ? (
          <>
            <View style={styles.selectedHeader}>
              <View style={styles.heroCircleWrap}>
                <View style={styles.heroCircle}>
                  <IngredientIcon name={selected.name} category={selected.category} size={28} />
                </View>
              </View>
              <View style={styles.selectedCopy}>
                <Text style={styles.title} numberOfLines={2}>Swaps for {selected.name}</Text>
                <Text style={styles.subtitle}>
                  {substitutionStateIsCurrent && !substitutionState.loading && !substitutionState.error
                    ? `${substitutionState.substitutes.length} catalog ${substitutionState.substitutes.length === 1 ? 'option' : 'options'} · tap one for guidance`
                    : 'Live catalog ingredient'}
                </Text>
              </View>
            </View>

            {renderSubstitutions()}
          </>
        ) : (
          <View style={styles.resultStatus}>
            <Ionicons name="search-outline" size={28} color={colors.sageDeep} />
            <Text style={styles.statusTitle}>Choose an ingredient</Text>
            <Text style={styles.statusText}>
              {recipeMode ? 'Select a linked recipe ingredient, or Browse All.' : 'Search the live WeCooked catalog to view available substitutions.'}
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function makeStyles(colors, shadow) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.cream },
    recipeBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 44,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      backgroundColor: colors.sagePale,
    },
    recipeBannerText: {
      flex: 1,
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.xs,
      color: colors.sageDeep,
    },
    recipeBannerLink: {
      fontFamily: typography.body.bold,
      fontSize: typography.sizes.xs,
      color: colors.sageDeep,
      textDecorationLine: 'underline',
    },
    searchWrap: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: colors.hairline,
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.paper,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.hairline,
      paddingHorizontal: spacing.md,
      height: 44,
    },
    searchInput: {
      flex: 1,
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.base,
      color: colors.ink,
      height: '100%',
      outlineStyle: 'none',
    },
    pickerLabel: {
      fontFamily: typography.body.bold,
      fontSize: 11,
      letterSpacing: 1,
      color: colors.inkFaint,
      marginTop: spacing.md,
      marginBottom: spacing.sm,
      flexShrink: 1,
    },
    chipRow: { gap: spacing.sm, paddingRight: spacing.lg, paddingBottom: spacing.xs },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: spacing.md,
      paddingVertical: 8,
      borderRadius: radius.pill,
      backgroundColor: colors.paper,
      borderWidth: 1,
      borderColor: colors.hairline,
    },
    chipActive: { backgroundColor: colors.sageDeep, borderColor: colors.sageDeep },
    chipText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.inkSoft,
    },
    chipTextActive: { color: colors.onAccent },
    searchStatus: {
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      paddingBottom: spacing.xs,
    },
    searchStatusText: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      color: colors.inkSoft,
    },
    labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
    pager: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.md, marginBottom: spacing.sm },
    pagerButton: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.hairline, backgroundColor: colors.paper },
    pagerText: { fontFamily: typography.body.medium, fontSize: typography.sizes.xs, color: colors.inkSoft },
    pageStatus: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    pageButtonDisabled: { opacity: 0.35 },
    pageRetry: { paddingVertical: spacing.sm, alignItems: 'center' },
    searchErrorText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      color: colors.error,
      textAlign: 'center',
    },
    noMatches: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      color: colors.inkFaint,
      paddingVertical: spacing.sm,
    },
    noMatchesWrap: { alignItems: 'flex-start', gap: spacing.sm, paddingBottom: spacing.xs },
    assistantAction: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      backgroundColor: colors.sageDeep,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    assistantActionText: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.sm,
      color: colors.onAccent,
    },
    scroll: {
      padding: spacing.lg,
      paddingBottom: spacing.xxxl,
      flexGrow: 1,
    },
    selectedHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      marginBottom: spacing.lg,
    },
    heroCircleWrap: {
      borderRadius: radius.md,
    },
    heroCircle: {
      width: 54,
      height: 54,
      borderRadius: radius.md,
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    selectedCopy: { flex: 1 },
    eyebrow: {
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.xs,
      color: colors.inkFaint,
      letterSpacing: 1,
      marginBottom: spacing.xs,
    },
    title: {
      fontFamily: typography.display.fontFamily,
      fontSize: 20,
      color: colors.ink,
      marginBottom: 3,
    },
    subtitle: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.xs,
      color: colors.inkSoft,
      lineHeight: 16,
    },
    swapCard: {
      alignSelf: 'stretch',
      backgroundColor: colors.paper,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.hairline,
      padding: spacing.md,
      marginBottom: spacing.sm,
      minHeight: 44,
    },
    swapCardExpanded: { borderColor: colors.sageDeep },
    swapCardInner: { gap: spacing.sm },
    swapTopRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
    swapIconWrap: {
      width: 46,
      height: 46,
      borderRadius: radius.md,
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    swapBody: { flex: 1 },
    swapHeaderRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: spacing.sm,
      marginBottom: spacing.xs,
    },
    contextBadgeWrap: {
      flexShrink: 1,
      maxWidth: '42%',
      overflow: 'hidden',
    },
    swapName: {
      flex: 1,
      fontFamily: typography.body.semibold,
      fontSize: typography.sizes.md,
      lineHeight: 20,
      color: colors.ink,
    },
    swapDesc: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      color: colors.inkSoft,
      lineHeight: 19,
      marginBottom: 0,
    },
    swapCardFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: spacing.sm,
    },
    expandedSwapDetails: { marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.hairline, gap: spacing.sm },
    expandedSwapContext: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.xs, color: colors.inkSoft },
    addToListButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, marginTop: spacing.sm, borderRadius: radius.pill, backgroundColor: colors.sageDeep },
    inListRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.sm },
    inListText: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm, color: colors.sageDeep },
    addToListText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.sm, color: colors.onAccent },
    swapDetailAction: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.sm, borderRadius: radius.md, backgroundColor: colors.sagePale },
    swapDetailActionText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.sm, color: colors.sageDeep },
    guidancePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: 5,
      borderRadius: radius.pill,
      backgroundColor: colors.sagePale,
    },
    guidanceText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.xs,
      color: colors.inkFaint,
    },
    resultStatus: {
      alignSelf: 'stretch',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.xl,
      paddingVertical: spacing.xxl,
      backgroundColor: colors.paper,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.hairline,
    },
    statusTitle: {
      fontFamily: typography.display.fontFamily,
      fontSize: typography.sizes.md,
      color: colors.ink,
      textAlign: 'center',
    },
    statusText: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      lineHeight: 19,
      color: colors.inkSoft,
      textAlign: 'center',
    },
    errorText: {
      fontFamily: typography.body.medium,
      fontSize: typography.sizes.sm,
      lineHeight: 19,
      color: colors.error,
      textAlign: 'center',
    },
  });
}
