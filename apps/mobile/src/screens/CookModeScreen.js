import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle } from 'react-native-svg';
import { usePreventRemove } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import RecipeImage from '../components/RecipeImage';
import { unitLabel } from '../api/recipeOptions';
import { isValidSwapAmount } from '../utils/swapAmount';
import { isCanonicalIngredientId } from '../api/substitutionService';
import { getRecipeTimeEstimate } from '../api/recipeService';
import { notify } from '../utils/alert';
import {
  cancelAllCookTimerNotifications,
  cancelCookTimerNotification,
  scheduleCookTimerNotification,
} from '../notifications/cookTimerNotifications';
import { useCookHistory } from '../context/CookHistoryContext';
import { useAuth } from '../context/AuthContext';
import { getCookHistoryErrorMessage } from '../api/cookHistoryErrors';
import { authoredSpiceLevels, matchingCookingTimer, selectedCookingIngredients } from '../utils/cookingSelection';
import {
  clampCookStepIndex,
  cookModeIngredientUsages,
  cookModeSteps,
  formatMinutes,
} from '../utils/recipe';
import { autoStepTimers, autoTimerBudget } from '../utils/autoStepTimer';
import {
  COOK_TIMER_STATES,
  createCookTimerEndAt,
  formatCookTimer,
  getCookTimerRemainingMs,
  validateCookTimerDuration,
} from '../utils/cookTimer';

const IDLE_TIMER = Object.freeze({
  status: COOK_TIMER_STATES.IDLE,
  durationMs: 0,
  remainingMs: 0,
  endAtMs: null,
});

const MAX_ACTIVE_TIMERS = 4;
const TIMER_INPUT_LIMITS = Object.freeze({ hours: 1, minutes: 2, seconds: 2 });

// Presentation only. Available choices and complete ingredient lists come from cookingSelection.
const SPICE_PRESENTATION = Object.freeze({
  none: { label: 'None', flames: 0, hint: 'The authored no-heat ingredient list.' },
  mild: { label: 'Mild', flames: 1, hint: 'Just a gentle background warmth.' },
  medium: { label: 'Medium', flames: 2, hint: 'A balanced kick.' },
  hot: { label: 'Hot', flames: 3, hint: 'Bold and fiery — bring water.' },
  extra_hot: { label: 'Extra Hot', flames: 4, hint: 'Bold, intense heat.' },
});

export default function CookModeScreen({ navigation, route }) {
  const { status, user, sessionIdentity } = useAuth();
  const params = route.params || {};
  if (status !== 'authenticated' || !user?.id || sessionIdentity?.ownerId !== user.id) {
    return <View><Text>Please log in to cook.</Text></View>;
  }
  const sessionKey = `${user.id}:${sessionIdentity.generation}:${sessionIdentity.localSessionRevision}`;
  const selectionKey = JSON.stringify([
    params.recipe?.id, params.recipe?.updatedAt, params.servings, params.spiceLevel,
  ]);
  return <CookModeSession key={`${sessionKey}:${selectionKey}`} navigation={navigation} route={route} />;
}

function useServingTimeEstimate(recipe, servings, enabled) {
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const requested = enabled && Number.isSafeInteger(recipe.servings) && servings !== recipe.servings
    && /^[a-f\d]{24}$/i.test(recipe.id || '') && Number.isFinite(Date.parse(recipe.updatedAt));
  const key = JSON.stringify([recipe.id, recipe.updatedAt, servings, requested, attempt]);
  const identity = useRef({ key });
  if (identity.current.key !== key) identity.current = { key };
  // Keep the last good estimate on screen while the next one loads.
  const lastReady = useRef({ recipe: null, result: null });
  const recipeKey = `${recipe.id}:${recipe.updatedAt}`;
  if (lastReady.current.recipe !== recipeKey) lastReady.current = { recipe: recipeKey, result: null };
  useEffect(() => {
    if (!requested) return undefined;
    const owner = identity.current;
    let cancelled = false;
    setState({ owner, phase: 'loading' });
    getRecipeTimeEstimate(recipe.id, { servings, expectedUpdatedAt: recipe.updatedAt, baseServings: recipe.servings })
      .then((result) => {
        if (cancelled || identity.current !== owner) return;
        lastReady.current.result = result;
        setState({ owner, phase: 'ready', result });
      })
      .catch((error) => { if (!cancelled && identity.current === owner) setState({ owner, phase: 'error', error }); });
    return () => { cancelled = true; };
  }, [key]);
  const current = requested && state?.owner === identity.current ? state : { phase: requested ? 'loading' : 'idle' };
  const result = current.result ?? (requested && current.phase === 'loading' ? lastReady.current.result : undefined);
  return { ...current, result, retry: () => setAttempt((value) => value + 1) };
}

