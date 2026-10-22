import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Flame, ImageOff, Minus, Plus, Trash2, Upload } from 'lucide-react';
import IngredientPicker from '../IngredientPicker.jsx';
import { IngredientModal } from '../IngredientsTab.jsx';
import { createIngredient, resolveIngredients } from '../ingredientApi.js';
import {
  MAX_DESCRIPTION_LENGTH, MAX_INGREDIENTS, MAX_INSTRUCTION_LENGTH,
  MAX_INSTRUCTIONS, MAX_PREP_TIME_MINUTES, MAX_SERVINGS,
  RECIPE_CATEGORIES, RECIPE_DIETARY_TAGS, RECIPE_DIFFICULTIES, RECIPE_REGIONS,
  RECIPE_UNITS, TO_TASTE_UNIT,
} from '../recipeOptions.js';
import {
  blankIngredient, blankNutrition, blankSpiceAlternative, blankStepTimer,
  cookingForMode, cookingMode, NUTRIENT_FIELDS, SPICE_LEVELS, servingTimePreviewInput,
  spicePreviewSnapshot, spicePreviewBlockReason, spicePreviewDisplayRows,
  parseIngredientQuantity, spiceDraftPayload, combineDuration, splitDuration,
} from './recipeAuthoringModel.js';
import {
  previewRecipeTimeEstimate, previewRecipeSpiceSuggestions, listRecipeSpiceDrafts,
  getRecipeSpiceDraft, saveRecipeSpiceDraft, approveRecipeSpiceDraft,
  publishRecipeSpiceDraft, saveRecipeSpiceAutomation, getRecipe,
} from '../recipeApi.js';
import { hasUnsavedChanges } from './recipeAuthoringState.js';
import { ingredientCreationPrefill, prepareIngredientResolutionRequest } from './recipeIngredientResolution.js';
import { createRecipeIntakeHandlers, metadataSuggestionState } from './recipeIntake.js';
import { createRecipeUrlImportHandlers, RecipeUrlImportControls } from './recipeUrlImport.js';
import RecipeReview from './RecipeReview.jsx';
function fieldErrorId(field) {
  return `recipe-field-error-${String(field).replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}

const FLAME_LEVELS = ['mild', 'medium', 'hot', 'extra_hot'];
// Name hints only: a guide for new moderators, never a rule. The server does not validate heat.
const HEAT_NAME = /chil(?:i|li|e)|siling|cayenne|jalape|habanero|serrano|sriracha|hot sauce|pepper flake|red pepper|gochujang|sambal|tabasco|harissa/i;
const looksSpicy = (ingredient) => HEAT_NAME.test(ingredient?.name || '');
// Why a level can't be built, in words a moderator can act on. Item reasons follow an ingredient name.
const ITEM_REASON = {
  to_taste_not_quantified: 'is “to taste”, so there is no amount to scale. Untick it.',
  unsupported_quantity: 'has no usable amount. Give it an amount, save, then generate again.',
  quantity_below_precision: 'has an amount too small to scale.',
  quantity_overflow: 'has an amount too large to scale.',
};
const LEVEL_REASON = {
  unsupported_baseline: 'The saved ingredients can’t be used for suggestions.',
  unsupported_base_servings: 'Servings must be a whole number from 1 to 100.',
  unsupported_cooking_profile: 'The saved cooking profile can’t be used for suggestions.',
  timer_only_profile: 'This recipe has step timers but no spice level.',
  unprofiled_anchor_required: 'Choose and save the recipe’s baseline spice level first.',
  default_none: 'The baseline is “None”. Choose a real level.',
  ingredient_unavailable: 'An ingredient is archived or missing. Replace it in the ingredient list and save.',
  invalid_complete_list: 'The resulting ingredient list is not valid.',
};
const spiceLabel = (level) => !level ? 'Not set' : level === 'extra_hot' ? 'Extreme' : `${level[0].toUpperCase()}${level.slice(1)}`;

function previewAmount(row) {
  if (!row) return 'Unavailable';
  if (row.unit === 'toTaste') return 'to taste';
  return row.quantity == null || row.quantity === '' ? 'Unavailable' : `${row.quantity} ${row.unit}`;
}

export function SpicePreview({
  state, view = 'ingredients', busy = false, expectedRecipeId = state.recipeId,
  onAuthorityLost, runOperation = (work) => work(), afterPublication,
  onHeatUsagesSaved, change = () => {}, formDirty = hasUnsavedChanges(state),
  onReviewSuggestions = () => {}, generateRequested = false,
  onGenerationStarted = () => {}, onSaveRecipe = null, children,
}) {
  const blocked = expectedRecipeId !== state.recipeId
    ? 'Wait for the current saved recipe to load.'
    : spicePreviewBlockReason(state, busy);
  const contextKey = JSON.stringify([
    expectedRecipeId, state.recipeId, state.updatedAt,
    spicePreviewSnapshot(state.saved), spicePreviewSnapshot(state.form), blocked,
  ]);
  const context = useRef({ key: contextKey });
  if (context.current.key !== contextKey) context.current = { key: contextKey };
  const contextOwner = context.current;
  const [selection, setSelection] = useState(null);
  const [spiceAnswer, setSpiceAnswer] = useState(null);
  const savedMarks = (state.spiceAutomation?.heatUsages || [])
    .filter((entry) => state.saved?.ingredients?.[entry.usageIndex]?.ingredient?.id?.toLowerCase()
      === entry.ingredientId?.toLowerCase())
    .map((entry) => entry.usageIndex).sort((a, b) => a - b);
  const savedRows = state.saved?.ingredients || [];
  const formRows = state.form?.ingredients || [];
  const heatRowsMatch = savedRows.length === formRows.length && savedRows.every((row, index) =>
    (row.ingredient?.id || null) === (formRows[index]?.ingredient?.id || null)
    && row.quantity === formRows[index]?.quantity && row.unit === formRows[index]?.unit
    && (row.note || '') === (formRows[index]?.note || '')
    && Boolean(row.optional) === Boolean(formRows[index]?.optional));
  const current = selection?.owner === contextOwner ? selection : { marks: savedMarks, anchor: '' };
  const base = state.saved?.cooking?.defaultSpiceLevel ?? current.anchor;
  const authoredLevels = new Set((state.saved?.cooking?.spiceAlternatives || []).map((entry) => entry.spiceLevel));
  const targets = FLAME_LEVELS.filter((level) => level !== base && !authoredLevels.has(level));
  const savedCooking = state.saved?.cooking;
  const hasSavedSpice = Boolean(savedCooking?.spiceAlternatives?.length) || savedMarks.length > 0
    || Boolean(savedCooking?.defaultSpiceLevel && savedCooking.defaultSpiceLevel !== 'none');
  const formBaseline = state.form?.cooking?.defaultSpiceLevel;
  const spiceOn = hasSavedSpice || (spiceAnswer ?? (current.marks.length > 0 || Boolean(formBaseline && formBaseline !== 'none')));
  // The baseline the moderator picked is only a local edit until the recipe is saved. Everything
  // after it (ticking ingredients, generating) works from the SAVED recipe, so say so plainly.
  const savedBaseline = state.saved?.cooking?.defaultSpiceLevel;
  const baselineSaved = FLAME_LEVELS.includes(savedBaseline);
  const unsavedBaseline = FLAME_LEVELS.includes(formBaseline) && formBaseline !== (baselineSaved ? savedBaseline : '');
  const waitingOnSave = Boolean(onSaveRecipe) && formDirty && Boolean(state.recipeId)
    && typeof blocked === 'string' && blocked.startsWith('Save or discard');
  const key = JSON.stringify([contextKey, current.marks, base, targets]);
  const identity = useRef({ key });
  const flight = useRef(null);
  const alive = useRef(true);
  const staleRevision = useRef(null);
  const [preview, setPreview] = useState(null);
  const [privateState, setPrivateState] = useState(null);
  const privateFlight = useRef(null);
  const metadataFlight = useRef(null);
  const [heatSaveError, setHeatSaveError] = useState('');
  // Ticks made while recipe edits are still unsaved. They are kept here and applied once those edits save.
  const [pendingTicks, setPendingTicks] = useState([]);
  const [heatSaving, setHeatSaving] = useState(false);
  const formDirtyRef = useRef(formDirty);
  formDirtyRef.current = formDirty;
  const ui = privateState?.owner === state.recipeId ? privateState : { list: [], phase: 'idle' };
  const privateBusy = ui.phase !== 'idle' || Boolean(privateFlight.current) || Boolean(metadataFlight.current);
  const patchPrivate = (patch) => setPrivateState((previous) => ({
    ...(previous?.owner === state.recipeId ? previous : { list: [] }),
    owner: state.recipeId, phase: 'idle', ...patch,
  }));
  if (identity.current.key !== key) {
    identity.current = { key };
    flight.current = null;
  }
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; flight.current = null; };
  }, []);
  const updateSelection = (update) => {
    if (blocked || privateFlight.current || context.current !== contextOwner) return;
    patchPrivate({ reviewedLevels: {}, confirmPublication: false, confirmRemovals: false, confirmBaseline: false });
    identity.current = { key: null };
    flight.current = null;
    const owner = context.current;
    setSelection((previous) => ({
      owner, ...update(previous?.owner === owner ? previous : { marks: savedMarks, anchor: current.anchor }),
    }));
  };
  const visible = preview?.identity === identity.current ? preview : null;
  const renderIdentity = identity.current;
  const stale = staleRevision.current?.recipeId === state.recipeId
    && staleRevision.current?.revision === state.updatedAt;
  const heatSelectionsChanged = JSON.stringify(current.marks) !== JSON.stringify(savedMarks);
  const canPreview = !blocked && !stale && heatRowsMatch && !heatSelectionsChanged
    && current.marks.length > 0 && targets.length > 0 && FLAME_LEVELS.includes(base);
  const request = async () => {
    if (!canPreview || identity.current !== renderIdentity || flight.current || privateFlight.current) return;
    const owner = renderIdentity;
    const token = {};
    flight.current = token;
    const body = {
      schemaVersion: 1, policyVersion: 'spice-suggestions-v1',
      expectedUpdatedAt: state.updatedAt, baseSpiceLevel: base,
      heatUsages: current.marks.map((usageIndex) => ({
        usageIndex, ingredientId: state.saved.ingredients[usageIndex].ingredient.id,
      })),
      targetLevels: targets,
    };
    setPreview({ identity: owner, phase: 'loading', adjustments: {} });
    try {
      const result = await runOperation(() => previewRecipeSpiceSuggestions(state.recipeId, body));
      if (alive.current && identity.current === owner && flight.current === token) {
        setPreview({ identity: owner, phase: 'ready', input: body, result, adjustments: {} });
      }
    } catch (error) {
      if (alive.current && identity.current === owner && flight.current === token) {
        if (error?.code === 'RECIPE_STALE') staleRevision.current = { recipeId: state.recipeId, revision: state.updatedAt };
        setPreview({ identity: owner, phase: 'error', error, adjustments: {} });
        if (error?.isUnauthorized || error?.isForbidden) onAuthorityLost?.();
      }
    } finally {
      if (flight.current === token) flight.current = null;
    }
  };
  useEffect(() => {
    if (!generateRequested) return;
    onGenerationStarted();
    if (canPreview) void request();
  }, [generateRequested]);
  // Once the edits are saved the rows match again, so the ticks made earlier become real selections.
  useEffect(() => {
    if (!pendingTicks.length || blocked || !heatRowsMatch || privateBusy) return;
    const rows = state.saved?.ingredients || [];
    const marks = [...new Set(pendingTicks)].filter((index) => /^[a-f\d]{24}$/i.test(rows[index]?.ingredient?.id || '')
      && rows[index]?.unit !== TO_TASTE_UNIT).sort((a, b) => a - b);
    setPendingTicks([]);
    if (!marks.length) return;
    identity.current = { key: null };
    flight.current = null;
    setSelection({ owner: context.current, marks: [...new Set([...current.marks, ...marks])].sort((a, b) => a - b), anchor: current.anchor });
  }, [pendingTicks, blocked, heatRowsMatch, privateBusy]); // eslint-disable-line react-hooks/exhaustive-deps
  const discard = () => {
    if (privateFlight.current || identity.current !== visible?.identity) return;
    identity.current = { key: null };
    flight.current = null;
    setPreview(null);
  };
  const saveHeatSelections = async () => {
    if (blocked || !heatSelectionsChanged || !state.recipeId
      || metadataFlight.current || flight.current || privateFlight.current) return false;
    const token = {};
    metadataFlight.current = token;
    setHeatSaving(true);
    setHeatSaveError('');
    try {
      const recipe = await runOperation(() => saveRecipeSpiceAutomation(state.recipeId, {
        schemaVersion: 1, expectedUpdatedAt: state.updatedAt,
        heatUsages: current.marks.map((usageIndex) => ({
          usageIndex, ingredientId: state.saved.ingredients[usageIndex].ingredient.id,
        })),
      }));
      if (alive.current && metadataFlight.current === token && context.current === contextOwner) {
        await onHeatUsagesSaved?.(recipe);
        return true;
      }
      return false;
    } catch (error) {
      if (alive.current && metadataFlight.current === token) {
        setHeatSaveError(error?.message || 'Heat selections were not saved. Reload the recipe and try again.');
        if (error?.isUnauthorized || error?.isForbidden) onAuthorityLost?.();
      }
      return false;
    } finally {
      if (metadataFlight.current === token) {
        metadataFlight.current = null;
        if (alive.current) setHeatSaving(false);
      }
    }
  };
  // One button for the whole of step 3: keep the heat choices, then start the preview.
  const canContinue = !blocked && !stale && heatRowsMatch && current.marks.length > 0
    && targets.length > 0 && FLAME_LEVELS.includes(base) && !privateBusy && !heatSaving;
  const continueToPreview = async () => {
    if (!canContinue) return;
    if (heatSelectionsChanged) {
      if (await saveHeatSelections()) onReviewSuggestions();
      return;
    }
    await request();
  };
  const reownPreview = () => {
    const owner = identity.current;
    const next = { key: owner.key };
    identity.current = next;
    setPreview((previous) => previous?.identity === owner ? { ...previous, identity: next } : previous);
    return next;
  };
  const adjust = (spiceLevel, usageIndex, value) => {
    const owner = visible?.identity;
    if (blocked || privateFlight.current || visible?.phase !== 'ready' || identity.current !== owner) return;
    patchPrivate({ reviewedLevels: {}, confirmPublication: false, confirmRemovals: false, confirmBaseline: false });
    const next = { key: owner.key };
    identity.current = next;
    setPreview((previous) => previous?.identity === owner ? {
      ...previous, identity: next,
      adjustments: {
        ...previous.adjustments,
        [spiceLevel]: { ...(previous.adjustments[spiceLevel] || {}), [usageIndex]: value },
      },
    } : previous);
  };
  const payload = spiceDraftPayload(visible?.input, visible?.result, visible?.adjustments);
  const draft = ui.draft;
  const savedPayload = draft
    ? { previewInput: draft.previewInput, previewDigest: draft.preview.previewDigest, overrides: draft.overrides }
    : null;
  const saved = Boolean(payload && draft && JSON.stringify(payload) === JSON.stringify(savedPayload));
  const draftStale = Boolean(draft && draft.status !== 'published'
    && (draft.stale || Date.parse(draft.baseRecipeUpdatedAt) !== Date.parse(state.updatedAt)));
  const operationBlocked = Boolean(blocked || stale || privateBusy || flight.current || visible?.phase === 'loading');
  const allReviewed = Boolean(draft?.alternatives?.length
    && draft.alternatives.every((entry) => ui.reviewedLevels?.[entry.spiceLevel]));
  const canApprove = !operationBlocked && saved && !draftStale && !ui.conflict && !ui.reconcile
    && draft?.status === 'needs_review' && allReviewed
    && (!draft.alternatives.some((entry) => entry.spiceLevel === 'none') || ui.confirmRemovals)
    && (state.saved.cooking?.defaultSpiceLevel != null || ui.confirmBaseline);
  const canPublish = !operationBlocked && saved && !draftStale && !ui.conflict && !formDirty
    && draft?.status === 'approved' && ui.confirmPublication;
  const privateAction = async (phase, work, apply) => {
    if (operationBlocked || privateFlight.current || flight.current
      || context.current !== contextOwner || identity.current !== renderIdentity) return;
    const token = {};
    const owner = identity.current;
    privateFlight.current = token;
    patchPrivate({ phase, operationToken: token, error: '' });
    try {
      await runOperation(async () => {
        const result = await work();
        if (alive.current && context.current === contextOwner
          && identity.current === owner && privateFlight.current === token) await apply(result);
      });
    } catch (error) {
      if (alive.current && context.current === contextOwner && privateFlight.current === token) {
        if (error?.code === 'RECIPE_STALE') staleRevision.current = { recipeId: state.recipeId, revision: state.updatedAt };
        patchPrivate({
          error: error?.message || 'Spice draft request failed. Your work has been retained.',
          conflict: error?.code === 'SPICE_DRAFT_CONFLICT' || ui.conflict,
          reconcile: phase === 'publishing' || ui.reconcile,
        });
        if (error?.isUnauthorized || error?.isForbidden) onAuthorityLost?.();
      }
    } finally {
      if (privateFlight.current === token) {
        privateFlight.current = null;
        if (alive.current) setPrivateState((previous) =>
          previous?.operationToken === token ? { ...previous, phase: 'idle' } : previous);
      }
    }
  };
  const restore = async (value) => {
    identity.current = { key: null };
    setPreview(null);
    patchPrivate({
      draft: value, error: '', conflict: false, reconcile: false, reviewedLevels: {},
      confirmPublication: false, confirmRemovals: false, confirmBaseline: false,
    });
    if (value.status === 'published') {
      if (afterPublication && !formDirtyRef.current) {
        const latest = await getRecipe(state.recipeId);
        if (alive.current && context.current === contextOwner && !formDirtyRef.current) await afterPublication(latest);
      }
      return;
    }
    if (value.stale || Date.parse(value.baseRecipeUpdatedAt) !== Date.parse(state.updatedAt)) return;
    const marks = value.previewInput.heatUsages.map((entry) => entry.usageIndex).sort((a, b) => a - b);
    const anchor = value.previewInput.baseSpiceLevel || value.preview.baseSpiceLevel;
    const nextKey = JSON.stringify([contextKey, marks, state.saved.cooking?.defaultSpiceLevel ?? anchor, targets]);
    const owner = { key: nextKey };
    identity.current = owner;
    setSelection({ owner: contextOwner, marks, anchor });
    const adjustments = value.overrides.reduce((result, entry) => ({
      ...result,
      [entry.spiceLevel]: { ...(result[entry.spiceLevel] || {}), [entry.usageIndex]: String(entry.quantity) },
    }), {});
    setPreview({ identity: owner, phase: 'ready', input: value.previewInput, result: value.preview, adjustments });
  };
  const saveDraft = () => {
    if (!payload || saved || ui.reconcile || draftStale || ui.conflict) return;
    const editing = draft && draft.status !== 'published' ? draft : null;
    return privateAction('saving', () => saveRecipeSpiceDraft(state.recipeId, editing?.id, {
      ...payload, ...(editing ? { expectedVersion: editing.version } : {}),
    }), (value) => {
      patchPrivate({
        draft: value, error: '', conflict: false, reconcile: false,
        reviewedLevels: {}, confirmPublication: false,
      });
      reownPreview();
    });
  };
  const approveDraft = () => {
    if (!canApprove) return;
    return privateAction('approving', () => approveRecipeSpiceDraft(state.recipeId, draft.id, {
      expectedVersion: draft.version, reviewDigest: draft.reviewDigest,
      reviewedLevels: draft.alternatives.map((entry) => entry.spiceLevel), acknowledgeWarnings: true,
      ...(ui.confirmRemovals ? { confirmRemovals: true } : {}),
      ...(ui.confirmBaseline ? { confirmBaseline: true } : {}),
    }), (value) => {
      patchPrivate({ draft: value, confirmPublication: false });
      reownPreview();
    });
  };
  const publishDraft = () => {
    if (!canPublish) return;
    return privateAction('publishing', () => publishRecipeSpiceDraft(state.recipeId, draft.id, {
      expectedVersion: draft.version, reviewDigest: draft.reviewDigest, confirmPublication: true,
    }), async (result) => {
      patchPrivate({ draft: result.spiceDraft, reconcile: false, confirmPublication: false });
      await afterPublication?.(result.recipe);
    });
  };
  // One-click path: save the private draft, approve it and publish it in sequence, keeping the draft
  // after whichever stage fails so the moderator can retry or continue by hand.
  const canPublishAll = !operationBlocked && Boolean(payload) && !draftStale && !ui.conflict
    && !ui.reconcile && !formDirty && draft?.status !== 'published' && visible?.phase !== 'loading'
    && (Boolean(draft) || visible?.phase === 'ready');
  const needsRemovalConfirm = Boolean(draft?.alternatives?.some((entry) => entry.spiceLevel === 'none'));
  const needsBaselineConfirm = state.saved?.cooking?.defaultSpiceLevel == null;
  const canConfirmAll = canPublishAll && Boolean(ui.confirmAllReviewed)
    && (!needsRemovalConfirm || ui.confirmRemovals) && (!needsBaselineConfirm || ui.confirmBaseline);
  const toggleConfirmAll = (open) => {
    if (privateFlight.current || context.current !== contextOwner) return;
    patchPrivate({ confirmAll: open, confirmAllReviewed: false, confirmRemovals: false, confirmBaseline: false });
  };
  const publishAll = () => {
    if (!canConfirmAll) return;
    return privateAction('publishing', async () => {
      const keep = (value) => { if (alive.current) patchPrivate({ draft: value, phase: 'publishing' }); };
      let current_ = draft;
      if (!saved) {
        const editing = draft && draft.status !== 'published' ? draft : null;
        current_ = await saveRecipeSpiceDraft(state.recipeId, editing?.id, {
          ...payload, ...(editing ? { expectedVersion: editing.version } : {}),
        });
        keep(current_);
      }
      if (current_.status === 'needs_review') {
        current_ = await approveRecipeSpiceDraft(state.recipeId, current_.id, {
          expectedVersion: current_.version, reviewDigest: current_.reviewDigest,
          reviewedLevels: current_.alternatives.map((entry) => entry.spiceLevel), acknowledgeWarnings: true,
          ...(ui.confirmRemovals ? { confirmRemovals: true } : {}),
          ...(ui.confirmBaseline ? { confirmBaseline: true } : {}),
        });
        keep(current_);
      }
      return publishRecipeSpiceDraft(state.recipeId, current_.id, {
        expectedVersion: current_.version, reviewDigest: current_.reviewDigest, confirmPublication: true,
      });
    }, async (result) => {
      patchPrivate({
        draft: result.spiceDraft, reconcile: false, confirmPublication: false,
        confirmAll: false, confirmAllReviewed: false,
      });
      await afterPublication?.(result.recipe);
    });
  };
  const reviewChange = (update) => {
    if (operationBlocked || context.current !== contextOwner || identity.current !== renderIdentity) return;
    reownPreview();
    patchPrivate(update);
  };
  const loadDrafts = () => privateAction('loading',
    () => listRecipeSpiceDrafts(state.recipeId), (list) => patchPrivate({ list }));
  const setMark = (index, checked) => updateSelection((previous) => ({
    ...previous,
    marks: checked
      ? [...previous.marks.filter((value) => value !== index), index].sort((a, b) => a - b)
      : previous.marks.filter((value) => value !== index),
  }));
  const renderHeatUsageControl = (row, index) => {
    if (!spiceOn) return null;
    const ingredientId = row.ingredient?.id || '';
    if (!/^[a-f\d]{24}$/i.test(ingredientId)) {
      return row.ingredient?.name && !row.ingredient.unavailable
        ? <p className="wc-heat-usage-hint">Pick this ingredient from the catalog to mark it.</p> : null;
    }
    const checked = heatRowsMatch && current.marks.includes(index);
    const persisted = savedMarks.includes(index) && checked;
    // Always say WHY the box is disabled, never leave it silently greyed out.
    const waiting = !state.recipeId ? 'Save the recipe first'
      : unsavedBaseline ? 'Save the baseline first'
        : !heatRowsMatch ? 'Save your changes first'
          : blocked ? (busy || state.status !== 'idle' ? 'Working…' : 'Save your changes first') : '';
    return <label className="wc-heat-usage-control">
      <input type="checkbox"
        aria-label={'Adjust with Spice Level — ' + (row.ingredient?.name || 'usage ' + (index + 1)) + ', usage ' + (index + 1)}
        disabled={Boolean(blocked || privateBusy || !state.recipeId || !heatRowsMatch)}
        checked={checked}
        onChange={(event) => setMark(index, event.target.checked)} />
      <span><Flame size={13} aria-hidden="true" /> Spicier or milder with this ingredient</span>
      {looksSpicy(row.ingredient) && <small className="wc-heat-tag">Usually adds heat</small>}
      {checked && !persisted && <small>Unsaved</small>}
      {!checked && waiting && <small className="wc-heat-wait">{waiting}</small>}
    </label>;
  };
  const ingredientSlot = typeof children === 'function'
    ? children({
      renderHeatUsageControl, selectedHeatUsageCount: heatRowsMatch ? current.marks.length : 0,
      heatSelectionsChanged, heatRowsMatch,
    }) : children;
  const baseFormValue = state.form?.cooking?.defaultSpiceLevel || '';
  const baselineLocked = Boolean(state.saved?.cooking?.spiceAlternatives?.length
    || state.saved?.cooking?.stepTimers?.length);
  const lockedReason = !baselineLocked ? '' : state.saved?.cooking?.defaultSpiceLevel == null
    ? 'This recipe has step timers without a spice level, so spice versions can\u2019t be added here.'
    : state.saved?.cooking?.spiceAlternatives?.length
      ? 'This recipe already has spice versions, so its baseline is fixed.'
      : 'This recipe already has step timers, so its baseline is fixed.';
  const suggested = (state.form?.ingredients || []).map((row, index) => ({ row, index }))
    .filter(({ row, index }) => /^[a-f\d]{24}$/i.test(row.ingredient?.id || '') && looksSpicy(row.ingredient)
      && heatRowsMatch && !current.marks.includes(index)).map(({ index }) => index);
  const chooseNoSpice = () => {
    setSpiceAnswer('no');
    if (current.marks.length) updateSelection((previous) => ({ ...previous, marks: [], anchor: '' }));
    if (formBaseline && !state.saved?.cooking?.defaultSpiceLevel) change('cooking', state.saved?.cooking ?? null);
  };
  const pickBaseline = (value) => {
    updateSelection((previous) => ({ ...previous, anchor: value }));
    change('cooking', {
      schemaVersion: 1, defaultSpiceLevel: value,
      spiceAlternatives: state.form?.cooking?.spiceAlternatives || [],
      stepTimers: state.form?.cooking?.stepTimers || [],
    });
  };
  const candidateRows = (candidate) => spicePreviewDisplayRows(state.saved, candidate);
  const previewCandidates = visible?.phase === 'ready' ? visible.result.candidates : [];
  const draftHistory = <details className="wc-private-draft-history">
    <summary>Open a saved Spice Draft</summary>
    <button type="button" className="wc-btn-secondary" disabled={operationBlocked}
      onClick={loadDrafts}>Find saved drafts</button>
    {ui.list.map((entry) => <div className="wc-private-draft-history-row" key={entry.id}>
      <span>{entry.preview.candidates.map((candidate) =>
        spiceLabel(candidate.spiceLevel)).join(', ')} — {entry.status.replaceAll('_', ' ')}</span>
      <button type="button" className="wc-btn-secondary" disabled={operationBlocked}
        onClick={() => privateAction('loading',
          () => getRecipeSpiceDraft(state.recipeId, entry.id), restore)}>Open saved draft</button>
    </div>)}
  </details>;
  // The amounts table: one row per ingredient that changes, one column per level.
  const matrixRows = (() => {
    const byUsage = new Map();
    for (const candidate of previewCandidates) {
      if (candidate.status === 'unsupported') continue;
      for (const row of candidateRows(candidate)) {
        if (row.kind !== 'unchanged' && !byUsage.has(row.usageIndex)) {
          byUsage.set(row.usageIndex, { usageIndex: row.usageIndex, name: row.name, original: row.original });
        }
      }
    }
    return [...byUsage.values()].sort((a, b) => a.usageIndex - b.usageIndex);
  })();
  const renderCell = (level, row) => {
    if (level === base) return <span className="wc-spice-cell-base">{row.original ? previewAmount(row.original) : '—'}</span>;
    if (authoredLevels.has(level)) return <span className="wc-spice-cell-note">Set by you</span>;
    const candidate = previewCandidates.find((entry) => entry.spiceLevel === level);
    if (!candidate) return <span className="wc-spice-cell-note">—</span>;
    if (candidate.status === 'unsupported') return <span className="wc-spice-cell-note">Unavailable</span>;
    const cell = candidateRows(candidate).find((entry) => entry.usageIndex === row.usageIndex);
    if (!cell || cell.kind === 'unchanged') return <span>{previewAmount(row.original)}</span>;
    if (cell.kind === 'removed') return <span className="wc-spice-cell-note">Removed</span>;
    if (!cell.adjustable) return <span>{previewAmount(cell.proposed)}</span>;
    const values = visible?.adjustments?.[level] || {};
    const entered = Object.hasOwn(values, cell.usageIndex);
    const value = values[cell.usageIndex];
    const invalid = entered && parseIngredientQuantity(value) === null;
    return <label className={'wc-spice-cell-input' + (entered ? ' is-edited' : '')}>
      <input type="text" inputMode="decimal"
        aria-label={'Temporary ' + spiceLabel(level) + ' quantity for usage ' + (cell.usageIndex + 1)}
        disabled={Boolean(blocked || privateBusy)} aria-invalid={invalid}
        value={entered ? value : String(cell.proposed.quantity)}
        onChange={(event) => adjust(level, cell.usageIndex, event.target.value)} />
      <small>{cell.proposed.unit}</small>
    </label>;
  };
  const notes = previewCandidates.flatMap((candidate) => {
    const label = spiceLabel(candidate.spiceLevel);
    const lines = [];
    if (candidate.status !== 'unsupported' && candidate.reason) lines.push(candidate.reason.replaceAll('_', ' '));
    for (const warning of candidate.warnings || []) lines.push(warning);
    if (candidate.status !== 'unsupported') {
      for (const row of candidateRows(candidate)) {
        for (const warning of row.warnings || []) lines.push(row.name + ': ' + warning);
        if (row.reason) lines.push(row.name + ': ' + row.reason.replaceAll('_', ' '));
      }
    }
    return lines.map((text) => label + ' — ' + text);
  });
  const uniqueProblems = [...new Set(previewCandidates.flatMap((candidate) => {
    if (candidate.status !== 'unsupported') return [];
    const items = (candidate.changes || []).filter((change) => change.action === 'unsupported').map((change) =>
      (state.saved?.ingredients?.[change.usageIndex]?.ingredient?.name || 'An ingredient') + ' '
      + (ITEM_REASON[change.reason] || 'can’t be scaled automatically.'));
    return items.length ? items : [LEVEL_REASON[candidate.reason] || ('Not available: ' + String(candidate.reason || 'unknown').replaceAll('_', ' ') + '.')];
  }))];
  const publishWhy = canPublishAll || (!previewCandidates.length && !draft) ? ''
    : uniqueProblems.length ? 'Fix the problems under “Amounts for each level” first.'
      : !payload ? 'An amount you entered isn’t valid. Fix the highlighted amount.'
        : formDirty ? 'Save or discard Recipe edits before publishing Spice Levels.'
          : (stale || draftStale) ? 'The saved recipe changed. Generate the suggestions again.'
            : ui.conflict ? 'This draft changed elsewhere. Open the saved draft again.'
              : ui.reconcile ? 'Publication needs confirmation from the server. Reopen the draft.'
                : blocked ? blocked : privateBusy ? 'Working… one moment.' : 'Generate the suggestions first.';
  const s1Done = baselineSaved && !unsavedBaseline;
  const s2Done = savedMarks.length > 0 && !heatSelectionsChanged && heatRowsMatch;
  const s3Done = previewCandidates.length > 0 || Boolean(draft);
  const s4Done = draft?.status === 'published';
  const stepNo = !s1Done ? 1 : !s2Done ? 2 : !s3Done ? 3 : !s4Done ? 4 : 5;
  const stepClass = (n) => 'wc-spice-step' + (stepNo === n ? ' is-current' : stepNo < n ? ' is-locked' : ' is-done');
  const badge = (n, done) => <b aria-hidden="true">{done ? '✓' : n}</b>;
  const card = <section id="wc-spice-card" className={'wc-spice-card' + (spiceOn ? '' : ' is-off')} aria-labelledby="wc-spice-setup-title">
    <header className="wc-spice-card-head">
      <div>
        <h3 id="wc-spice-setup-title">Spice levels <span className="wc-spice-opt">Optional</span></h3>
      </div>
      <div className="wc-spice-choice" role="group" aria-label="Does this recipe have different spice levels?">
        <button type="button" className="wc-spice-choice-btn" aria-pressed={!spiceOn}
          disabled={hasSavedSpice || Boolean(busy)} onClick={chooseNoSpice}>No, one heat level</button>
        <button type="button" className="wc-spice-choice-btn" aria-pressed={spiceOn}
          disabled={Boolean(busy)} onClick={() => setSpiceAnswer('yes')}>Yes, mild to extreme</button>
      </div>
    </header>
    <p className="wc-spice-explainer">
      Cooks can choose how spicy the dish is. You tell us which ingredients add heat, we suggest amounts for the other
      levels, and you check them before anything goes live.
      <small> Example: a Medium recipe uses 2 chilies, so Mild might use 1 and Hot might use 4. Only the ingredients you tick change.</small>
    </p>
    {hasSavedSpice && <p className="wc-author-hint">This recipe already has spice versions, so this stays on.</p>}
    {spiceOn && <div className="wc-spice-steps">
      <section className={stepClass(1)} aria-current={stepNo === 1 ? 'step' : undefined}>
        <h4>{badge(1, s1Done)} How spicy is the recipe as written?</h4>
        <div className="wc-spice-baseline" role="group" aria-label="Recipe baseline spice level">
          {FLAME_LEVELS.map((level) => <button key={level} type="button" className="wc-spice-level-btn"
            aria-pressed={baseFormValue === level} disabled={Boolean(busy || baselineLocked)}
            onClick={() => pickBaseline(level)}>{spiceLabel(level)}</button>)}
        </div>
        {state.saved?.cooking?.defaultSpiceLevel === 'none'
          && <p className="wc-author-hint">This recipe is saved with no spice level (legacy). Choose its real level.</p>}
        {lockedReason && <p className="wc-author-hint">{lockedReason}</p>}
        {unsavedBaseline && !lockedReason && <div className="wc-spice-save-baseline" role="status">
          <p>{spiceLabel(formBaseline)} is chosen but not saved yet. Save it to unlock the next steps.</p>
          {onSaveRecipe && <button type="button" className="wc-btn-secondary" disabled={Boolean(busy)}
            onClick={onSaveRecipe}>Save baseline</button>}
        </div>}
        {s1Done && <p className="wc-spice-done">✓ Saved: {spiceLabel(savedBaseline)}</p>}
      </section>
      <section className={stepClass(2)} aria-current={stepNo === 2 ? 'step' : undefined}>
        <h4>{badge(2, s2Done)} Which ingredients add the heat?</h4>
        <p className="wc-spice-intro">Tick chilies, chili flakes, hot sauce and the like. Leave everything else unticked.</p>
        {!state.recipeId && <p className="wc-spice-inline-status">Save the recipe first so each selection belongs to a saved ingredient.</p>}
        {unsavedBaseline && state.recipeId && <p className="wc-spice-inline-status" role="status">
          These tick boxes unlock once the baseline above is saved.
        </p>}
        {blocked && !unsavedBaseline && state.recipeId && <div className="wc-spice-save-baseline" role="status">
          <p>{formDirty && onSaveRecipe ? 'You have edits that aren’t saved yet. Tick the heat ingredients now; your ticks are kept and applied when you save.' : 'Ingredients can’t be ticked yet. ' + blocked}</p>
          {formDirty && onSaveRecipe && <button type="button" className="wc-btn-primary" disabled={Boolean(busy)}
            onClick={onSaveRecipe}>{pendingTicks.length ? 'Save edits and keep my ticks' : 'Save edits and continue'}</button>}
        </div>}
        {!blocked && privateBusy && <p className="wc-spice-inline-status" role="status">Working… ingredients unlock in a moment.</p>}
        <ul className="wc-spice-checklist">{formRows.map((row, index) => {
          const ingredientId = row.ingredient?.id || '';
          if (!/^[a-f\d]{24}$/i.test(ingredientId)) return null;
          const name = row.ingredient?.name || 'Ingredient ' + (index + 1);
          const checked = waitingOnSave ? pendingTicks.includes(index) : heatRowsMatch && current.marks.includes(index);
          const noAmount = row.unit === TO_TASTE_UNIT;
          return <li key={index}><label className={checked ? 'is-checked' : ''}>
            <input type="checkbox" aria-label={'Adjust with Spice Level — ' + name + ', usage ' + (index + 1)}
              disabled={waitingOnSave ? Boolean(privateBusy || busy || noAmount) : Boolean(blocked || privateBusy || !state.recipeId || !heatRowsMatch || (noAmount && !checked))}
              checked={checked}
              onChange={(event) => waitingOnSave
                ? setPendingTicks((previous) => event.target.checked ? [...new Set([...previous, index])] : previous.filter((value) => value !== index))
                : setMark(index, event.target.checked)} />
            <Flame size={13} aria-hidden="true" />
            <span>{name}{noAmount ? <small className="wc-heat-tag">“To taste” has no amount to scale</small>
              : looksSpicy(row.ingredient) && <small className="wc-heat-tag">Usually adds heat</small>}</span>
          </label></li>;
        })}</ul>
        {suggested.length > 0 && !blocked && <button type="button" className="wc-btn-secondary wc-spice-suggest"
          disabled={Boolean(privateBusy)}
          onClick={() => updateSelection((previous) => ({
            ...previous, marks: [...new Set([...previous.marks, ...suggested])].sort((x, y) => x - y),
          }))}>Tick {suggested.length === 1 ? 'the ingredient' : suggested.length + ' ingredients'} that usually add heat</button>}
        {!heatRowsMatch && !blocked && <p className="wc-spice-inline-status is-warning" role="status">
          Ingredient rows changed. Save the recipe, then select the current uses again.
        </p>}
        {heatSaveError && <p role="alert" className="wc-author-field-error">{heatSaveError}</p>}
        {targets.length === 0 && FLAME_LEVELS.includes(base) && <p className="wc-author-hint">
          Every other level is already set by you, so there is nothing to generate. Those levels won’t change.
        </p>}
        <div className="wc-spice-actions">
          <button type="button" className="wc-btn-primary wc-spice-generate" disabled={!canContinue}
            onClick={continueToPreview}>{heatSaving ? 'Saving…' : 'Generate Spice Suggestions'}</button>
          <span className="wc-author-hint">{current.marks.length === 0 && state.recipeId && !unsavedBaseline
            ? 'Tick at least one ingredient.' : 'Your ticks are saved for you.'}</span>
        </div>
      </section>
      <section className={stepClass(3)} aria-current={stepNo === 3 ? 'step' : undefined}>
        <h4>{badge(3, s3Done)} Amounts for each level</h4>
        {blocked && !unsavedBaseline && <p className="wc-spice-inline-status" role="status">{blocked}</p>}
        {stale && <p className="wc-spice-inline-status is-error" role="alert">
          The saved recipe changed. Reload it before generating suggestions.
        </p>}
        {visible?.phase === 'loading' && <p role="status">Generating suggestions for the other Spice Levels…</p>}
        {visible?.phase === 'error' && !stale && <div role="alert">
          <p>{visible.error?.isUnauthorized ? 'Your session expired. Sign in again to preview.'
            : visible.error?.isForbidden ? 'Recipe-authoring access is unavailable.'
              : 'Suggestions are unavailable. Check your connection and retry.'}</p>
          <button type="button" className="wc-btn-secondary" disabled={!canPreview} onClick={request}>Retry suggestions</button>
        </div>}
        {previewCandidates.length === 0 && !visible && <p className="wc-spice-intro">
          After you choose the heat ingredients, the suggested amounts for every level appear here. You can change any amount.
        </p>}
        {previewCandidates.length > 0 && <>
          {uniqueProblems.length > 0 && <div className="wc-spice-problem" role="alert">
            <strong>These spice levels can’t be built yet</strong>
            <ul>{uniqueProblems.map((text) => <li key={text}>{text}</li>)}</ul>
            <p>Fix this, then press Generate Spice Suggestions again.</p>
          </div>}
          {matrixRows.length > 0 && <div className="wc-spice-table-wrap" aria-live="polite">
            <table className="wc-spice-table">
              <thead><tr><th scope="col">Ingredient</th>{FLAME_LEVELS.map((level) =>
                <th scope="col" key={level} className={level === base ? 'is-base' : ''}>
                  {spiceLabel(level)}{level === base && <small>as written</small>}
                </th>)}</tr></thead>
              <tbody>{matrixRows.map((row) => <tr key={row.usageIndex}>
                <th scope="row">{row.name}<small>Use {row.usageIndex + 1}</small></th>
                {FLAME_LEVELS.map((level) => <td key={level} className={level === base ? 'is-base' : ''}>{renderCell(level, row)}</td>)}
              </tr>)}</tbody>
            </table>
          </div>}
          {notes.length > 0 && <ul className="wc-spice-notes" aria-label="Things to check">
            {notes.map((text, index) => <li key={index}>{text}</li>)}
          </ul>}
          {previewCandidates.map((candidate) => Object.entries(visible?.adjustments?.[candidate.spiceLevel] || {})
            .filter(([, value]) => parseIngredientQuantity(value) === null).map(([usage]) =>
              <p role="alert" className="wc-author-field-error" key={candidate.spiceLevel + usage}>
                Enter a quantity greater than zero for {spiceLabel(candidate.spiceLevel)} (use {Number(usage) + 1}) before saving.
              </p>))}
          {!payload && !uniqueProblems.length && <p role="alert">
            One or more levels cannot be saved as a reviewed draft. Read each level's note and resolve it before generating again.
          </p>}
          <button type="button" className="wc-btn-secondary" disabled={privateBusy} onClick={discard}>Discard suggestions</button>
        </>}
      </section>
      <section className={stepClass(4)} aria-current={stepNo === 4 ? 'step' : undefined} aria-label="Private spice review">
        <h4>{badge(4, s4Done)} Publish</h4>
        <p className="wc-spice-intro">{stepNo < 4 && !draft ? 'Available once the amounts are ready. Cooks see nothing until you confirm.' : 'Cooks see nothing until you confirm.'}</p>
        {draft?.status === 'published' && <p role="status">Spice changes published</p>}
        {(stepNo >= 4 || draft) && draft?.status !== 'published' && !ui.confirmAll && <button type="button" className="wc-btn-primary"
          disabled={!canPublishAll} onClick={() => toggleConfirmAll(true)}>Review &amp; publish spice levels</button>}
        {(stepNo >= 4 || draft) && draft?.status !== 'published' && !ui.confirmAll && publishWhy && <p className="wc-spice-inline-status is-warning" role="status">{publishWhy}</p>}
        {ui.confirmAll && draft?.status !== 'published' && <div className="wc-spice-stage" role="group"
          aria-label="Confirm spice level publication">
          <strong>Before cooks can see these levels</strong>
          <ul>{(draft?.alternatives?.map((entry) => entry.spiceLevel)
            ?? previewCandidates.filter((entry) => entry.status !== 'unsupported').map((entry) => entry.spiceLevel))
            .map((level) => <li key={level}>{spiceLabel(level)}</li>)}</ul>
          <label><input type="checkbox" checked={Boolean(ui.confirmAllReviewed)} disabled={operationBlocked}
            onChange={(event) => patchPrivate({ confirmAllReviewed: event.target.checked })} />
            {' '}I checked every level and its warnings, and I want cooks to see them.</label>
          {needsRemovalConfirm && <label><input type="checkbox" checked={Boolean(ui.confirmRemovals)}
            onChange={(event) => patchPrivate({ confirmRemovals: event.target.checked })} />
            {' '}I confirm the impact of removing marked heat ingredients.</label>}
          {needsBaselineConfirm && <label><input type="checkbox" checked={Boolean(ui.confirmBaseline)}
            onChange={(event) => patchPrivate({ confirmBaseline: event.target.checked })} />
            {' '}I confirm this recipe&rsquo;s baseline Spice Level.</label>}
          <div className="wc-spice-actions">
            <button type="button" className="wc-btn-secondary" disabled={privateBusy}
              onClick={() => toggleConfirmAll(false)}>Cancel</button>
            <button type="button" className="wc-btn-primary" disabled={!canConfirmAll}
              onClick={publishAll}>{ui.phase === 'publishing' ? 'Publishing…' : 'Publish spice levels'}</button>
          </div>
        </div>}
      <details className="wc-spice-manual">
      <summary>Step by step instead</summary>
      <p className="wc-spice-explainer"><small>
        Saving keeps your amounts private. Checking confirms you read every level and its warnings. Only Publish makes the levels visible to cooks.
      </small></p>
      {!draft && <div className="wc-spice-stage">
        <strong>1. Save a private draft</strong>
        <p>Save all suggested levels together after checking quantities and warnings.</p>
        <button type="button" className="wc-btn-primary"
          disabled={operationBlocked || !payload || ui.conflict || ui.reconcile}
          onClick={saveDraft}>Save Private Spice Draft</button>
      </div>}
      {draft && <>
        <p role="status">{draftStale || stale ? 'Saved draft is stale — regenerate suggestions'
          : draft.status === 'published' ? 'Spice changes published'
            : !saved && visible?.phase === 'ready'
              ? payload ? 'Private draft has unsaved changes' : 'Correct the reviewed quantities before continuing'
              : draft.status === 'approved' ? 'Approved and private'
                : 'Saved privately — not visible to users'}</p>
        {draft.status !== 'published' && !saved && payload && <button type="button"
          className="wc-btn-secondary" disabled={operationBlocked || draftStale || ui.conflict || ui.reconcile}
          onClick={saveDraft}>Update Private Spice Draft</button>}
        {draft.status === 'needs_review' && <div className="wc-spice-stage">
          <strong>2. Review every saved level</strong>
          {draft.alternatives.map((entry) => {
            const candidate = draft.preview.candidates.find((value) => value.spiceLevel === entry.spiceLevel);
            const warnings = [
              ...(candidate?.warnings || []),
              ...(candidate?.changes?.flatMap((value) => value.warnings || []) || []),
            ];
            return <div className="wc-spice-saved-level" key={entry.spiceLevel}>
              <details><summary>{spiceLabel(entry.spiceLevel)} — saved ingredient list</summary>
                <ul>{entry.ingredients.map((row, index) => {
                  const name = state.saved.ingredients.find((savedRow) =>
                    savedRow.ingredient?.id === row.ingredientId)?.ingredient?.name || 'Ingredient';
                  return <li key={index}>{name}: {previewAmount(row)}
                    {draft.overrides.some((value) => value.spiceLevel === entry.spiceLevel
                      && value.usageIndex === index) ? ' (moderator-entered)' : ''}
                  </li>;
                })}</ul>
                {warnings.map((warning, index) => <p key={index}>{warning}</p>)}
              </details>
              <label><input type="checkbox" checked={Boolean(ui.reviewedLevels?.[entry.spiceLevel])}
                disabled={operationBlocked || !saved || draftStale || ui.conflict || ui.reconcile}
                onChange={(event) => reviewChange({
                  reviewedLevels: { ...(ui.reviewedLevels || {}), [entry.spiceLevel]: event.target.checked },
                })} /> I reviewed {spiceLabel(entry.spiceLevel)} and its warnings.</label>
            </div>;
          })}
          {draft.alternatives.some((entry) => entry.spiceLevel === 'none') && <label>
            <input type="checkbox" checked={Boolean(ui.confirmRemovals)}
              onChange={(event) => reviewChange({ confirmRemovals: event.target.checked })} />
            I confirm the impact of removing marked heat ingredients.</label>}
          {state.saved.cooking?.defaultSpiceLevel == null && <label>
            <input type="checkbox" checked={Boolean(ui.confirmBaseline)}
              onChange={(event) => reviewChange({ confirmBaseline: event.target.checked })} />
            I confirm this recipe's baseline Spice Level.</label>}
          <button type="button" className="wc-btn-secondary" disabled={!canApprove}
            onClick={approveDraft}>Approve Reviewed Changes</button>
        </div>}
        {draft.status === 'approved' && <div className="wc-spice-stage">
          <strong>3. Publish Spice Changes</strong>
          <p>A Published recipe will offer these approved levels after publication. A Draft recipe stays private.</p>
          {formDirty && <p role="status">Save or discard Recipe edits before publishing Spice Levels.</p>}
          <label><input type="checkbox" aria-label="Confirm Publish Spice Changes"
            checked={Boolean(ui.confirmPublication)}
            disabled={operationBlocked || !saved || draftStale || ui.conflict || formDirty}
            onChange={(event) => reviewChange({ confirmPublication: event.target.checked })} />
            I confirm publication of these reviewed Spice Levels.</label>
          <button type="button" className="wc-btn-primary" disabled={!canPublish}
            onClick={publishDraft}>Publish Spice Changes</button>
        </div>}
      </>}
      </details>
      {draft && draftStale && <p role="alert">
        Reload the recipe and generate a new proposal. This saved private draft is unchanged.
      </p>}
      {draft && ui.conflict && <p role="alert">This draft changed elsewhere. Open the saved draft again.</p>}
      {draft && ui.reconcile && <p role="alert">
        Publication needs confirmation from the server. Reopen the draft or retry the same confirmed publication.
      </p>}
      {draftHistory}
      {draft && draft.status !== 'published' && <button type="button" className="wc-btn-secondary"
        disabled={operationBlocked || ui.reconcile} onClick={() => {
          if (context.current !== contextOwner) return;
          reownPreview();
          patchPrivate({ draft: null, error: '', conflict: false, reviewedLevels: {}, confirmPublication: false });
        }}>Start a new proposal</button>}
      {privateBusy && <p role="status">Spice draft operation pending…</p>}
      {ui.error && <p role="alert">{ui.error} Your current suggestions and adjustments are retained.</p>}
      </section>
    </div>}
  </section>;
  const showReview = view === 'review' && (current.marks.length > 0 || Boolean(ui.draft) || Boolean(visible));
  return <div className={'wc-author-spice-layout ' + (view === 'review' ? 'is-review' : 'is-ingredients')
    + (view === 'ingredients' && !spiceOn ? ' is-empty' : '')}>
    {view === 'ingredients' && ingredientSlot}
    {(view === 'ingredients' || showReview) && card}
    {view === 'review' && !showReview && <div className="wc-spice-draft-access">{draftHistory}</div>}
    {view === 'review' && children}
  </div>;
}

export function ServingTimePreview({ form, recipeId, revision, busy, onAuthorityLost }) {  const [selected,setSelected]=useState('');
  const [state,setState]=useState(null);
  const input=servingTimePreviewInput(form,selected);
  const key=JSON.stringify([recipeId,revision,input,form.ingredients,form.instructions]);
  const identityRef=useRef({key});
  const flightRef=useRef(null);
 const alive=useRef(true);
  if(identityRef.current.key!==key){identityRef.current={key};
flightRef.current=null;
}  useEffect(()=>{alive.current=true;
return()=>{alive.current=false;
flightRef.current=null;
};
},[]);
  const preview=async()=>{    if(busy || flightRef.current?.key===key)return;
    const identity=identityRef.current;
    const request={key};
flightRef.current=request;
setState({identity,phase:'loading'});
    try {      const result=await previewRecipeTimeEstimate(input);
      if(alive.current && identityRef.current===identity && flightRef.current===request)setState({identity,phase:'ready',result});
    } catch(error) {      if(alive.current && identityRef.current===identity && flightRef.current===request){        setState({identity,phase:'error'});
 if(error?.isUnauthorized || error?.isForbidden)onAuthorityLost?.();
      }    } finally {if(flightRef.current===request)flightRef.current=null;
}  };
  const current=state?.identity===identityRef.current?state:null;
  return <section className="wc-time-preview" aria-label="Serving time preview">    <h3>Serving time preview</h3>
<p className="wc-author-hint">Preview uses the current form and is unsaved. It does not change authored times or step timers.</p>    <label>Preview servings<input type="number" min="1" max={MAX_SERVINGS} step="1" value={selected} disabled={busy} onChange={(event)=>{flightRef.current=null;
setSelected(event.target.value);
}} />
</label>    <button type="button" className="wc-btn-secondary" disabled={busy||current?.phase==='loading'} onClick={preview}>Preview estimated time</button>    {current?.phase==='loading'&&<p role="status">Loading time preview…</p>}    {current?.phase==='error'&&<p role="alert">Time preview is unavailable. Check the base time and servings, then retry.</p>}    {current?.phase==='ready'&&(current.result.source==='unavailable'      ? <p role="status">Estimate unavailable ({current.result.reason.replaceAll('_',' ')}). Authored times are unchanged.</p>      : <div role="status">
<strong>{current.result.isEstimated?'ESTIMATED':'Authored baseline'}: {current.result.totalTimeMinutes} min</strong>
<p>Prep {current.result.prepTimeMinutes} min · Cook {current.result.cookTimeMinutes} min</p>{current.result.capacityCaveat&&<p>{current.result.capacityCaveat}
</p>}
</div>)}  </section>;
}function ServingTimePolicyEditor({form,change,busy,errors}) {  const policy=form.servingTimePolicy;
  return <fieldset className="wc-time-preview">
<legend>Optional serving-time exception</legend>    <label>Time policy<select value={policy?.mode||'heuristic'} disabled={busy} onChange={(event)=>change('servingTimePolicy',event.target.value==='heuristic'?null:{schemaVersion:1,mode:event.target.value,...(event.target.value==='reviewed_batch'?{servingsPerBatch:'',minutesPerBatch:''}:{})})}>      <option value="heuristic">Automatic prep and cook estimate</option>
<option value="prep_only">Prep scales, cook time stays fixed</option>
<option value="authored_only">Authored baseline only</option>
<option value="reviewed_batch">Reviewed batches</option>    </select>
</label>    {policy?.mode==='reviewed_batch'&&<>
<label>Servings per batch<input type="number" min="1" max="100" value={policy.servingsPerBatch} disabled={busy} onChange={(event)=>change('servingTimePolicy',{...policy,servingsPerBatch:event.target.value})}/>
</label>      <label>Minutes per batch<input type="number" min="1" max="1440" value={policy.minutesPerBatch} disabled={busy} onChange={(event)=>change('servingTimePolicy',{...policy,minutesPerBatch:event.target.value})}/>
</label>      <p className="wc-author-hint">Batch capacity and duration must reproduce the authored base cooking time. Review after changing ingredients, method, base times or servings.</p>      {form.servingTimePolicyNeedsReview&&<label className="wc-author-check">
<input type="checkbox" checked={form.servingTimePolicyReviewed} disabled={busy} onChange={(event)=>change('servingTimePolicyReviewed',event.target.checked)}/> I reviewed this batch rule for the current recipe.</label>}
</>}    <FieldError field="servingTimePolicy" message={errors.servingTimePolicy}/>  </fieldset>;
}function err(errors, field) { return errors[field];
 }function fieldErrorProps(errors, field) {  const invalid = Boolean(errors[field]);
  return { 'aria-invalid': invalid, 'aria-describedby': invalid ? fieldErrorId(field) : undefined };
}function FieldError({ message, field = 'ingredients' }) {  return message ? <div id={fieldErrorId(field)} className="wc-author-field-error" role="alert">{message}
</div> : null;
}function CookingSpiceEditor({ form, change, busy, errors }) {  const cooking = form.cooking;
  const mode = cookingMode(cooking);
  const setCooking = (patch) => change('cooking', { ...cooking, ...patch });
  return <fieldset className="wc-cooking-editor" aria-invalid={Boolean(errors['cooking.spiceAlternatives'])} aria-describedby={errors['cooking.spiceAlternatives'] ? fieldErrorId('cooking.spiceAlternatives') : undefined}>
<legend>Advanced cooking settings</legend>    <label>Spice levels<select value={mode} disabled={busy} onChange={(event) => change('cooking', cookingForMode(cooking, event.target.value))}>      <option value="none">No spice levels or timers</option>
<option value="timers">Step timers only</option>
<option value="spice">Authored spice levels and optional timers</option>    </select>
</label>    {mode === 'spice' && <>      <label>Recipe baseline spice level<select value={cooking.defaultSpiceLevel} disabled={busy} {...fieldErrorProps(errors, 'cooking.defaultSpiceLevel')} onChange={(event) => setCooking({ defaultSpiceLevel: event.target.value })}>        {SPICE_LEVELS.map((level) => <option key={level} value={level}>{level.replace('_', ' ')}
</option>)}      </select>
</label>
<FieldError field="cooking.defaultSpiceLevel" message={errors['cooking.defaultSpiceLevel']} />      <p className="wc-author-hint">This is the same setting as “How spicy is the recipe as written?” in the Spice levels box on the Ingredients step.</p>      <p className="wc-author-hint">Spice levels you already set up are complete ingredient lists and won’t be changed automatically. To add more, use the Spice levels box on the Ingredients step.</p>      {(cooking.spiceAlternatives || []).map((alternative, altIndex) => {        const prefix = `cooking.spiceAlternatives.${altIndex}`;
        const updateAlternative = (patch) => setCooking({ spiceAlternatives: cooking.spiceAlternatives.map((value, index) => index === altIndex ? { ...value, ...patch } : value) });
        const updateRow = (rowIndex, patch) => updateAlternative({ ingredients: alternative.ingredients.map((row, index) => index === rowIndex ? { ...row, ...patch } : row) });
        return <section className="wc-cooking-alternative" key={altIndex} aria-label={`Alternative spice level ${altIndex + 1}`} aria-describedby={errors[`${prefix}.ingredients`] ? fieldErrorId(`${prefix}.ingredients`) : undefined}>          <div className="wc-author-section-intro">
<label>Alternative level<select value={alternative.spiceLevel} disabled={busy} {...fieldErrorProps(errors, `${prefix}.spiceLevel`)} onChange={(event) => updateAlternative({ spiceLevel: event.target.value })}>            <option value="">Choose level</option>{SPICE_LEVELS.map((level) => <option key={level} value={level}>{level.replace('_', ' ')}
</option>)}          </select>
</label>
<button type="button" className="wc-btn-secondary" disabled={busy} onClick={() => setCooking({ spiceAlternatives: cooking.spiceAlternatives.filter((_, index) => index !== altIndex) })}>Remove level</button>
</div>      <FieldError field={`${prefix}.spiceLevel`} message={errors[`${prefix}.spiceLevel`]} />      <FieldError field={`${prefix}.ingredients`} message={errors[`${prefix}.ingredients`]} />          {alternative.ingredients.map((row, rowIndex) => <div className="wc-author-ingredient" key={row.key || rowIndex}>            <span className="wc-author-row-number">{rowIndex + 1}
</span>
<div className="wc-author-picker-field" role="group" aria-label={`${alternative.spiceLevel || 'Alternative'} ingredient ${rowIndex + 1}`} aria-invalid={Boolean(errors[`${prefix}.ingredients.${rowIndex}.ingredientId`])} aria-describedby={errors[`${prefix}.ingredients.${rowIndex}.ingredientId`] ? fieldErrorId(`${prefix}.ingredients.${rowIndex}.ingredientId`) : undefined} tabIndex={errors[`${prefix}.ingredients.${rowIndex}.ingredientId`] ? -1 : undefined}>
<IngredientPicker value={row.ingredient} disabled={busy} ariaLabel={`${alternative.spiceLevel || 'Alternative'} ingredient ${rowIndex + 1}`} onChange={(ingredient) => updateRow(rowIndex, { ingredient })} />
<FieldError field={`${prefix}.ingredients.${rowIndex}.ingredientId`} message={errors[`${prefix}.ingredients.${rowIndex}.ingredientId`]} />
</div>            <label>Quantity<input type="text" inputMode="decimal" value={row.quantity} disabled={busy || row.unit === TO_TASTE_UNIT} {...fieldErrorProps(errors, `${prefix}.ingredients.${rowIndex}.quantity`)} onChange={(event) => updateRow(rowIndex, { quantity: event.target.value })} />
<FieldError field={`${prefix}.ingredients.${rowIndex}.quantity`} message={errors[`${prefix}.ingredients.${rowIndex}.quantity`]} />
</label>            <label>Unit<select value={row.unit} disabled={busy} {...fieldErrorProps(errors, `${prefix}.ingredients.${rowIndex}.unit`)} onChange={(event) => updateRow(rowIndex, { unit: event.target.value, quantity: event.target.value === TO_TASTE_UNIT ? '' : row.quantity })}>{RECIPE_UNITS.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}
</option>)}
</select>
<FieldError field={`${prefix}.ingredients.${rowIndex}.unit`} message={errors[`${prefix}.ingredients.${rowIndex}.unit`]} />
</label>            <label className="wc-author-check">
<input type="checkbox" checked={row.optional} disabled={busy} onChange={(event) => updateRow(rowIndex, { optional: event.target.checked })} /> Optional</label>            <label className="wc-author-note">Note<input value={row.note} disabled={busy} maxLength={200} {...fieldErrorProps(errors, `${prefix}.ingredients.${rowIndex}.note`)} onChange={(event) => updateRow(rowIndex, { note: event.target.value })} />
<FieldError field={`${prefix}.ingredients.${rowIndex}.note`} message={errors[`${prefix}.ingredients.${rowIndex}.note`]} />
</label>            <button type="button" className="wc-icon-btn danger" aria-label={`Remove ${alternative.spiceLevel || 'alternative'} ingredient ${rowIndex + 1}`} disabled={busy} onClick={() => updateAlternative({ ingredients: alternative.ingredients.length === 1 ? [blankIngredient()] : alternative.ingredients.filter((_, index) => index !== rowIndex) })}>
<Trash2 size={15} />
</button>          </div>)}          <button type="button" className="wc-btn-secondary" disabled={busy || alternative.ingredients.length >= MAX_INGREDIENTS} onClick={() => updateAlternative({ ingredients: [...alternative.ingredients, blankIngredient()] })}>Add alternative ingredient</button>        </section>;
      })}      <FieldError field="cooking.spiceAlternatives" message={errors['cooking.spiceAlternatives']} />      <button type="button" className="wc-btn-secondary" disabled={busy || cooking.spiceAlternatives.length >= 4} onClick={() => setCooking({ spiceAlternatives: [...cooking.spiceAlternatives, blankSpiceAlternative()] })}>Add authored full-list alternative</button>    </>}  </fieldset>;
}function CookingTimerEditor({ form, change, busy, errors }) {  const cooking = form.cooking;
  const instructions = (form.instructions || []).map((text) => text.trim()).filter(Boolean);
  if (!cooking) return <section className="wc-cooking-editor">
<h3>Cook Mode step timers</h3>
<p className="wc-author-hint">Timers are optional and use exact authored durations.</p>
<button type="button" className="wc-btn-secondary" disabled={busy} onClick={() => change('cooking', cookingForMode(null, 'timers'))}>Enable step timers</button>
</section>;
  const levels = cooking.defaultSpiceLevel === null ? [null] : [cooking.defaultSpiceLevel, ...cooking.spiceAlternatives.map((alternative) => alternative.spiceLevel)];
  const setTimers = (stepTimers) => change('cooking', { ...cooking, stepTimers });
  return <fieldset className="wc-cooking-editor">
<legend>Cook Mode step timers</legend>
<p className="wc-author-hint">Select a current instruction, exact servings, authored level, and duration in seconds. Missing presets stay manual in Cook Mode.</p>    {cooking.stepTimers.map((timer, index) => {      const prefix = `cooking.stepTimers.${index}`;
      const update = (patch) => setTimers(cooking.stepTimers.map((entry, entryIndex) => entryIndex === index ? { ...entry, ...patch } : entry));
      return <div className="wc-cooking-timer" key={index} role="group" aria-label={`Timer preset ${index + 1}`} aria-describedby={errors[prefix] ? fieldErrorId(prefix) : undefined}>        <label>Instruction<select value={timer.stepOrder} disabled={busy} {...fieldErrorProps(errors, `${prefix}.stepOrder`)} onChange={(event) => update({ stepOrder: event.target.value })}>
<option value="">Choose step</option>{instructions.map((text, stepIndex) => <option key={stepIndex} value={stepIndex + 1}>{stepIndex + 1}. {text.slice(0, 60)}
</option>)}
</select>
<FieldError field={`${prefix}.stepOrder`} message={errors[`${prefix}.stepOrder`]} />
</label>        <label>Servings<input type="number" min="1" max={MAX_SERVINGS} step="1" value={timer.servings} disabled={busy} {...fieldErrorProps(errors, `${prefix}.servings`)} onChange={(event) => update({ servings: event.target.value })} />
<FieldError field={`${prefix}.servings`} message={errors[`${prefix}.servings`]} />
</label>        <label>Spice level<select value={timer.spiceLevel ?? ''} disabled={busy} {...fieldErrorProps(errors, `${prefix}.spiceLevel`)} onChange={(event) => update({ spiceLevel: cooking.defaultSpiceLevel === null ? null : event.target.value })}>{cooking.defaultSpiceLevel === null ? <option value="">No spice selection</option> : <>
<option value="">Choose level</option>{levels.map((level) => <option key={level} value={level}>{level.replace('_', ' ')}
</option>)}
</>}
</select>
<FieldError field={`${prefix}.spiceLevel`} message={errors[`${prefix}.spiceLevel`]} />
</label>        <label>Duration (seconds)<input type="number" min="1" max="10800" step="1" value={timer.durationSeconds} disabled={busy} {...fieldErrorProps(errors, `${prefix}.durationSeconds`)} onChange={(event) => update({ durationSeconds: event.target.value })} />
<FieldError field={`${prefix}.durationSeconds`} message={errors[`${prefix}.durationSeconds`]} />
</label>        <button type="button" className="wc-btn-secondary" disabled={busy} onClick={() => setTimers(cooking.stepTimers.filter((_, entryIndex) => entryIndex !== index))}>Remove timer</button>        <FieldError field={prefix} message={errors[prefix]} />      </div>;
    })}    <button type="button" className="wc-btn-secondary" disabled={busy} onClick={() => setTimers([...cooking.stepTimers, blankStepTimer(cooking.defaultSpiceLevel)])}>Add timer preset</button>  </fieldset>;
}function metadataSuggestionKey(item) {  return `${item.source}:${item.field}:${item.value}`;
}export function MetadataSuggestionRow({ item, form, busy, accepted, onAccept }) {  const state = metadataSuggestionState(form, item, accepted);
  const stateLabel = {    accepted: 'Accepted in current form',    'already-selected': 'Already selected',    'existing-preserved': `Existing ${item.field === 'region' ? 'region' : 'category'} preserved`,  }[state];
  return <li>    <p>
<strong>Source:</strong> {item.source} {item.sourceValue}
</p>    <p>
<strong>Canonical suggestion:</strong> {item.field} → {item.value} ({item.label})</p>    {state === 'eligible'      ? <button type="button" className="wc-btn-secondary" disabled={busy} onClick={() => onAccept(item)}>Accept suggestion: {item.label}
</button>      : <p aria-live="polite">{stateLabel}
</p>}  </li>;
}export function RecipeIntake({ form, change, busy, dispatch }) {  const [input, setInput] = useState('');
  const [preview, setPreview] = useState(null);
  const [application, setApplication] = useState(null);
  const [acceptedMetadata, setAcceptedMetadata] = useState(() => new Set());
  const [acceptedNutrition, setAcceptedNutrition] = useState(false);
  const [url, setUrl] = useState('');
  const [urlImport, setUrlImport] = useState({ status: 'idle', sourceUrl: '', error: '' });
  const { previewInput, applyPreview, acceptSuggestion, acceptNutrition } = createRecipeIntakeHandlers({    input, form, preview, change, setPreview,    setApplication,  });
  const { importFromUrl } = createRecipeUrlImportHandlers({    url, setInput, setPreview, setApplication, setUrlImport,  });
  const setUnresolvedFromPreview = (result) => {    if (!result?.ok) return;
    dispatch({ type: 'SET_UNRESOLVED_INGREDIENTS', lines: result.unresolved.flatMap(({ values }) => values) });
  };
  const handlePreview = () => {    const result = previewInput();
    setAcceptedMetadata(new Set());
    setAcceptedNutrition(false);
    setUnresolvedFromPreview(result);
  };
  const handleUrlImport = async () => {    const result = await importFromUrl();
    if (result.preview) {      setAcceptedMetadata(new Set());
      setAcceptedNutrition(false);
    }    setUnresolvedFromPreview(result.preview);
  };
  const handleMetadataAcceptance = (item) => {    const outcome = acceptSuggestion(item);
    if (outcome.changed) {      setAcceptedMetadata((current) => new Set(current).add(metadataSuggestionKey(item)));
    }  };
  const handleNutritionAcceptance = () => {    const outcome = acceptNutrition();
    if (outcome.changed) setAcceptedNutrition(true);
  };
  const suggestedMetadata = preview?.metadata.filter(({ status }) => status === 'suggested') || [];
  const unsupportedMetadata = preview?.metadata.filter(({ status }) => status !== 'suggested') || [];
  return <details className="wc-intake-fold"><summary>Have a recipe link or JSON-LD? Start from that (optional)</summary><section className="wc-recipe-intake" aria-labelledby="recipe-intake-title">    <h2 id="recipe-intake-title">Prefill from Recipe JSON-LD</h2>    <p>Paste one Recipe object to preview safe fields. Nothing is saved or published automatically.</p>    <RecipeUrlImportControls      url={url}      urlImport={urlImport}      busy={busy}      onUrlChange={(value) => { setUrl(value);
 setUrlImport({ status: 'idle', sourceUrl: '', error: '' });
 }}      onImport={handleUrlImport}    />    <label>Recipe JSON-LD<textarea rows="6" value={input} disabled={busy} onChange={(event) => { setInput(event.target.value);
 setPreview(null);
 setApplication(null);
 setAcceptedMetadata(new Set());
 setAcceptedNutrition(false);
 setUrlImport({ status: 'idle', sourceUrl: '', error: '' });
 }} />
</label>    <div className="wc-recipe-intake-actions">
<button type="button" className="wc-btn-secondary" disabled={busy || !input.trim()} onClick={handlePreview}>Preview</button>{preview?.ok && preview.mapped.length > 0 && <button type="button" className="wc-btn-secondary" disabled={busy} onClick={applyPreview}>Apply blank fields</button>}
</div>    {preview && !preview.ok && <div className="wc-author-field-error" role="alert">{preview.error.message}
</div>}    {preview?.ok && <div className="wc-recipe-intake-preview">      <strong>{preview.mapped.length} mapped</strong>      {preview.mapped.length > 0 && <ul>{preview.mapped.map((item) => <li key={item.field}>{item.source} → {item.field}
</li>)}
</ul>}      {suggestedMetadata.length > 0 && <>
<strong>Metadata suggestions</strong>
<ul>{suggestedMetadata.map((item) => <MetadataSuggestionRow        key={metadataSuggestionKey(item)} item={item} form={form} busy={busy}        accepted={acceptedMetadata.has(metadataSuggestionKey(item))} onAccept={handleMetadataAcceptance}      />)}
</ul>
</>}      {preview.nutritionSuggestion && <section className="wc-nutrition-suggestion" aria-labelledby="nutrition-suggestion-title">        <strong id="nutrition-suggestion-title">Nutrition suggestion</strong>        <p>{preview.nutritionSuggestion.reason}
</p>        <p>
<strong>Source:</strong> {preview.nutritionSuggestion.source.url || preview.nutritionSuggestion.source.label}
</p>        <p>Per serving: {preview.nutritionSuggestion.nutrition.caloriesKcal} kcal;
 {preview.nutritionSuggestion.nutrition.proteinGrams} g protein;
 {preview.nutritionSuggestion.nutrition.carbohydrateGrams} g carbohydrate;
 {preview.nutritionSuggestion.nutrition.fatGrams} g fat;
 {preview.nutritionSuggestion.nutrition.sugarGrams} g sugar;
 {preview.nutritionSuggestion.nutrition.fiberGrams} g fiber.</p>        {acceptedNutrition          ? <p role="status">Accepted in current form. Save the Details step to persist it.</p>          : <button type="button" className="wc-btn-secondary" disabled={busy} onClick={handleNutritionAcceptance}>Accept nutrition suggestion</button>}      </section>}      {preview.substitutionHints?.length > 0 && <>
<strong>Substitution hints (not imported)</strong>
<p>Substitutions are catalog records. Add these in the Substitutions tab once the ingredients exist.</p>
<ul>{preview.substitutionHints.map((hint, index) => <li key={`${index}-${hint}`}>{hint}</li>)}
</ul>
</>}      {unsupportedMetadata.length > 0 && <>
<strong>Unsupported or ambiguous metadata</strong>
<ul>{unsupportedMetadata.map((item, index) => <li key={`${item.source}-${index}`}>        <p>
<strong>Source:</strong> {item.source} {item.sourceValue}
</p>        <p>
<strong>{item.status === 'ambiguous' ? 'Ambiguous' : 'Unsupported'}:</strong> {item.reason}
</p>      </li>)}
</ul>
</>}      {preview.unsupported.length > 0 && <>
<strong>Unsupported</strong>
<ul>{preview.unsupported.map((item, index) => <li key={`${item.location || 'recipe'}-${item.field}-${index}`}>{item.location ? `${item.location} ${item.field}` : item.field}: {item.message}
</li>)}
</ul>
</>}      {preview.invalid.length > 0 && <>
<strong>Invalid</strong>
<ul>{preview.invalid.map((item) => <li key={item.field}>{item.field}: {item.message}
</li>)}
</ul>
</>}      {preview.unresolved.length > 0 && <>
<strong>Unresolved ingredients</strong>
<p>{preview.unresolved[0].message}
</p>
<ol>{preview.unresolved[0].values.map((value, index) => <li key={`${index}-${value}`}>{value}
</li>)}
</ol>
</>}      {application && <p>{application.applied.length} applied;
 {application.skipped.length} existing value{application.skipped.length === 1 ? '' : 's'} preserved.</p>}      {application?.skipped.length > 0 && <ul>{application.skipped.map((item) => <li key={item.field}>{item.field}: {item.reason}
</li>)}
</ul>}    </div>}  </section></details>;
}export async function requestIngredientResolutions({ queue, generation, dispatch, request = resolveIngredients }) {  const prepared = prepareIngredientResolutionRequest(queue);
  dispatch({ type: 'INGREDIENT_RESOLUTION_START', request: prepared, generation });
  try {    const resolutions = prepared.lines.length ? await request(prepared.lines) : [];
    dispatch({ type: 'INGREDIENT_RESOLUTION_SUCCESS', generation, request: prepared, resolutions });
  } catch (error) {    dispatch({ type: 'INGREDIENT_RESOLUTION_FAILURE', generation, message: error?.message || 'Catalog matches could not be loaded. Try again.' });
  }}export function IngredientResolutionPanel({  state, dispatch, busy, onAuthorityLost, creationTarget = null, onOpenCreation = () => {},  onCloseCreation = () => {}, registerCreateButton = () => {},}) {  const queue = state.unresolvedIngredients || [];
  if (!queue.length) return null;
  const loading = state.ingredientResolutionStatus === 'loading';
  const findMatches = () => requestIngredientResolutions({    queue, generation: state.ingredientResolutionGeneration, dispatch,  });
  const update = (index, patch) => dispatch({ type: 'UPDATE_INGREDIENT_RESOLUTION', index, patch });
  return <section className="wc-ingredient-resolution" aria-labelledby="ingredient-resolution-title">    <div className="wc-author-section-intro">      <div>
<h2 id="ingredient-resolution-title">Imported ingredient lines</h2>
<p>Matches are suggestions only. Choose a canonical Ingredient and confirm each row.</p>
</div>      <button type="button" className="wc-btn-secondary" disabled={busy || loading} onClick={findMatches}>{loading ? 'Finding matches…' : state.ingredientResolutionError ? 'Retry catalog matches' : 'Find catalog matches'}
</button>    </div>    {state.ingredientResolutionError && <div className="wc-author-field-error" role="alert">{state.ingredientResolutionError}
</div>}    <ol className="wc-resolution-list">      {queue.map((entry, index) => {        const match = entry.resolution?.match;
        const creationPrefill = ingredientCreationPrefill(entry, state.ingredientResolutionGeneration);
        return <li key={entry.key} className="wc-resolution-card">          <p className="wc-resolution-source">
<strong>Source:</strong> {entry.sourceText}
</p>          {entry.resolutionError && <p className="wc-author-field-error" role="alert">{entry.resolutionError} Use the manual picker below.</p>}          {entry.resolution && <>            <p className="wc-author-muted">Classification: <strong>{match.kind}
</strong>{entry.resolution.parsed.name ? ` · parsed name: ${entry.resolution.parsed.name}` : ''}
</p>            {match.truncated && <p className="wc-author-notice">More matches exist than are shown. Use the manual picker to search the active catalog.</p>}            {match.candidates.length > 0 && <fieldset className="wc-resolution-candidates">
<legend>{match.kind === 'exact' ? 'Exact catalog match' : match.kind === 'ambiguous' ? 'Ambiguous exact matches' : 'Possible catalog matches'}
</legend>              {match.candidates.map((candidate) => <label key={candidate.ingredient.id}>                <input type="radio" name={`resolution-${entry.key}`} checked={entry.selectedIngredient?.id === candidate.ingredient.id} disabled={busy || loading} onChange={() => update(index, { selectedIngredient: candidate.ingredient })} />                <span>
<strong>{candidate.ingredient.name}
</strong> ({candidate.ingredient.category}) · matched {candidate.matchedOn}: {candidate.matchedText}
</span>              </label>)}            </fieldset>}            {(match.kind === 'none' || match.kind === 'unparsed') && <p className="wc-author-muted">No suggested catalog candidate. Choose one manually.</p>}          </>}          {creationPrefill && <button ref={(node) => registerCreateButton(entry.key, node)} type="button" className="wc-btn-secondary wc-resolution-create" disabled={busy || loading || Boolean(creationTarget)} onClick={() => onOpenCreation({ key: entry.key, generation: entry.generation, sourceText: entry.sourceText, initialValues: creationPrefill })}>+ Create Ingredient</button>}          <div className="wc-resolution-confirm">            <IngredientPicker value={entry.selectedIngredient} disabled={busy || loading} ariaLabel={`Manual catalog Ingredient for ${entry.sourceText}`} onChange={(ingredient) => update(index, { selectedIngredient: ingredient })} />            <label>Quantity<input type="text" inputMode="decimal" placeholder="e.g. 1 1/2" disabled={busy || loading || entry.unit === TO_TASTE_UNIT} value={entry.quantity} onChange={(event) => update(index, { quantity: event.target.value })} />
</label>            <label>Unit<select value={entry.unit} disabled={busy || loading} onChange={(event) => update(index, { unit: event.target.value, quantity: event.target.value === TO_TASTE_UNIT ? '' : entry.quantity })}>
<option value="">Choose unit</option>{RECIPE_UNITS.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}
</option>)}
</select>
</label>            <button type="button" className="wc-btn-secondary" disabled={busy || loading} onClick={() => dispatch({ type: 'CONFIRM_INGREDIENT_RESOLUTION', index })}>Confirm ingredient</button>          </div>          {entry.confirmationError && <div className="wc-author-field-error" role="alert">{entry.confirmationError}
</div>}        </li>;
      })}    </ol>    {creationTarget && <IngredientModal      initialValues={creationTarget.initialValues}      sourceContext={creationTarget.sourceText}      onClose={onCloseCreation}      onSubmit={createIngredient}      onAuthorityLost={onAuthorityLost}      onSuccess={(ingredient) => dispatch({        type: 'INGREDIENT_CREATION_SUCCESS',        generation: creationTarget.generation,        key: creationTarget.key,        ingredient,      })}    />}  </section>;
}export function IngredientResolutionPanelWithCreation(props) {  const [creationTarget, setCreationTarget] = useState(null);
  const createButtonsRef = useRef(new Map());
  const closeCreation = () => {    const key = creationTarget?.key;
    setCreationTarget(null);
    if (key && typeof requestAnimationFrame === 'function') {      requestAnimationFrame(() => createButtonsRef.current.get(key)?.focus());
    }  };
  const registerCreateButton = (key, node) => {    if (node) createButtonsRef.current.set(key, node);
    else createButtonsRef.current.delete(key);
  };
  return <IngredientResolutionPanel    {...props}    creationTarget={creationTarget}    onOpenCreation={setCreationTarget}    onCloseCreation={closeCreation}    registerCreateButton={registerCreateButton}  />;
}// One ingredient row's picker, with "add it as a new ingredient" using the standard ingredient form.
function RowIngredientPicker({ row, index, disabled, onPick, onAuthorityLost }) {
  const [creating, setCreating] = useState(null);
  return <>
    <IngredientPicker value={row.ingredient} disabled={disabled} ariaLabel={'Ingredient ' + (index + 1)}
      onChange={onPick} onCreate={(name) => setCreating(name)} />
    {creating !== null && <IngredientModal elevated initialValues={{ name: creating, aliases: [], category: '', allergenTags: [] }}
      onClose={() => setCreating(null)} onSubmit={createIngredient} onAuthorityLost={onAuthorityLost}
      onSuccess={(ingredient) => { onPick({ id: ingredient.id, name: ingredient.name }); setCreating(null); }} />}
  </>;
}

const PREP_PRESETS = [5, 10, 15, 20, 30, 45, 60];
const COOK_PRESETS = [10, 15, 30, 45, 60, 90, 120, 180];
const COMMON_UNITS = ['g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'piece', 'clove', 'pinch', TO_TASTE_UNIT];
const QUANTITY_QUICK = [['¼', '1/4'], ['½', '1/2'], ['¾', '3/4'], ['1', '1'], ['2', '2']];
const presetLabel = (minutes) => (minutes >= 60 ? `${minutes / 60 % 1 ? (minutes / 60).toFixed(1) : minutes / 60} hr` : `${minutes} min`);

// Tap-to-choose group for single-value fields (tap the chosen one again to clear it).
function ChoiceChips({ label, field, options, value, onChange, error, disabled, hint, segmented = false }) {
  return <fieldset className={'wc-choice' + (segmented ? ' wc-choice-seg' : '')} aria-invalid={Boolean(error)} tabIndex={error ? -1 : undefined}
    aria-describedby={error ? fieldErrorId(field) : undefined}>
    <legend>{label}</legend>
    {hint && <p className="wc-author-hint">{hint}</p>}
    <div className="wc-choice-row" role="group" aria-label={label}>
      {options.map((option) => <button key={option.value} type="button" className="wc-chip" disabled={disabled}
        aria-pressed={value === option.value}
        onClick={() => onChange(value === option.value ? '' : option.value)}>{option.label}</button>)}
    </div>
    <FieldError field={field} message={error} />
  </fieldset>;
}

// A long, optional list reads better as one dropdown than as a wall of chips.
function ChoiceSelect({ label, field, options, value, onChange, error, disabled, placeholder }) {
  return <fieldset className="wc-choice wc-choice-select" aria-invalid={Boolean(error)} tabIndex={error ? -1 : undefined}
    aria-describedby={error ? fieldErrorId(field) : undefined}>
    <legend>{label} <span className="wc-optional">(optional)</span></legend>
    <select aria-label={label} value={value || ''} disabled={disabled} aria-invalid={Boolean(error)}
      onChange={(event) => onChange(event.target.value)}>
      <option value="">{placeholder}</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
    <FieldError field={field} message={error} />
  </fieldset>;
}

function AdvancedSection({ title, status, open, children }) {
  return <details className="wc-adv" open={open || undefined}>
    <summary><span>{title}</span><em>{status}</em><ChevronDown size={16} aria-hidden="true" /></summary>
    <div className="wc-adv-body">{children}</div>
  </details>;
}

export default function RecipeAuthoringSteps({ authoring, canUploadRecipeImage, onAuthorityLost }) {  const { state, change, selectedFile, setSelectedFile, previewUrl, readiness, setStep, busy, dispatch } = authoring;
  const { form, currentStep, fieldErrors } = state;
  if (currentStep === 'review') return <SpicePreview
    state={state} view="review" expectedRecipeId={authoring.spicePreviewRecipeId}
    busy={authoring.spicePreviewBusy ?? busy} onAuthorityLost={onAuthorityLost}
    runOperation={authoring.runSpiceOperation}
    afterPublication={authoring.acceptSpicePublication}
    onHeatUsagesSaved={authoring.acceptSpiceAutomation}
    formDirty={authoring.dirty} generateRequested={state.spiceGenerateRequested}
    onGenerationStarted={() => dispatch({ type: 'SPICE_GENERATION_STARTED' })}>
    <RecipeReview
      form={form} readiness={readiness} onNavigate={setStep} recipeMeta={state}
      onManageExistingCooking={() => dispatch({ type: 'OPEN_COOKING_MAINTENANCE' })}
      duplicateReview={state.duplicateReview} duplicateReviewStatus={state.duplicateReviewStatus}
      duplicateReviewError={state.duplicateReviewError}
      duplicateAcknowledgedDigest={state.duplicateAcknowledgedDigest}
      duplicateReviewFocusRequest={state.duplicateReviewFocusRequest}
      duplicateCheckNeedsSave={authoring.duplicateCheckNeedsSave}
      unresolvedIngredientCount={state.unresolvedIngredients?.length || 0} busy={busy}
      onCheckDuplicates={authoring.checkDuplicates}
      onAcknowledgeDuplicateReview={(value) =>
        dispatch({ type: 'ACKNOWLEDGE_DUPLICATE_REVIEW', value })} />
  </SpicePreview>;
if (currentStep === 'basics') return <div className="wc-author-fields">    {!state.recipeId && <RecipeIntake form={form} change={change} busy={busy} dispatch={dispatch} />}    <label><span>Title <span aria-hidden="true">*</span></span>
<input autoFocus value={form.title} {...fieldErrorProps(fieldErrors, 'title')} onChange={(e) => change('title', e.target.value)} />
</label>
<FieldError field="title" message={fieldErrors.title} />    <label>Description<textarea rows="5" value={form.description} maxLength={MAX_DESCRIPTION_LENGTH} {...fieldErrorProps(fieldErrors, 'description')} onChange={(e) => change('description', e.target.value)} />
</label>
<div className="wc-author-hint">{form.description.length}/{MAX_DESCRIPTION_LENGTH}
</div>
<FieldError field="description" message={fieldErrors.description} />    <fieldset className="wc-author-image">
<legend>Photo (required to publish)</legend>      {(selectedFile || form.imageUrl) ? <img src={selectedFile ? previewUrl : form.imageUrl} alt="Recipe preview" /> : <div className="wc-author-image-fallback">
<ImageOff size={25} /> No image selected</div>}      {canUploadRecipeImage && <label className="wc-dropzone"><Upload size={20} aria-hidden="true" /><span><strong>Choose a photo</strong> or drop it here</span><small>JPEG, PNG or WebP, up to 5 MB</small><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} aria-invalid={Boolean(fieldErrors.image)} aria-describedby={fieldErrors.image ? fieldErrorId('image') : undefined} onChange={(e) => {        const file = e.target.files?.[0] || null;
        if (file && (file.size > 5 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) {          dispatch({ type: 'SET_ERRORS', fieldErrors: { image: 'Choose a JPEG, PNG, or WebP image no larger than 5 MiB.' } });
 e.target.value = '';
 return;
        }        setSelectedFile(file);
      }} /></label>}      <FieldError field="image" message={fieldErrors.image} />      {(selectedFile || form.imageUrl) && <button type="button" className="wc-btn-secondary" disabled={busy} onClick={() => { setSelectedFile(null);
 change('imageUrl', null);
 }}>Remove photo</button>}      <div className="wc-author-hint">You can save a draft without a photo, but a recipe can’t be published or sent for review until it has one. The photo is uploaded when you save.</div>    </fieldset>  </div>;
  if (currentStep === 'ingredients') {
    const updateRow = (index, patch) => change('ingredients',
      form.ingredients.map((row, i) => i === index ? { ...row, ...patch } : row));
    return <SpicePreview
      state={state} view="ingredients" expectedRecipeId={authoring.spicePreviewRecipeId}
      busy={authoring.spicePreviewBusy ?? busy} onAuthorityLost={onAuthorityLost}
      runOperation={authoring.runSpiceOperation}
      afterPublication={authoring.acceptSpicePublication}
      onHeatUsagesSaved={authoring.acceptSpiceAutomation}
      change={change} formDirty={authoring.dirty}
      generateRequested={state.spiceGenerateRequested}
      onGenerationStarted={() => dispatch({ type: 'SPICE_GENERATION_STARTED' })}
      onSaveRecipe={() => authoring.saveCurrent()}
      onReviewSuggestions={() => dispatch({ type: 'REQUEST_SPICE_GENERATION' })}>
      {({ renderHeatUsageControl, selectedHeatUsageCount }) => <section
        className="wc-author-ingredient-panel" role="group" aria-label="Recipe ingredients"
        aria-invalid={Boolean(fieldErrors.ingredients)}
        aria-describedby={fieldErrors.ingredients ? fieldErrorId('ingredients') : undefined}>
        <header className="wc-author-ingredient-heading">
          <span className="wc-author-ingredient-count">{form.ingredients.length} {form.ingredients.length === 1 ? 'ingredient' : 'ingredients'}</span>
          <button type="button" className="wc-btn-secondary"
            disabled={form.ingredients.length >= MAX_INGREDIENTS || busy}
            onClick={() => change('ingredients', [...form.ingredients, blankIngredient()])}>
            <Plus size={15} /> Add ingredient
          </button>
        </header>
        {state.unresolvedIngredients?.length > 0 && <details className="wc-import-resolution"
          open={Boolean(state.ingredientResolutionError
            || state.unresolvedIngredients.some((entry) => entry.confirmationError))}>
          <summary>Resolve imported ingredients ({state.unresolvedIngredients.length})</summary>
          <IngredientResolutionPanelWithCreation state={state} dispatch={dispatch}
            busy={busy} onAuthorityLost={onAuthorityLost} />
        </details>}
        <div className="wc-author-ingredient-list">
          <FieldError message={err(fieldErrors, 'ingredients')} />
          {form.ingredients.map((row, index) => <article className="wc-author-ingredient-card"
            key={row.key || index}>
            <span className="wc-author-row-number" aria-label={'Ingredient use ' + (index + 1)}>
              {index + 1}
            </span>
            <div className="wc-author-ingredient-main">
              <div className="wc-author-picker-field" role="group"
                aria-label={'Ingredient ' + (index + 1)}
                aria-invalid={Boolean(fieldErrors['ingredients.' + index + '.ingredient'])}
                aria-describedby={fieldErrors[`ingredients.${index}.ingredient`]
                  ? fieldErrorId(`ingredients.${index}.ingredient`) : undefined}
                tabIndex={fieldErrors['ingredients.' + index + '.ingredient'] ? -1 : undefined}>
                <RowIngredientPicker row={row} index={index} disabled={busy} onAuthorityLost={onAuthorityLost}
                  onPick={(ingredient) => updateRow(index, { ingredient })} />
                <FieldError field={'ingredients.' + index + '.ingredient'}
                  message={fieldErrors['ingredients.' + index + '.ingredient']} />
              </div>
              <div className="wc-qty">
                <label>Quantity
                  <input type="text" inputMode="decimal" placeholder="e.g. 1 1/2"
                    disabled={row.unit === TO_TASTE_UNIT || busy} value={row.quantity}
                    {...fieldErrorProps(fieldErrors, 'ingredients.' + index + '.quantity')}
                    onChange={(event) => updateRow(index, { quantity: event.target.value })} />
                  <FieldError field={'ingredients.' + index + '.quantity'}
                    message={fieldErrors['ingredients.' + index + '.quantity']} />
                </label>
                <div className="wc-qty-quick" role="group" aria-label={'Quick amounts for ingredient ' + (index + 1)}>
                  {QUANTITY_QUICK.map(([shown, value]) => <button key={value} type="button"
                    disabled={row.unit === TO_TASTE_UNIT || busy} aria-label={'Set amount to ' + value}
                    onClick={() => updateRow(index, { quantity: value })}>{shown}</button>)}
                </div>
              </div>
              <label>Unit
                <select value={row.unit} disabled={busy}
                  {...fieldErrorProps(fieldErrors, 'ingredients.' + index + '.unit')}
                  onChange={(event) => updateRow(index, {
                    unit: event.target.value,
                    quantity: event.target.value === TO_TASTE_UNIT ? '' : row.quantity,
                  })}>
                  <optgroup label="Common">{RECIPE_UNITS.filter((unit) => COMMON_UNITS.includes(unit.value)).map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}</optgroup>
                  <optgroup label="Other">{RECIPE_UNITS.filter((unit) => !COMMON_UNITS.includes(unit.value)).map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}</optgroup>
                </select>
                <FieldError field={'ingredients.' + index + '.unit'}
                  message={fieldErrors['ingredients.' + index + '.unit']} />
              </label>
              <button type="button" className="wc-icon-btn danger"
                aria-label={'Remove ingredient ' + (index + 1)} disabled={busy}
                onClick={() => change('ingredients', form.ingredients.length === 1
                  ? [blankIngredient()] : form.ingredients.filter((_, i) => i !== index))}>
                <Trash2 size={15} />
              </button>
            </div>
            <details className="wc-ingredient-extra" open={Boolean(row.note || row.optional)}>
              <summary>{row.optional ? 'Optional ingredient and note' : 'Optional or note'}</summary>
              <div>
                <label><input type="checkbox" checked={row.optional} disabled={busy}
                  onChange={(event) => updateRow(index, { optional: event.target.checked })} /> Optional</label>
                <label>Note
                  <input value={row.note} maxLength={200} disabled={busy}
                    {...fieldErrorProps(fieldErrors, 'ingredients.' + index + '.note')}
                    onChange={(event) => updateRow(index, { note: event.target.value })} />
                  <FieldError field={'ingredients.' + index + '.note'}
                    message={fieldErrors['ingredients.' + index + '.note']} />
                </label>
              </div>
            </details>
          </article>)}
          <button type="button" className="wc-btn-secondary wc-add-row"
            disabled={form.ingredients.length >= MAX_INGREDIENTS || busy}
            onClick={() => change('ingredients', [...form.ingredients, blankIngredient()])}>
            <Plus size={15} /> Add another ingredient
          </button>
        </div>
        {selectedHeatUsageCount > 0 && <p className="wc-author-inline-note">
          {selectedHeatUsageCount} {selectedHeatUsageCount === 1 ? 'ingredient use' : 'ingredient uses'}
          {' '}selected to adjust with Spice Level. Duplicate ingredients remain separate uses.
        </p>}
        {state.manageCooking && <details className="wc-cooking-maintenance" open>
          <summary>Legacy cooking maintenance</summary>
          <p className="wc-author-hint">Use this only to repair existing authored alternatives.
            Changes save through Save Recipe.</p>
          <CookingSpiceEditor form={form} change={change} busy={busy} errors={fieldErrors} />
          <CookingTimerEditor form={form} change={change} busy={busy} errors={fieldErrors} />
        </details>}
      </section>}
    </SpicePreview>;
  }
if (currentStep === 'instructions') {    const move = (from, to) => { const rows = [...form.instructions];
 const [item] = rows.splice(from, 1);
 rows.splice(to, 0, item);
 change('instructions', rows);
 };
    return <div>
<div className="wc-author-section-intro">
<p>Tip: press Ctrl+Enter inside a step to add the next one. Blank steps are ignored and the rest are renumbered for you.</p>
</div>
<FieldError field="instructions" message={fieldErrors.instructions} />      {form.instructions.map((text, index) => <div className="wc-author-instruction" key={index}>
<span>{index + 1}
</span>
<label className="wc-author-instruction-field">
<span className="wc-visually-hidden">Instruction {index + 1}
</span>
<textarea rows={1} ref={(el) => { if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; } }} value={text} maxLength={MAX_INSTRUCTION_LENGTH} disabled={busy} aria-label={`Instruction ${index + 1}`} {...fieldErrorProps(fieldErrors, `instructions.${index}`)} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && form.instructions.length < MAX_INSTRUCTIONS) { e.preventDefault(); change('instructions', [...form.instructions.slice(0, index + 1), '', ...form.instructions.slice(index + 1)]); } }} onChange={(e) => change('instructions', form.instructions.map((value, i) => i === index ? e.target.value : value))} />
<FieldError field={`instructions.${index}`} message={fieldErrors[`instructions.${index}`]} />
{text.length > MAX_INSTRUCTION_LENGTH * 0.8 && <span className="wc-author-hint wc-author-count">{text.length}/{MAX_INSTRUCTION_LENGTH}</span>}
</label>        <div>
<button type="button" aria-label="Move up" disabled={index === 0 || busy} onClick={() => move(index, index - 1)}>
<ArrowUp size={14} />
</button>
<button type="button" aria-label="Move down" disabled={index === form.instructions.length - 1 || busy} onClick={() => move(index, index + 1)}>
<ArrowDown size={14} />
</button>
<button type="button" aria-label="Remove instruction" disabled={busy} onClick={() => change('instructions', form.instructions.length === 1 ? [''] : form.instructions.filter((_, i) => i !== index))}>
<Trash2 size={14} />
</button>
</div>
</div>)}
<button type="button" className="wc-btn-secondary wc-add-row" disabled={form.instructions.length >= MAX_INSTRUCTIONS || busy} onClick={() => change('instructions', [...form.instructions, ''])}><Plus size={15} /> Add another step</button>    </div>;
  }
  const cookTotal = combineDuration(form.cookTimeHours, form.cookTimeMinutePart);
  const setCook = (minutes) => { const parts = splitDuration(minutes); change('cookTimeHours', parts.hours); change('cookTimeMinutePart', parts.minutes); };
  const bumpServings = (delta) => change('servings', String(Math.min(MAX_SERVINGS, Math.max(1, (Number.parseInt(form.servings, 10) || 0) + delta))));
  const advancedHasError = Object.keys(fieldErrors).some((key) => /^(servingTimePolicy|cooking|nutrition)/.test(key));
  return <div className="wc-author-fields wc-author-details wc-details-v2">
    <section className="wc-quick" aria-label="Essentials">
      <h3 className="wc-author-group">The basics</h3>
      <ChoiceChips label="Difficulty" field="difficulty" options={RECIPE_DIFFICULTIES} value={form.difficulty} segmented
        error={fieldErrors.difficulty} disabled={busy} onChange={(value) => change('difficulty', value)} />

      <div className="wc-quick-grid">
        <fieldset className="wc-choice" aria-invalid={Boolean(fieldErrors.prepTimeMinutes)} tabIndex={fieldErrors.prepTimeMinutes ? -1 : undefined}>
          <legend>Prep time</legend>
          <div className="wc-choice-row" role="group" aria-label="Prep time presets">
            {PREP_PRESETS.map((minutes) => <button key={minutes} type="button" className="wc-chip" disabled={busy}
              aria-pressed={Number(form.prepTimeMinutes) === minutes}
              onClick={() => change('prepTimeMinutes', Number(form.prepTimeMinutes) === minutes ? '' : String(minutes))}>{presetLabel(minutes)}</button>)}
          </div>
          <label className="wc-inline-field">Prep time (minutes)<input type="number" inputMode="numeric" min="1" max={MAX_PREP_TIME_MINUTES} step="1" value={form.prepTimeMinutes} {...fieldErrorProps(fieldErrors, 'prepTimeMinutes')} onChange={(e) => change('prepTimeMinutes', e.target.value)} /></label>
          <FieldError field="prepTimeMinutes" message={fieldErrors.prepTimeMinutes} />
        </fieldset>

        <fieldset className="wc-choice wc-author-duration" aria-invalid={Boolean(fieldErrors.cookTimeMinutes)} tabIndex={fieldErrors.cookTimeMinutes ? -1 : undefined} aria-describedby={fieldErrors.cookTimeMinutes ? fieldErrorId('cookTimeMinutes') : undefined}>
          <legend>Cooking time</legend>
          <div className="wc-choice-row" role="group" aria-label="Cooking time presets">
            {COOK_PRESETS.map((minutes) => <button key={minutes} type="button" className="wc-chip" disabled={busy}
              aria-pressed={cookTotal === minutes}
              onClick={() => (cookTotal === minutes ? setCook('') : setCook(minutes))}>{presetLabel(minutes)}</button>)}
          </div>
          <div className="wc-inline-pair">
            <label className="wc-inline-field">Hours<input type="number" inputMode="numeric" min="0" max="24" step="1" value={form.cookTimeHours} {...fieldErrorProps(fieldErrors, 'cookTimeMinutes')} onChange={(e) => change('cookTimeHours', e.target.value)} /></label>
            <label className="wc-inline-field">Minutes<input type="number" inputMode="numeric" min="0" max="59" step="1" value={form.cookTimeMinutePart} {...fieldErrorProps(fieldErrors, 'cookTimeMinutes')} onChange={(e) => change('cookTimeMinutePart', e.target.value)} /></label>
          </div>
          <FieldError field="cookTimeMinutes" message={fieldErrors.cookTimeMinutes} />
        </fieldset>

        <fieldset className="wc-choice" aria-invalid={Boolean(fieldErrors.servings)} tabIndex={fieldErrors.servings ? -1 : undefined}>
          <legend>Servings</legend>
          <div className="wc-servings">
            <div className="wc-stepper-input">
              <button type="button" aria-label="Fewer servings" disabled={busy || (Number.parseInt(form.servings, 10) || 0) <= 1} onClick={() => bumpServings(-1)}><Minus size={16} /></button>
            <label className="wc-servings-field"><span className="wc-visually-hidden">Servings</span><input type="number" inputMode="numeric" min="1" max={MAX_SERVINGS} step="1" value={form.servings} {...fieldErrorProps(fieldErrors, 'servings')} onChange={(e) => change('servings', e.target.value)} /></label>
              <button type="button" aria-label="More servings" disabled={busy || (Number.parseInt(form.servings, 10) || 0) >= MAX_SERVINGS} onClick={() => bumpServings(1)}><Plus size={16} /></button>
              <span className="wc-servings-unit">servings</span>
            </div>
            <div className="wc-choice-row" role="group" aria-label="Servings presets">
              {[2, 4, 6, 8, 12].map((count) => <button key={count} type="button" className="wc-chip" disabled={busy}
                aria-pressed={Number.parseInt(form.servings, 10) === count} onClick={() => change('servings', String(count))}>{count}</button>)}
            </div>
          </div>
          <p className="wc-author-hint">How many people this recipe feeds.</p>
          <FieldError field="servings" message={fieldErrors.servings} />
        </fieldset>
      </div>

      <h3 className="wc-author-group">Where it fits</h3>
      <ChoiceSelect label="Category" field="category" options={RECIPE_CATEGORIES} value={form.category} placeholder="Not specified"
        error={fieldErrors.category} disabled={busy} onChange={(value) => change('category', value)} />
      <ChoiceSelect label="Region" field="region" options={RECIPE_REGIONS} value={form.region} placeholder="Not specified"
        error={fieldErrors.region} disabled={busy} onChange={(value) => change('region', value)} />

      <fieldset className="wc-choice" aria-invalid={Boolean(fieldErrors.dietaryTags)} aria-describedby={fieldErrors.dietaryTags ? fieldErrorId('dietaryTags') : undefined}>
        <legend>Dietary tags <span className="wc-optional">(choose any that apply)</span></legend>
        <div className="wc-choice-row wc-tag-chips">{RECIPE_DIETARY_TAGS.map((tag) => <label className="wc-chip-check" key={tag.value}>
          <input type="checkbox" checked={form.dietaryTags.includes(tag.value)} disabled={busy} onChange={(e) => change('dietaryTags', e.target.checked ? [...form.dietaryTags, tag.value] : form.dietaryTags.filter((value) => value !== tag.value))} /><span>{tag.label}</span>
        </label>)}</div>
        <FieldError field="dietaryTags" message={fieldErrors.dietaryTags} />
      </fieldset>
    </section>

    <section className="wc-advanced" aria-label="Optional advanced settings">
      <h2>Optional extras</h2>
      <AdvancedSection title="Serving time" status={form.servingTimePolicy ? 'Custom batch rule' : 'Automatic estimate'} open={advancedHasError || Boolean(form.servingTimePolicy)}>
        <ServingTimePolicyEditor form={form} change={change} busy={busy} errors={fieldErrors}/>    <ServingTimePreview key={state.recipeId||'unsaved'} form={form} recipeId={state.recipeId} revision={state.updatedAt} busy={busy} onAuthorityLost={onAuthorityLost}/>
      </AdvancedSection>
      <AdvancedSection title="Nutrition per serving" status={form.nutrition ? 'Added' : 'Not added'} open={advancedHasError || form.nutrition !== null}>
        <fieldset className="wc-author-nutrition">
<legend>Authoritative nutrition</legend>      <label className="wc-author-check">
<input type="checkbox" checked={form.nutrition !== null} disabled={busy} onChange={(event) => {        change('nutrition', event.target.checked ? blankNutrition() : null);
        if (event.target.checked) change('nutritionSource', { kind: 'manual', label: '', url: '' });
      }} /> Nutrition is available</label>      <p className="wc-author-hint">Values are fixed per serving and are never estimated or scaled.</p>      {form.nutrition !== null && <>        <div className="wc-nutrition-grid">{NUTRIENT_FIELDS.map(([field, label, unit]) => <label key={field}>{label} ({unit})<input type="number" inputMode="decimal" min="0" step="any" value={form.nutrition[field]} {...fieldErrorProps(fieldErrors, `nutrition.${field}`)} onChange={(event) => change('nutrition', { ...form.nutrition, [field]: event.target.value })} />
<FieldError field={`nutrition.${field}`} message={fieldErrors[`nutrition.${field}`]} />
</label>)}
</div>        <label>Source description<input value={form.nutritionSource.label} maxLength="500" {...fieldErrorProps(fieldErrors, 'nutritionSource.label')} onChange={(event) => change('nutritionSource', { ...form.nutritionSource, label: event.target.value })} />
</label>        <FieldError field="nutritionSource.label" message={fieldErrors['nutritionSource.label']} />        <label>Source URL (optional)<input type="url" value={form.nutritionSource.url} {...fieldErrorProps(fieldErrors, 'nutritionSource.url')} onChange={(event) => change('nutritionSource', { ...form.nutritionSource, url: event.target.value })} />
</label>        <FieldError field="nutritionSource.url" message={fieldErrors['nutritionSource.url']} />      </>}    </fieldset>
      </AdvancedSection>
    </section>
  </div>;
}