function CookModeSession({ navigation, route }) {
  const params = route.params || {};
  const recipe = params.recipe || {};
  // Only a real backend recipe (RecipeDetailScreen's ApiRecipeDetail path)
  // has a Recipe id Cook History can record against. LegacyRecipeDetail's
  // mock recipes (ids like "r1") never carry this flag and can never be
  // tracked — there is no backend identity for them to attach an event to.
  const isApiRecipe = params.recipeSource === 'api';
  const canSelectSubstitutes = isApiRecipe && typeof recipe.id === 'string' && !!recipe.id
    && typeof recipe.updatedAt === 'string' && Number.isFinite(Date.parse(recipe.updatedAt));
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(colors);
  const { recordCompletion } = useCookHistory();
  const [isFinishing, setIsFinishing] = useState(false);
  // A ref, not just the `isFinishing` state: state updates are async, so two
  // onPress calls dispatched in the same tick could both read the same stale
  // `isFinishing` closure. The ref is set/read synchronously, so it is the
  // actual guard against a double-tap firing two POSTs; `isFinishing` only
  // drives the disabled/opacity UI.
  const isFinishingRef = useRef(false);
  // One timer per step (key = step order; 0 = the prep screen). Several can run
  // at once; the screen only controls the timer of the step you are viewing.
  const [timers, setTimers] = useState({});
  const [timerInput, setTimerInput] = useState({ hours: '', minutes: '', seconds: '' });
  const [timerError, setTimerError] = useState('');
  const [timerMode, setTimerMode] = useState('auto');
  const timersRef = useRef({});
  const focusKeyRef = useRef(0);
  const mountedRef = useRef(true);
  const intervalRef = useRef(null);
  const timerGenerationRef = useRef(0);
  const invalidLengthFieldsRef = useRef(new Set());
  const promptGenerationRef = useRef(0);
  const activePromptRef = useRef(null);

  const getTimer = (key) => timersRef.current[key] || IDLE_TIMER;

  const commitTimer = useCallback((key, nextTimer) => {
    const map = { ...timersRef.current };
    if (nextTimer.status === COOK_TIMER_STATES.IDLE) delete map[key];
    else map[key] = nextTimer;
    timersRef.current = map;
    if (mountedRef.current) setTimers(map);
  }, []);

  const clearAllTimers = useCallback(() => {
    timersRef.current = {};
    void cancelAllCookTimerNotifications();
    if (mountedRef.current) setTimers({});
  }, []);

  const completeTimer = useCallback((key) => {
    const current = timersRef.current[key];
    if (!current || current.status !== COOK_TIMER_STATES.RUNNING) return;
    commitTimer(key, { ...current, status: COOK_TIMER_STATES.COMPLETED, remainingMs: 0, endAtMs: null });
    if (mountedRef.current) {
      AccessibilityInfo.announceForAccessibility?.(Number(key) > 0 ? `Step ${key} timer complete` : 'Timer complete');
    }
  }, [commitTimer]);

  const reconcileTimers = useCallback(
    (nowMs = Date.now(), generation = timerGenerationRef.current) => {
      if (!mountedRef.current || generation !== timerGenerationRef.current) return;
      for (const [key, current] of Object.entries(timersRef.current)) {
        if (current.status !== COOK_TIMER_STATES.RUNNING) continue;
        const remainingMs = getCookTimerRemainingMs(current.endAtMs, nowMs);
        if (remainingMs === null) continue;
        if (remainingMs <= 0) completeTimer(key);
        else if (remainingMs !== current.remainingMs) commitTimer(key, { ...current, remainingMs });
      }
    },
    [commitTimer, completeTimer]
  );

  useEffect(() => {
    mountedRef.current = true;
    // Drop alerts left over from an earlier session (e.g. the app was killed).
    void cancelAllCookTimerNotifications();
    return () => {
      mountedRef.current = false;
      void cancelAllCookTimerNotifications();
      timerGenerationRef.current += 1;
      promptGenerationRef.current += 1;
      activePromptRef.current = null;
      timersRef.current = {};
      if (intervalRef.current !== null) clearInterval(intervalRef.current);
      intervalRef.current = null;
    };
  }, []);

  const anyRunning = Object.values(timers).some((item) => item.status === COOK_TIMER_STATES.RUNNING);
  useEffect(() => {
    if (!anyRunning) return undefined;
    const generation = timerGenerationRef.current;
    const reconcileOwnedTimers = () => reconcileTimers(Date.now(), generation);
    reconcileOwnedTimers();
    intervalRef.current = setInterval(reconcileOwnedTimers, 250);
    return () => {
      if (intervalRef.current !== null) clearInterval(intervalRef.current);
      intervalRef.current = null;
    };
  }, [reconcileTimers, anyRunning]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (mountedRef.current && nextState === 'active') reconcileTimers();
    });
    return () => subscription.remove();
  }, [reconcileTimers]);

  const activeTimerCount = Object.values(timers).filter((item) =>
    item.status === COOK_TIMER_STATES.RUNNING
    || (item.status === COOK_TIMER_STATES.PAUSED && item.remainingMs > 0)).length;
  const hasActiveTimer = activeTimerCount > 0;

  usePreventRemove(hasActiveTimer, ({ data }) => {
    if (!mountedRef.current || activePromptRef.current !== null) return;

    const promptGeneration = promptGenerationRef.current + 1;
    promptGenerationRef.current = promptGeneration;
    activePromptRef.current = promptGeneration;
    const ownsPrompt = () =>
      mountedRef.current && activePromptRef.current === promptGeneration;
    const stay = () => {
      if (!ownsPrompt()) return;
      activePromptRef.current = null;
    };
    const discard = () => {
      if (!ownsPrompt()) return;
      activePromptRef.current = null;
      promptGenerationRef.current += 1;
      invalidLengthFieldsRef.current.clear();
      timerGenerationRef.current += 1;
      clearAllTimers();
      setTimerInput({ hours: '', minutes: '', seconds: '' });
      setTimerError('');
      navigation.dispatch(data.action);
    };

    const noun = activeTimerCount > 1 ? 'timers' : 'timer';
    if (Platform.OS === 'web') {
      const accepted =
        typeof window !== 'undefined' &&
        window.confirm(`Discard ${noun}?\n\nLeaving Cook Mode will discard the active ${noun}.`);
      if (accepted) discard();
      else stay();
      return;
    }

    Alert.alert(`Discard ${noun}?`, `Leaving Cook Mode will discard the active ${noun}.`, [
      { text: 'Stay', style: 'cancel', onPress: stay },
      { text: `Discard ${noun} and leave`, style: 'destructive', onPress: discard },
    ]);
  });

  const updateTimerInput = (field, value) => {
    const limit = TIMER_INPUT_LIMITS[field];
    if (value.length > limit) {
      invalidLengthFieldsRef.current.add(field);
      setTimerInput((current) => ({ ...current, [field]: '' }));
      setTimerError('Enter a duration from 00:00:01 to 03:00:00.');
      return;
    }
    invalidLengthFieldsRef.current.delete(field);
    setTimerInput((current) => ({ ...current, [field]: value }));
    setTimerError('');
  };

  const beginTimer = (durationMs, key = focusKeyRef.current) => {
    if (!mountedRef.current || getTimer(key).status !== COOK_TIMER_STATES.IDLE) return;
    const active = Object.values(timersRef.current).filter((item) =>
      item.status === COOK_TIMER_STATES.RUNNING
      || (item.status === COOK_TIMER_STATES.PAUSED && item.remainingMs > 0)).length;
    if (active >= MAX_ACTIVE_TIMERS) {
      setTimerError(`You can run up to ${MAX_ACTIVE_TIMERS} timers at once. Finish or reset one first.`);
      return;
    }
    const endAtMs = createCookTimerEndAt(Date.now(), durationMs);
    if (endAtMs === null) {
      setTimerError('The timer could not start. Please try again.');
      return;
    }
    setTimerError('');
    commitTimer(key, { status: COOK_TIMER_STATES.RUNNING, durationMs, remainingMs: durationMs, endAtMs });
    void scheduleCookTimerNotification({ key, endAtMs, recipeTitle: recipe.title });
  };

  const startTimer = () => {
    if (getTimer(focusKeyRef.current).status !== COOK_TIMER_STATES.IDLE) return;
    if (invalidLengthFieldsRef.current.size > 0) {
      setTimerError('Enter a duration from 00:00:01 to 03:00:00.');
      return;
    }
    const validation = validateCookTimerDuration(timerInput);
    if (!validation.ok) {
      setTimerError(validation.error);
      return;
    }
    beginTimer(validation.durationMs);
  };

  const pauseTimer = () => {
    const key = focusKeyRef.current;
    const current = getTimer(key);
    if (current.status !== COOK_TIMER_STATES.RUNNING) return;
    const remainingMs = getCookTimerRemainingMs(current.endAtMs, Date.now());
    if (remainingMs === null) return;
    if (remainingMs <= 0) {
      completeTimer(key);
      return;
    }
    commitTimer(key, { ...current, status: COOK_TIMER_STATES.PAUSED, remainingMs, endAtMs: null });
    void cancelCookTimerNotification(key);
  };

  const resumeTimer = () => {
    const key = focusKeyRef.current;
    const current = getTimer(key);
    if (current.status !== COOK_TIMER_STATES.PAUSED || current.remainingMs <= 0) return;
    const endAtMs = createCookTimerEndAt(Date.now(), current.remainingMs);
    if (endAtMs === null) return;
    commitTimer(key, { ...current, status: COOK_TIMER_STATES.RUNNING, endAtMs });
    void scheduleCookTimerNotification({ key, endAtMs, recipeTitle: recipe.title });
  };

  const resetTimer = () => {
    promptGenerationRef.current += 1;
    activePromptRef.current = null;
    invalidLengthFieldsRef.current.clear();
    commitTimer(focusKeyRef.current, IDLE_TIMER);
    void cancelCookTimerNotification(focusKeyRef.current);
    setTimerInput({ hours: '', minutes: '', seconds: '' });
    setTimerError('');
  };

  const steps = useMemo(() => cookModeSteps(recipe), [recipe]);
  const baseServings = Number.isSafeInteger(recipe.servings) && recipe.servings > 0 && recipe.servings <= 100
    ? recipe.servings
    : undefined;
  const cookServings = baseServings === undefined
    ? undefined
    : Number.isSafeInteger(params.servings) && params.servings > 0 && params.servings <= 100
      ? params.servings
      : baseServings;
  const spiceLevels = authoredSpiceLevels(recipe);
  const initialSpiceLevel = spiceLevels.length > 0
    ? (params.spiceLevel === undefined ? spiceLevels[0] : params.spiceLevel) : null;
  const [cookSpiceLevel, setCookSpiceLevel] = useState(initialSpiceLevel);
  const selectedIngredients = selectedCookingIngredients(recipe, cookSpiceLevel);
  const checklist = useMemo(
    () => cookModeIngredientUsages(recipe, cookServings, params.ingredients, selectedIngredients, cookSpiceLevel),
    [recipe, cookServings, params.ingredients, selectedIngredients, cookSpiceLevel]
  );

  const [phase, setPhase] = useState('prep');
  const [immersive, setImmersive] = useState(false);
  const [checked, setChecked] = useState({});
  const [stepIndex, setStepIndex] = useState(0);
  const [substitutions, setSubstitutions] = useState({});
  // Feedback for the gather step: the "not ready yet" warning (shown after a first
  // Start tap) and a short confirmation after a swap is applied.
  const [gatherNotice, setGatherNotice] = useState(false);
  const [swapNotice, setSwapNotice] = useState(null);
  const defaultTimeComposition = selectedIngredients === recipe.ingredients
    && cookSpiceLevel === (recipe.cooking?.defaultSpiceLevel ?? null) && Object.keys(substitutions).length === 0;
  const timeEstimate = useServingTimeEstimate(recipe, cookServings, isApiRecipe && defaultTimeComposition);
  const activeSubstitutionRef = useRef(null);
  const substitutionSequenceRef = useRef(0);
  const spicePromptRef = useRef(null);
  const gatherRef = useRef(null);
  gatherRef.current = { phase, checklist, checked, substitutions, cookSpiceLevel };

  const explicitBaseTime = [recipe.prepTimeMinutes, recipe.cookTimeMinutes]
    .every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 1440);
  const estimatedTime = defaultTimeComposition && timeEstimate.result?.isEstimated ? timeEstimate.result : null;
  const totalMinutes = estimatedTime ? estimatedTime.totalTimeMinutes
    : explicitBaseTime ? recipe.prepTimeMinutes + recipe.cookTimeMinutes : null;
  const timeSummary = isApiRecipe ? (
    <View style={styles.timeSummary} accessibilityLiveRegion="polite">
      {totalMinutes !== null && (
        <View style={styles.timeSummaryRow}>
          <Ionicons name="time-outline" size={16} color={colors.inkSoft} />
          <Text style={styles.timeSummaryValue}>{formatMinutes(totalMinutes)}</Text>
          <Text style={styles.timeSummaryText}>total time</Text>
        </View>
      )}
      {timeEstimate.error?.code === 'RECIPE_STALE' && (
        <Text style={styles.timeSummaryText}>Recipe changed. Reopen recipe details for a current time.</Text>
      )}
      {defaultTimeComposition && timeEstimate.phase === 'error' && timeEstimate.error?.code !== 'SERVING_TIME_ESTIMATES_DISABLED' && (
        <Pressable onPress={timeEstimate.retry} accessibilityRole="button" accessibilityLabel="Retry time estimate" style={styles.timeRetry}>
          <Text style={styles.timeSummaryText}>Retry time estimate</Text>
        </Pressable>
      )}
    </View>
  ) : null;

  const closeSubstitutionFinder = (request = activeSubstitutionRef.current) => {
    if (activeSubstitutionRef.current !== request) return;
    activeSubstitutionRef.current = null;
  };

  const openSubstitutionFinder = (ingredient, index) => {
    const current = gatherRef.current;
    if (!mountedRef.current || !canSelectSubstitutes || spicePromptRef.current || current.phase !== 'prep' || current.checked[index]
      || current.checklist[index]?.usageKey !== ingredient.usageKey || !isCanonicalIngredientId(ingredient.ingredientId)) return;
    const request = { usageKey: ingredient.usageKey, index, ingredient, sequence: ++substitutionSequenceRef.current };
    activeSubstitutionRef.current = request;
    navigation.navigate('CookSwap', {
      requestToken: request.sequence,
      usageKey: ingredient.usageKey,
      ingredient: { ingredientId: ingredient.ingredientId, name: ingredient.name, qty: ingredient.qty },
    });
  };

  const confirmSubstitution = (request, selection) => {
    const current = gatherRef.current;
    if (!mountedRef.current || spicePromptRef.current || activeSubstitutionRef.current !== request || current.phase !== 'prep'
      || current.checked[request.index] || current.checklist[request.index]?.usageKey !== request.usageKey
      || selection.substitution.source.id.toLowerCase() !== request.ingredient.ingredientId.toLowerCase()
      || !isCanonicalIngredientId(selection.substitution.substitute.id)) return;
    const next = { ...current.substitutions, [request.usageKey]: selection };
    gatherRef.current.substitutions = next;
    setSubstitutions(next);
    const swapMessage = `Swapped ${request.ingredient.name} for ${selection.substitution.substitute.name}.`;
    setSwapNotice(swapMessage);
    closeSubstitutionFinder(request);
  };

  // The swap screen returns its choice as plain route params. It applies only
  // while the request that issued the token is still the active one (same
  // usage, spice level, recipe revision and gather phase), and is validated
  // again here because it crossed a screen boundary.
  const swapResult = route.params?.swapResult;
  useEffect(() => {
    if (!swapResult) return;
    navigation.setParams?.({ swapResult: undefined });
    const request = activeSubstitutionRef.current;
    const selection = swapResult.selection;
    const substitution = selection?.substitution;
    if (!request || swapResult.requestToken !== request.sequence || swapResult.usageKey !== request.usageKey
      || typeof substitution?.source?.id !== 'string' || typeof substitution?.substitute?.id !== 'string') return;
    const confirmed = selection.quantityConfirmed === true;
    if (confirmed ? !isValidSwapAmount(selection.quantity, selection.unit)
      : (selection.quantity !== null || selection.unit !== null)) return;
    confirmSubstitution(request, {
      substitution,
      quantity: confirmed ? selection.quantity.trim() : null,
      unit: confirmed ? selection.unit : null,
      quantityConfirmed: confirmed,
    });
  }, [swapResult]);

  const revertSubstitution = (usageKey, replacement) => {
    if (!mountedRef.current || gatherRef.current.substitutions[usageKey] !== replacement) return;
    closeSubstitutionFinder();
    const next = { ...gatherRef.current.substitutions };
    delete next[usageKey];
    gatherRef.current.substitutions = next;
    setSubstitutions(next);
    setSwapNotice(null);
  };

  const updateChecked = (next) => {
    if (!mountedRef.current) return;
    gatherRef.current.checked = next;
    setChecked(next);
    closeSubstitutionFinder();
  };

  const changeSpiceLevel = (level) => {
    const current = gatherRef.current;
    if (!mountedRef.current || current.phase !== 'prep' || !spiceLevels.includes(level)
      || current.cookSpiceLevel === level || spicePromptRef.current) return;
    const prompt = { from: current.cookSpiceLevel };
    const needsConfirmation = Object.keys(current.substitutions).length > 0;
    const cancel = () => { if (spicePromptRef.current === prompt) spicePromptRef.current = null; };
    const apply = () => {
      if (!mountedRef.current || (needsConfirmation && spicePromptRef.current !== prompt)
        || gatherRef.current.cookSpiceLevel !== prompt.from || gatherRef.current.phase !== 'prep') return;
      spicePromptRef.current = null;
      closeSubstitutionFinder();
      gatherRef.current.cookSpiceLevel = level;
      gatherRef.current.checked = {};
      gatherRef.current.substitutions = {};
      setCookSpiceLevel(level);
      setChecked({});
      setSubstitutions({});
    };
    if (!needsConfirmation) { apply(); return; }
    spicePromptRef.current = prompt;
    const message = 'Changing spice level clears your session substitutions and ingredient checklist.';
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(message)) apply();
      else cancel();
    } else {
      Alert.alert('Change spice level?', message, [
        { text: 'Keep current spice', style: 'cancel', onPress: cancel },
        { text: 'Change spice and clear substitutions', style: 'destructive', onPress: apply },
      ], { cancelable: true, onDismiss: cancel });
    }
  };

  const safeStepIndex = clampCookStepIndex(stepIndex, steps.length);
  const step = steps[safeStepIndex] || null;
  const isLast = steps.length > 0 && safeStepIndex === steps.length - 1;
  const gathered = checklist.reduce((count, _, index) => count + (checked[index] ? 1 : 0), 0);
  const allChecked = checklist.length > 0 && gathered === checklist.length;
  // Ready = checked off, or swapped for something else. Optional items never block.
  const unresolved = checklist
    .map((usage, index) => ({ usage, index }))
    .filter(({ usage, index }) => !checked[index] && !substitutions[usage.usageKey] && !usage.optional);
  const showGatherNotice = gatherNotice && unresolved.length > 0;
  const gatherNoticeText = (() => {
    const names = unresolved.slice(0, 3).map(({ usage }) => usage.name.replace(/ · optional$/, ''));
    const extra = unresolved.length - names.length;
    const list = names.join(', ') + (extra > 0 ? ` and ${extra} more` : '');
    return `${unresolved.length} ingredient${unresolved.length === 1 ? ' is' : 's are'} not ready yet: ${list}. Check ${unresolved.length === 1 ? 'it' : 'them'} off, or tap Substitute if you don't have ${unresolved.length === 1 ? 'it' : 'them'}.`;
  })();

  useEffect(() => {
    if (unresolved.length === 0 && gatherNotice) setGatherNotice(false);
  }, [unresolved.length, gatherNotice]);

  useEffect(() => {
    if (!swapNotice) return undefined;
    const timer = setTimeout(() => setSwapNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [swapNotice]);

  const toggleAll = () => {
    updateChecked(allChecked ? {} : Object.fromEntries(checklist.map((_, index) => [index, true])));
  };

  // Auto mode starts the step's timer as the step opens: an authored preset
  // first, else the estimate. Timers from earlier steps keep running beside it,
  // and a step that already has a timer (running, paused or finished) is never
  // restarted. Manual mode never auto-starts.
  const autoStartStepTimer = (order) => {
    if (timerMode !== 'auto' || !mountedRef.current) return;
    if (getTimer(order).status !== COOK_TIMER_STATES.IDLE) return;
    const next = matchingCookingTimer(recipe, order, cookServings, cookSpiceLevel)
      || autoTimers.find((timer) => timer.order === order);
    if (!next) return;
    beginTimer(next.durationSeconds * 1000, order);
  };

  const startCooking = () => {
    if (steps.length === 0) return;
    // First tap with items still open explains what is missing; tapping again
    // ("Start anyway") goes ahead, so a missing swap can never trap the cook.
    if (unresolved.length > 0 && !gatherNotice) {
      setGatherNotice(true);
      return;
    }
    setGatherNotice(false);
    setSwapNotice(null);
    closeSubstitutionFinder();
    spicePromptRef.current = null;
    setStepIndex(0);
    setImmersive(false);
    setPhase('cook');
    autoStartStepTimer(steps[0].order);
  };

  const goPrevious = () => {
    if (safeStepIndex === 0) {
      setPhase('prep');
      return;
    }
    setStepIndex((index) => clampCookStepIndex(index - 1, steps.length));
  };

  // A cook-history event is recorded ONLY here — the intentional Finish tap
  // at the end of the guided flow. Opening CookMode, viewing the prep
  // checklist, advancing a step, or exiting early must never create one.
  const finishCooking = async () => {
    if (isFinishingRef.current) return; // serializes Finish: a rapid double-tap is ignored, never a second POST.

    if (!isApiRecipe) {
      // No real backend recipe id to attach an event to — honest, not a
      // failure retry loop.
      notify('Nicely done!', 'Cook history isn’t available for this recipe.', () => navigation.goBack());
      return;
    }

    isFinishingRef.current = true;
    setIsFinishing(true);
    try {
      if (cookServings === undefined) {
        await recordCompletion({ recipeId: recipe.id });
      } else {
        await recordCompletion({ recipeId: recipe.id, servings: cookServings });
      }
      if (!mountedRef.current) return;
      notify('Nicely done! 👏', `${recipe.title} is cooked. Enjoy your meal.`, () => {
        if (mountedRef.current) navigation.goBack();
      });
    } catch (err) {
      // Never pretend it saved: no navigation, no local "cooked" state — the
      // user stays on this step and can tap Finish again to retry.
      if (mountedRef.current) notify('Could not save', getCookHistoryErrorMessage(err));
    } finally {
      isFinishingRef.current = false;
      if (mountedRef.current) setIsFinishing(false);
    }
  };

  const goNext = () => {
    if (steps.length === 0) return;
    if (isLast) {
      finishCooking();
      return;
    }
    setStepIndex((index) => clampCookStepIndex(index + 1, steps.length));
    autoStartStepTimer(steps[clampCookStepIndex(safeStepIndex + 1, steps.length)].order);
  };

  const title = recipe.title || 'Cook Mode';
  const preset = phase === 'cook'
    ? matchingCookingTimer(recipe, step?.order, cookServings, cookSpiceLevel) : null;
  // Estimated step timers from the recipe's total time (the selected-serving
  // estimate when available). Authored presets above always take precedence.
  const autoTimers = useMemo(
    () => autoStepTimers(steps, autoTimerBudget(recipe, estimatedTime)),
    [steps, recipe, estimatedTime]
  );
  const autoPreset = phase === 'cook' && !preset
    ? autoTimers.find((timer) => timer.order === step?.order) || null : null;
  // The timer being controlled belongs to the step on screen (a timer started on
  // the prep screen belongs to step 1); every other started timer is listed as a
  // chip that jumps to its step.
  const focusKey = step?.order ?? 0;
  focusKeyRef.current = focusKey;
  const timer = timers[focusKey] || IDLE_TIMER;
  const otherTimers = Object.entries(timers)
    .filter(([key]) => Number(key) !== focusKey)
    .map(([key, item]) => ({ key: Number(key), ...item }))
    .sort((a, b) => a.key - b.key);
  const focusTimer = (key) => {
    if (!mountedRef.current) return;
    if (key === 0) { setPhase('prep'); return; }
    const index = steps.findIndex((item) => item.order === key);
    if (index < 0) return;
    setStepIndex(index);
    setImmersive(false);
    setPhase('cook');
  };
  const timerPanel = (
    <CookTimerPanel
      colors={colors}
      styles={styles}
      timer={timer}
      otherTimers={otherTimers}
      onFocusTimer={focusTimer}
      step={step}
      immersive={phase === 'cook' && immersive}
      onOpenImmersive={phase === 'cook' ? () => setImmersive(true) : undefined}
      onCloseImmersive={() => setImmersive(false)}
      input={timerInput}
      error={timerError}
      onChangeInput={updateTimerInput}
      onStart={startTimer}
      preset={preset}
      autoPreset={autoPreset}
      timerMode={timerMode}
      onStartPreset={() => {
        if (getTimer(focusKeyRef.current).status !== COOK_TIMER_STATES.IDLE) return;
        const chosen = preset || (timerMode === 'auto' ? autoPreset : null);
        if (chosen) beginTimer(chosen.durationSeconds * 1000);
      }}
      onPause={pauseTimer}
      onResume={resumeTimer}
      onReset={resetTimer}
    />
  );

  if (selectedIngredients === null) {
    return (
      <View style={styles.root}>
        <CookHeader title={title} topInset={insets.top} colors={colors} styles={styles} onBack={() => navigation.goBack()} />
        <Text style={styles.emptyText}>That spice level is no longer available. Return to the recipe and choose again.</Text>
      </View>
    );
  }

  if (phase === 'prep') {
    return (
      <View style={styles.root}>
        <CookHeader
          title={title}
          topInset={insets.top}
          colors={colors}
          styles={styles}
          onBack={() => navigation.goBack()}
        />

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.prepScroll}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.prepEyebrow}>Before you start</Text>
          <Text style={styles.prepTitle}>Gather your ingredients</Text>
          <Text style={styles.prepSub}>
            {cookServings === undefined ? 'Servings unknown' : `${cookServings} ${cookServings === 1 ? 'serving' : 'servings'}`} · {gathered} of{' '}
            {checklist.length} ready
          </Text>

          {timeSummary}
          {spiceLevels.length > 0 && (
            <View style={styles.spiceCard}>
              <View style={styles.spiceHead}>
                <Text style={styles.spiceTitle}>Spice level</Text>
                <Text style={styles.spiceValue}>{SPICE_PRESENTATION[cookSpiceLevel]?.label}</Text>
              </View>
              <View style={styles.flamePicker}>
                {spiceLevels.map((level) => {
                  const presentation = SPICE_PRESENTATION[level];
                  const active = cookSpiceLevel === level;
                  const lit = presentation.flames > 0
                    && presentation.flames <= SPICE_PRESENTATION[cookSpiceLevel]?.flames;
                  return (
                    <Pressable
                      key={level}
                      style={styles.flameBtn}
                      onPress={() => changeSpiceLevel(level)}
                      accessibilityRole="button"
                      accessibilityLabel={`Spice level ${level.replace('_', ' ')}`}
                      accessibilityState={{ selected: active }}
                    >
                      <Ionicons
                        name={lit ? 'flame' : 'flame-outline'}
                        size={26}
                        color={lit ? colors.favorite : colors.inkSoft}
                        importantForAccessibility="no-hide-descendants"
                        accessibilityElementsHidden
                      />
                      <Text style={[styles.flameLabel, active && styles.flameLabelOn]}>
                        {presentation.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.spiceHint}>{SPICE_PRESENTATION[cookSpiceLevel]?.hint}</Text>
            </View>
          )}
          {steps.length > 0 && (
            <View style={styles.timerModeCard}>
              <View style={styles.timerModeHead}>
                <Text style={styles.spiceTitle}>Step timers</Text>
                <View style={styles.timerModeRow} accessibilityRole="radiogroup">
                  {[['auto', 'Auto'], ['manual', 'Manual']].map(([mode, label]) => (
                    <Pressable
                      key={mode}
                      style={[styles.timerModeBtn, timerMode === mode && styles.timerModeBtnOn]}
                      onPress={() => setTimerMode(mode)}
                      hitSlop={6}
                      accessibilityRole="radio"
                      accessibilityLabel={`${label} timer`}
                      accessibilityState={{ selected: timerMode === mode }}
                    >
                      <Text style={[styles.timerSecondaryText, timerMode === mode && styles.timerModeTextOn]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <Text style={styles.spiceHint}>
                {timerMode === 'auto' ? "Each step's timer starts when you reach it." : 'You start every timer yourself.'}
              </Text>
            </View>
          )}

          <View style={styles.checkList}>
            {checklist.map((ingredient, index) => {
              const isChecked = !!checked[index];
              const replacement = substitutions[ingredient.usageKey];
              const displayName = replacement ? replacement.substitution.substitute.name : ingredient.name;
              const displayQty = replacement
                ? (replacement.quantityConfirmed ? `${replacement.quantity} ${unitLabel(replacement.unit)}` : 'Quantity not confirmed')
                : ingredient.qty;
              return (
                <View key={ingredient.usageKey} style={styles.checkUsage}>
                  <Pressable
                    style={styles.checkRow}
                    onPress={() => updateChecked({ ...gatherRef.current.checked, [index]: !gatherRef.current.checked[index] })}
                    accessibilityRole="checkbox"
                    accessibilityLabel={`${displayName}, ingredient ${index + 1}`}
                    accessibilityState={{ checked: isChecked }}
                  >
                    <View style={[styles.checkbox, isChecked && styles.checkboxOn]}>
                      {isChecked && (
                        <Ionicons name="checkmark" size={13} color={colors.onAccent} />
                      )}
                    </View>
                    <Text style={[styles.checkName, isChecked && styles.checkStruck]}>
                      {displayName}
                    </Text>
                    {!!displayQty && (
                      <Text style={[styles.checkQty, isChecked && styles.checkStruck]}>
                        {displayQty}
                      </Text>
                    )}
                  </Pressable>
                  {replacement && (
                    <View style={styles.substitutionDetails}>
                      <Text style={styles.substitutedLabel}>Substituted · {replacement.quantityConfirmed ? 'User-confirmed amount (unverified)' : 'Guidance only; quantity unconfirmed'}</Text>
                      <Text style={styles.originalUsage}>Original: {ingredient.name}{ingredient.qty ? ` · ${ingredient.qty}` : ''}</Text>
                      <Pressable style={styles.substitutionAction} onPress={() => revertSubstitution(ingredient.usageKey, replacement)} accessibilityRole="button" accessibilityLabel={`Revert to original, ingredient ${index + 1}`}>
                        <Text style={styles.substitutionActionText}>Revert to original</Text>
                      </Pressable>
                    </View>
                  )}
                  {!isChecked && canSelectSubstitutes && isCanonicalIngredientId(ingredient.ingredientId) && (
                    <Pressable style={styles.substituteLink} hitSlop={{ top: 6, bottom: 6, right: 12 }} onPress={() => openSubstitutionFinder(ingredient, index)} accessibilityRole="button" accessibilityLabel={`Find substitute for ${ingredient.name}, ingredient ${index + 1}`}>
                      <Ionicons name="swap-horizontal" size={15} color={colors.sageDeep} />
                      <Text style={styles.substituteLinkText}>Substitute</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}

            {checklist.length === 0 && (
              <Text style={styles.emptyText}>No ingredient list is available for this recipe.</Text>
            )}
            {steps.length === 0 && (
              <Text style={styles.emptyText}>No cooking steps are available for this recipe.</Text>
            )}
          </View>
        </ScrollView>

        {swapNotice ? (
          <View style={styles.swapNotice} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <Ionicons name="checkmark-circle" size={16} color={colors.sageDeep} />
            <Text style={styles.swapNoticeText}>{swapNotice}</Text>
          </View>
        ) : null}
        {showGatherNotice ? (
          <View style={styles.gatherNotice} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <Ionicons name="alert-circle" size={18} color={colors.stone} />
            <Text style={styles.gatherNoticeText}>{gatherNoticeText}</Text>
          </View>
        ) : null}

        <View style={[styles.prepFooter, { paddingBottom: insets.bottom + spacing.lg }]}>
          {checklist.length > 0 && (
            <Pressable style={styles.checkAllBtn} onPress={toggleAll}>
              <Ionicons
                name={allChecked ? 'ellipse-outline' : 'checkmark-done'}
                size={15}
                color={colors.ink}
              />
              <Text style={styles.checkAllText}>{allChecked ? 'Uncheck all' : 'Check all'}</Text>
            </Pressable>
          )}
          <Pressable
            style={[styles.startBtn, steps.length === 0 && styles.startBtnDisabled]}
            onPress={startCooking}
            disabled={steps.length === 0}
          >
            <Ionicons name="play" size={15} color={colors.onAccent} />
            <Text style={styles.startText}>{showGatherNotice ? 'Start anyway' : 'Start cooking'}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <CookHeader
        title={title}
        topInset={insets.top}
        colors={colors}
        styles={styles}
        onBack={() => navigation.goBack()}
      />

      <View style={styles.dotsRow}>
        {steps.map((item, index) => (
          <View
            key={item.order}
            style={[
              styles.dot,
              index === safeStepIndex && styles.dotCurrent,
              index < safeStepIndex && styles.dotDone,
            ]}
          >
            <Text
              style={[styles.dotText, index === safeStepIndex && styles.dotTextCurrent]}
            >
              {item.order}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.normal}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={immersive ? styles.immersive : styles.stepScroll}
          showsVerticalScrollIndicator={false}
        >
          {immersive ? (
            timerPanel
          ) : (
            <>
              <Pressable
                onPress={() => setImmersive(true)}
                accessibilityRole="button"
                accessibilityLabel="Open immersive timer"
              >
                <RecipeImage
                  source={recipe.imageUrl ?? recipe.image}
                  style={styles.stepPhoto}
                  resizeMode="cover"
                />
              </Pressable>
              <Text style={styles.stepEyebrow}>Step {step.order}</Text>
              <Text style={styles.instruction}>{step.text}</Text>
              {timerPanel}
            </>
          )}
        </ScrollView>

        <View style={[styles.btnRow, { paddingBottom: insets.bottom + spacing.lg }]}>
          <Pressable style={styles.secondaryBtn} onPress={goPrevious}>
            <Text style={styles.secondaryText}>Back</Text>
          </Pressable>
          <Pressable
            style={[styles.primaryBtn, styles.nextBtn, isLast && isFinishing && styles.nextBtnDisabled]}
            onPress={goNext}
            disabled={isLast && isFinishing}
          >
            <Text style={styles.primaryText}>{isLast ? 'Finish Cooking' : 'Next Step'}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function CookTimerPanel({
  colors,
  styles,
  timer,
  otherTimers = [],
  onFocusTimer,
  step,
  immersive,
  onOpenImmersive,
  onCloseImmersive,
  input,
  error,
  onChangeInput,
  onStart,
  preset,
  autoPreset,
  timerMode,
  onStartPreset,
  onPause,
  onResume,
  onReset,
}) {
  const display = formatCookTimer(timer.remainingMs);
  const stateLabel = timer.status === COOK_TIMER_STATES.COMPLETED
    ? 'Timer complete'
    : `Timer ${timer.status.toLowerCase()}, ${display} remaining`;
  // Where this step's duration comes from, so the timer is never a mystery.
  const sourceLabel = preset ? 'Set by recipe'
    : autoPreset && timerMode === 'auto' ? (autoPreset.source === 'step_text' ? 'From the step' : 'Estimated')
      : 'Manual';
  const fraction = timer.durationMs > 0
    ? Math.min(1, Math.max(0, timer.remainingMs / timer.durationMs)) : 0;

  return (
    <View style={[styles.timerPanel, immersive && styles.timerPanelImmersive]} accessibilityLabel="Cook timer">
      {immersive ? (
        <>
          <Pressable
            style={styles.ringWrap}
            onPress={onCloseImmersive}
            accessibilityRole="button"
            accessibilityLabel="Back to cooking step"
            accessibilityHint={stateLabel}
          >
            <Svg width={220} height={220} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Circle cx={110} cy={110} r={100} stroke={colors.sagePale} strokeWidth={10} fill="none" />
              <Circle
                testID="cook-timer-progress"
                cx={110} cy={110} r={100}
                stroke={colors.sageDeep} strokeWidth={10} fill="none"
                strokeLinecap="round"
                strokeDasharray={`${fraction * 2 * Math.PI * 100} ${2 * Math.PI * 100}`}
                transform="rotate(-90 110 110)"
              />
            </Svg>
            <View style={styles.ringCenter}>
              <Text style={styles.ringTime} accessibilityLabel={stateLabel}>{display}</Text>
              <Text style={[styles.ringCaption, timer.status === COOK_TIMER_STATES.COMPLETED && styles.timerDone]}>
                {timer.status === COOK_TIMER_STATES.COMPLETED ? 'DONE' : timer.status === COOK_TIMER_STATES.IDLE ? 'READY' : timer.status}
              </Text>
            </View>
          </Pressable>
          <View style={styles.immersiveText}>
            <Text style={styles.stepTitleSm}>Step {step.order}</Text>
            <Text style={styles.instructionSm}>{step.text}</Text>
          </View>
        </>
      ) : (
        <View style={styles.timerHeadingRow}>
          <Ionicons
            name="time-outline"
            size={18}
            color={colors.stone}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          />
          <Text style={styles.timerHeading}>Cook timer</Text>
          <Text style={styles.timerSourceTag}>{sourceLabel}</Text>
        </View>
      )}

      {!immersive && otherTimers.length > 0 && (
        <View style={styles.timerChips} accessibilityLabel="Other step timers">
          {otherTimers.map((item) => {
            const done = item.status === COOK_TIMER_STATES.COMPLETED;
            const name = item.key === 0 ? 'Prep' : `Step ${item.key}`;
            const reading = done ? 'Done' : formatCookTimer(item.remainingMs);
            return (
              <Pressable
                key={item.key}
                style={[styles.timerChip, done && styles.timerChipDone]}
                onPress={() => onFocusTimer(item.key)}
                accessibilityRole="button"
                accessibilityLabel={`${name} timer, ${done ? 'complete' : `${item.status.toLowerCase()}, ${reading} remaining`}. Go to ${name.toLowerCase()}`}
              >
                <Ionicons name={done ? 'checkmark-circle' : 'time-outline'} size={14} color={done ? colors.success : colors.stone} />
                <Text style={[styles.timerChipText, done && styles.timerDone]}>{name} · {reading}</Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {timer.status === COOK_TIMER_STATES.IDLE ? (
        <>
          {preset && (
            <Pressable
              style={styles.timerPrimaryButton}
              onPress={onStartPreset}
              accessibilityRole="button"
              accessibilityLabel={`Start step timer for ${formatCookTimer(preset.durationSeconds * 1000)}`}
            >
              <Text style={styles.timerPrimaryText}>
                Start step timer · {formatCookTimer(preset.durationSeconds * 1000)}
              </Text>
            </Pressable>
          )}
          {!preset && autoPreset && timerMode === 'auto' ? (
            <>
              <Text style={styles.timerAutoNote} accessibilityLiveRegion="polite">
                {autoPreset.source === 'step_text'
                  ? 'Duration taken from this step'
                  : `Estimated ${autoPreset.kind === 'prep' ? 'prep' : 'cooking'} time from the recipe. Choose Manual on the ingredients screen to set your own.`}
              </Text>
              {!!error && (
                <Text style={styles.timerError} accessibilityRole="alert">
                  {error}
                </Text>
              )}
              <Pressable
                style={styles.timerPrimaryButton}
                onPress={onStartPreset}
                accessibilityRole="button"
                accessibilityLabel={`Start auto timer for ${formatCookTimer(autoPreset.durationSeconds * 1000)}`}
              >
                <Text style={styles.timerPrimaryText}>
                  Start auto timer · {formatCookTimer(autoPreset.durationSeconds * 1000)}
                </Text>
              </Pressable>
            </>
          ) : (
          <>
          <View style={styles.timerInputs}>
            {[
              ['hours', 'Hours', 1],
              ['minutes', 'Minutes', 2],
              ['seconds', 'Seconds', 2],
            ].map(([field, label, maxLength], index) => (
              <React.Fragment key={field}>
                {index > 0 && <Text style={styles.timerColon}>:</Text>}
                <View style={styles.timerInputGroup}>
                  <Text style={styles.timerInputLabel}>{label}</Text>
                  <TextInput
                    style={styles.timerInput}
                    value={input[field]}
                    onChangeText={(value) => onChangeInput(field, value)}
                    maxLength={maxLength}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    placeholder={field === 'hours' ? '0' : '00'}
                    placeholderTextColor={colors.inkFaint}
                    accessibilityLabel={label}
                    accessibilityHint={`Enter ${label.toLowerCase()} for the cook timer`}
                  />
                </View>
              </React.Fragment>
            ))}
          </View>
          {!!error && (
            <Text style={styles.timerError} accessibilityRole="alert">
              {error}
            </Text>
          )}
          <Pressable
            style={styles.timerPrimaryButton}
            onPress={onStart}
            accessibilityRole="button"
            accessibilityLabel="Start timer"
          >
            <Text style={styles.timerPrimaryText}>Start timer</Text>
          </Pressable>
          </>
          )}
        </>
      ) : (
        <>
          {!immersive && (
            <Pressable
              style={styles.timerReadoutButton}
              onPress={onOpenImmersive}
              accessible={!!onOpenImmersive}
              accessibilityRole={onOpenImmersive ? 'button' : undefined}
              accessibilityLabel={onOpenImmersive ? 'Expand cook timer' : undefined}
              accessibilityHint={stateLabel}
            >
              <Ionicons name={timer.status === COOK_TIMER_STATES.COMPLETED ? 'checkmark-circle' : 'time-outline'} size={16} color={colors.stone} />
              <Text style={[styles.timerReadout, timer.status === COOK_TIMER_STATES.COMPLETED && styles.timerDone]} accessibilityLabel={stateLabel}>
                {timer.status === COOK_TIMER_STATES.COMPLETED ? 'Timer complete' : display}
              </Text>
            </Pressable>
          )}
          {!immersive && (
            <View style={styles.timerBarTrack} accessible={false} importantForAccessibility="no-hide-descendants">
              <View style={[styles.timerBarFill, { width: `${Math.round(fraction * 100)}%` }]} />
            </View>
          )}
          <View style={styles.timerActions}>
            {timer.status === COOK_TIMER_STATES.RUNNING && (
              <Pressable
                style={styles.timerSecondaryButton}
                onPress={onPause}
                accessibilityRole="button"
                accessibilityLabel="Pause timer"
              >
                <Text style={styles.timerSecondaryText}>Pause</Text>
              </Pressable>
            )}
            {timer.status === COOK_TIMER_STATES.PAUSED && (
              <Pressable
                style={styles.timerPrimaryButton}
                onPress={onResume}
                accessibilityRole="button"
                accessibilityLabel="Resume timer"
              >
                <Text style={styles.timerPrimaryText}>Resume</Text>
              </Pressable>
            )}
            <Pressable
              style={styles.timerSecondaryButton}
              onPress={onReset}
              accessibilityRole="button"
              accessibilityLabel="Reset timer"
            >
              <Text style={styles.timerSecondaryText}>Reset</Text>
            </Pressable>
          </View>
        </>
      )}
      {immersive && (
        <Pressable style={styles.timerBackButton} onPress={onCloseImmersive} accessibilityRole="button" accessibilityLabel="Show cooking step">
          <Text style={styles.timerSecondaryText}>Back to step</Text>
        </Pressable>
      )}
    </View>
  );
}

function CookHeader({ title, topInset, colors, styles, onBack }) {
  return (
    <View style={[styles.header, { paddingTop: topInset + spacing.sm }]}>
      <Pressable
        style={styles.iconBtn}
        hitSlop={8}
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel="Back"
      >
        <Ionicons name="chevron-back" size={16} color={colors.ink} />
      </Pressable>
      <Text style={styles.headerTitle} numberOfLines={1}>
        {title}
      </Text>
    </View>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.cream },
    flex: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: spacing.xl,
      paddingBottom: spacing.sm,
    },
    iconBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: {
      flex: 1,
      fontFamily: typography.display.fontFamily,
      fontSize: 17,
      color: colors.ink,
    },
    prepScroll: {
      paddingHorizontal: spacing.xl,
      paddingTop: spacing.md,
      paddingBottom: spacing.xxxl,
    },
    prepEyebrow: {
      fontFamily: typography.body.bold,
      fontSize: 11.5,
      letterSpacing: 1.1,
      textTransform: 'uppercase',
      color: colors.sageDeep,
    },
    prepTitle: {
      marginTop: 6,
      fontFamily: typography.display.fontFamily,
      fontSize: 24,
      color: colors.ink,
    },
    prepSub: {
      marginTop: 6,
      fontFamily: typography.body.fontFamily,
      fontSize: 12.5,
      color: colors.inkFaint,
    },
    spiceCard: {
      marginTop: spacing.lg,
      padding: spacing.md,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.paper,
    },
    spiceHead: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: spacing.sm,
      marginBottom: spacing.md,
    },
    spiceTitle: { fontFamily: typography.body.bold, fontSize: 13, color: colors.ink },
    spiceValue: { fontFamily: typography.body.semibold, fontSize: 12, color: colors.favorite },
    flamePicker: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.xs },
    flameBtn: { flexGrow: 1, flexBasis: 48, minWidth: 48, minHeight: 48, alignItems: 'center', gap: 4, paddingVertical: 2 },
    flameLabel: { fontFamily: typography.body.medium, fontSize: 9.5, color: colors.inkSoft, textAlign: 'center' },
    flameLabelOn: { fontFamily: typography.body.bold, color: colors.ink },
    spiceHint: {
      fontFamily: typography.body.fontFamily,
      fontSize: 11.5,
      color: colors.inkSoft,
      marginTop: spacing.md,
    },
    checkList: {
      marginTop: spacing.lg,
      borderTopWidth: 1,
      borderTopColor: colors.hairline,
    },
    checkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 13,
    },
    checkUsage: { borderBottomWidth: 1, borderBottomColor: colors.hairline, paddingBottom: 6 },
    substituteLink: { alignSelf: 'flex-start', marginLeft: 34, minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 6 },
    substituteLinkText: { fontFamily: typography.body.medium, fontSize: 12.5, color: colors.sageDeep },
    gatherNotice: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginHorizontal: spacing.xl, marginBottom: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.stoneLight, borderWidth: 1, borderColor: colors.stone },
    gatherNoticeText: { flex: 1, fontFamily: typography.body.medium, fontSize: 12.5, lineHeight: 18, color: colors.ink },
    swapNotice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.xl, marginBottom: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.sagePale },
    swapNoticeText: { flex: 1, fontFamily: typography.body.medium, fontSize: 12.5, color: colors.sageDeep },
    substitutionDetails: { paddingLeft: 34 },
    substitutedLabel: { fontFamily: typography.body.semibold, fontSize: 12, color: colors.inkSoft },
    originalUsage: { fontFamily: typography.body.fontFamily, fontSize: 12, lineHeight: 18, color: colors.inkSoft, marginTop: spacing.xs },
    substitutionAction: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm },
    substitutionActionText: { fontFamily: typography.body.semibold, fontSize: 13, color: colors.inkSoft },
    checkbox: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 1.5,
      borderColor: colors.hairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkboxOn: { backgroundColor: colors.sageDeep, borderColor: colors.sageDeep },
    checkName: {
      flex: 1,
      fontFamily: typography.body.medium,
      fontSize: 14,
      color: colors.ink,
    },
    checkQty: {
      maxWidth: '38%',
      fontFamily: typography.body.fontFamily,
      fontSize: 13,
      color: colors.inkFaint,
      textAlign: 'right',
    },
    checkStruck: { textDecorationLine: 'line-through', color: colors.inkFaint },
    emptyText: {
      paddingVertical: spacing.md,
      fontFamily: typography.body.fontFamily,
      fontSize: 12.5,
      lineHeight: 19,
      color: colors.inkFaint,
    },
    prepFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: spacing.xl,
      paddingTop: spacing.md,
      borderTopWidth: 1,
      borderTopColor: colors.hairline,
      backgroundColor: colors.cream,
    },
    checkAllBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      height: 50,
      paddingHorizontal: 16,
      borderRadius: radius.pill,
      backgroundColor: colors.creamDeep,
    },
    checkAllText: {
      fontFamily: typography.body.semibold,
      fontSize: 13,
      color: colors.ink,
    },
    startBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 52,
      borderRadius: radius.pill,
      backgroundColor: colors.sageDeep,
    },
    startBtnDisabled: { opacity: 0.45 },
    startText: {
      fontFamily: typography.body.semibold,
      fontSize: 14,
      color: colors.onAccent,
    },
    dotsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      paddingHorizontal: spacing.xl,
      paddingVertical: spacing.lg,
    },
    dot: {
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dotCurrent: { backgroundColor: colors.sageDeep },
    dotDone: { backgroundColor: colors.sagePale },
    dotText: {
      fontFamily: typography.body.bold,
      fontSize: 11,
      color: colors.inkFaint,
    },
    dotTextCurrent: { color: colors.onAccent },
    normal: { flex: 1, paddingHorizontal: spacing.xl },
    stepScroll: { paddingBottom: spacing.xl },
    stepPhoto: {
      width: '100%',
      height: 220,
      borderRadius: 20,
      backgroundColor: colors.creamDeep,
    },
    stepEyebrow: {
      marginTop: spacing.xl,
      fontFamily: typography.body.bold,
      fontSize: 11.5,
      letterSpacing: 1.1,
      textTransform: 'uppercase',
      color: colors.sageDeep,
    },
    instruction: {
      marginTop: 10,
      fontFamily: typography.body.fontFamily,
      fontSize: 14,
      lineHeight: 22,
      color: colors.inkSoft,
    },
    timerPanel: {
      marginTop: 18,
      marginBottom: spacing.md,
    },
    timerPanelImmersive: { alignSelf: 'stretch', alignItems: 'center', marginTop: 0, marginBottom: 0 },
    immersive: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xxl, gap: spacing.xxl },
    ringWrap: { width: 220, height: 220, alignItems: 'center', justifyContent: 'center' },
    ringCenter: { position: 'absolute', alignItems: 'center' },
    timeSummary: { marginTop: spacing.xs, marginBottom: spacing.xs },
    timeSummaryRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    timeSummaryValue: { fontFamily: typography.body.semibold || typography.body.regular, fontSize: 15, color: colors.ink },
    timerModeCard: {
      marginTop: spacing.sm,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.paper,
      gap: 2,
    },
    timerModeHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    timeSummaryText: { fontFamily: typography.body.regular, fontSize: 12, lineHeight: 18, color: colors.inkSoft },
    timeRetry: { minWidth: 48, minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
    ringTime: { fontFamily: typography.display.fontFamily, fontSize: 40, fontVariant: ['tabular-nums'], color: colors.ink },
    ringCaption: { fontFamily: typography.body.fontFamily, fontSize: 11, letterSpacing: 1.1, color: colors.inkSoft, marginTop: 4 },
    immersiveText: { alignItems: 'center', maxWidth: 300, marginTop: spacing.xxl },
    stepTitleSm: { fontFamily: typography.display.fontFamily, fontSize: 19, color: colors.ink, textAlign: 'center' },
    instructionSm: { fontFamily: typography.body.fontFamily, fontSize: 13, color: colors.inkSoft, textAlign: 'center', marginTop: 8 },
    timerBackButton: { minHeight: 48, justifyContent: 'center' },
    timerHeadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    timerHeading: {
      fontFamily: typography.body.semibold,
      fontSize: 14,
      color: colors.ink,
    },
    timerInputs: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      justifyContent: 'center',
      gap: 8,
      marginTop: spacing.sm,
    },
    timerInputGroup: { alignItems: 'center', gap: 4 },
    timerInputLabel: {
      fontFamily: typography.body.medium,
      fontSize: 11,
      color: colors.inkFaint,
    },
    timerInput: {
      width: 58,
      height: 44,
      borderWidth: 1,
      borderColor: colors.hairline,
      borderRadius: radius.md,
      backgroundColor: colors.cream,
      fontFamily: typography.body.semibold,
      fontSize: 18,
      color: colors.ink,
      textAlign: 'center',
    },
    timerChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.sm },
    timerChip: {
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 12,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: 'transparent',
      backgroundColor: colors.creamDeep,
    },
    timerChipDone: { borderColor: colors.success },
    timerChipText: { fontFamily: typography.body.semibold, fontSize: 12, fontVariant: ['tabular-nums'], color: colors.inkSoft },
    timerSourceTag: { fontFamily: typography.body.regular, fontSize: 11, color: colors.inkSoft, marginLeft: 'auto' },
    timerBarTrack: { height: 6, borderRadius: 3, backgroundColor: colors.sagePale, overflow: 'hidden', marginTop: spacing.sm },
    timerBarFill: { height: 6, borderRadius: 3, backgroundColor: colors.sageDeep },
    timerModeRow: { flexDirection: 'row', gap: 6 },
    timerModeBtn: {
      minHeight: 34,
      minWidth: 70,
      paddingHorizontal: 12,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: 'transparent',
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    timerModeBtnOn: { backgroundColor: colors.sageDeep, borderColor: colors.sageDeep },
    timerModeTextOn: { color: colors.onAccent },
    timerAutoNote: {
      marginTop: spacing.sm,
      fontFamily: typography.body.regular,
      fontSize: 12,
      lineHeight: 18,
      color: colors.inkSoft,
      textAlign: 'center',
    },
    timerColon: {
      paddingBottom: 10,
      fontFamily: typography.body.bold,
      fontSize: 18,
      color: colors.inkFaint,
    },
    timerError: {
      marginTop: spacing.sm,
      fontFamily: typography.body.medium,
      fontSize: 12,
      color: colors.error || '#9b2c2c',
      textAlign: 'center',
    },
    timerReadoutButton: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, alignSelf: 'flex-start' },
    timerReadout: {
      fontFamily: typography.display.fontFamily,
      fontSize: 22,
      fontVariant: ['tabular-nums'],
      color: colors.inkSoft,
    },
    timerDone: { color: colors.success },
    timerActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 10,
      marginTop: spacing.md,
    },
    timerPrimaryButton: {
      minHeight: 40,
      minWidth: 96,
      paddingHorizontal: 16,
      borderRadius: radius.pill,
      backgroundColor: colors.sageDeep,
      alignItems: 'center',
      justifyContent: 'center',
      alignSelf: 'center',
      marginTop: spacing.sm,
    },
    timerSecondaryButton: {
      minHeight: 40,
      minWidth: 84,
      paddingHorizontal: 16,
      borderRadius: radius.pill,
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    timerPrimaryText: {
      fontFamily: typography.body.semibold,
      fontSize: 13,
      color: colors.onAccent,
    },
    timerSecondaryText: {
      fontFamily: typography.body.semibold,
      fontSize: 13,
      color: colors.ink,
    },
    btnRow: { flexDirection: 'row', gap: 12, width: '100%', maxWidth: 320 },
    secondaryBtn: {
      flex: 1,
      height: 50,
      borderRadius: radius.pill,
      backgroundColor: colors.creamDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryText: {
      fontFamily: typography.body.semibold,
      fontSize: 14,
      color: colors.ink,
    },
    primaryBtn: {
      flex: 1,
      height: 50,
      borderRadius: radius.pill,
      backgroundColor: colors.sageDeep,
      alignItems: 'center',
      justifyContent: 'center',
    },
    nextBtn: { flex: 2 },
    nextBtnDisabled: { opacity: 0.45 },
    primaryText: {
      fontFamily: typography.body.semibold,
      fontSize: 14,
      color: colors.onAccent,
    },
  });
}
