import { api } from './apiClient.js';
import { RECIPE_UNITS } from './recipeOptions.js';

const SPICE_LEVELS = ['none', 'mild', 'medium', 'hot', 'extra_hot'];
const idPattern = /^[a-f\d]{24}$/i;
const digestPattern = /^[a-f\d]{64}$/;
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, required, optional = []) => record(value)
  && required.every((key) => Object.hasOwn(value, key))
  && Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
const warningsValid = (value) => Array.isArray(value) && value.every((warning) => typeof warning === 'string');
const quantityValid = (value) => value === null || typeof value === 'number' && Number.isFinite(value) && value > 0;

function invalidSpicePreview() {
  const error = new Error('Spice preview is unavailable. Retry the preview.');
  error.code = 'RECIPE_SPICE_PREVIEW_MALFORMED';
  return error;
}

function validSpiceRequest(recipeId, body) {
  return typeof recipeId === 'string' && idPattern.test(recipeId)
    && exactKeys(body, ['schemaVersion', 'policyVersion', 'expectedUpdatedAt', 'heatUsages', 'targetLevels'], ['baseSpiceLevel'])
    && body.schemaVersion === 1 && body.policyVersion === 'spice-suggestions-v1'
    && typeof body.expectedUpdatedAt === 'string' && Number.isFinite(Date.parse(body.expectedUpdatedAt))
    && (body.baseSpiceLevel === undefined || SPICE_LEVELS.includes(body.baseSpiceLevel))
    && Array.isArray(body.targetLevels) && body.targetLevels.length >= 1 && body.targetLevels.length <= 4
    && body.targetLevels.every((level) => SPICE_LEVELS.includes(level))
    && new Set(body.targetLevels).size === body.targetLevels.length
    && !body.targetLevels.includes(body.baseSpiceLevel)
    && Array.isArray(body.heatUsages) && body.heatUsages.length >= 1 && body.heatUsages.length <= 50
    && body.heatUsages.every((usage) => exactKeys(usage, ['usageIndex', 'ingredientId'])
      && Number.isInteger(usage.usageIndex) && usage.usageIndex >= 0 && usage.usageIndex < 50
      && typeof usage.ingredientId === 'string' && idPattern.test(usage.ingredientId))
    && new Set(body.heatUsages.map((usage) => usage.usageIndex)).size === body.heatUsages.length;
}

export function parseRecipeSpicePreview(value, recipeId, body) {
  const topKeys = ['schemaVersion', 'policyVersion', 'recipeId', 'recipeUpdatedAt', 'baseSpiceLevel', 'baseContextHash',
    'heatUsages', 'candidates', 'caution', 'persistenceAllowed', 'previewDigest'];
  if (!validSpiceRequest(recipeId, body) || !exactKeys(value, topKeys)
    || value.schemaVersion !== 1 || value.policyVersion !== 'spice-suggestions-v1'
    || value.recipeId !== recipeId.toLowerCase() || typeof value.recipeUpdatedAt !== 'string'
    || Date.parse(value.recipeUpdatedAt) !== Date.parse(body.expectedUpdatedAt)
    || !(value.baseSpiceLevel === null || SPICE_LEVELS.includes(value.baseSpiceLevel))
    || body.baseSpiceLevel !== undefined && value.baseSpiceLevel !== body.baseSpiceLevel
    || typeof value.baseContextHash !== 'string' || !digestPattern.test(value.baseContextHash)
    || typeof value.previewDigest !== 'string' || !digestPattern.test(value.previewDigest)
    || value.persistenceAllowed !== false || typeof value.caution !== 'string'
    || !Array.isArray(value.heatUsages) || value.heatUsages.length !== body.heatUsages.length
    || !Array.isArray(value.candidates) || value.candidates.length !== body.targetLevels.length) throw invalidSpicePreview();
  const identities = new Map();
  for (const usage of value.heatUsages) {
    const requested = body.heatUsages.find((entry) => entry.usageIndex === usage?.usageIndex);
    if (!exactKeys(usage, ['usageIndex', 'ingredientId', 'usageKey']) || !requested
      || usage.ingredientId !== requested.ingredientId.toLowerCase() || typeof usage.usageKey !== 'string' || !digestPattern.test(usage.usageKey)
      || identities.has(usage.usageIndex)) throw invalidSpicePreview();
    identities.set(usage.usageIndex, usage);
  }
  if (new Set(value.heatUsages.map((usage) => usage.usageKey)).size !== identities.size) throw invalidSpicePreview();
  const units = new Set(RECIPE_UNITS.map((unit) => unit.value));
  const targets = new Set();
  for (const candidate of value.candidates) {
    if (!exactKeys(candidate, ['spiceLevel', 'status', 'reason', 'ingredients', 'changes', 'warnings'])
      || !body.targetLevels.includes(candidate.spiceLevel) || targets.has(candidate.spiceLevel)
      || !['suggested', 'requires_moderator_review', 'unsupported', 'already_authored'].includes(candidate.status)
      || !warningsValid(candidate.warnings) || !Array.isArray(candidate.changes)
      || !(candidate.reason === null || typeof candidate.reason === 'string')) throw invalidSpicePreview();
    targets.add(candidate.spiceLevel);
    if (candidate.status === 'unsupported') {
      if (candidate.ingredients !== null || !candidate.reason) throw invalidSpicePreview();
    } else {
      if (!Array.isArray(candidate.ingredients) || candidate.ingredients.length < 1 || candidate.ingredients.length > 50) throw invalidSpicePreview();
      for (const usage of candidate.ingredients) {
        if (!exactKeys(usage, ['ingredientId', 'unit'], ['quantity', 'note', 'optional'])
          || !(typeof usage.ingredientId === 'string' && idPattern.test(usage.ingredientId) || candidate.status === 'already_authored' && usage.ingredientId === null)
          || !units.has(usage.unit) || !quantityValid(usage.quantity ?? null)
          || candidate.status !== 'already_authored' && usage.unit !== 'toTaste' && usage.quantity == null
          || usage.unit === 'toTaste' && usage.quantity != null
          || usage.note != null && typeof usage.note !== 'string'
          || usage.optional !== undefined && typeof usage.optional !== 'boolean') throw invalidSpicePreview();
      }
    }
    const changed = new Set();
    for (const change of candidate.changes) {
      const identity = identities.get(change?.usageIndex);
      if (!exactKeys(change, ['usageIndex', 'ingredientId', 'usageKey', 'unit', 'originalQuantity', 'recommendedQuantity',
        'recommendedQuantityText', 'action', 'reason', 'warnings']) || !identity
        || identity.ingredientId !== change.ingredientId || identity.usageKey !== change.usageKey || changed.has(change.usageIndex)
        || !units.has(change.unit) || !quantityValid(change.originalQuantity) || !quantityValid(change.recommendedQuantity)
        || !['quantity', 'remove', 'unsupported'].includes(change.action) || !warningsValid(change.warnings)
        || !(change.reason === null || typeof change.reason === 'string')
        || !(change.recommendedQuantityText === null || typeof change.recommendedQuantityText === 'string'
          && Number(change.recommendedQuantityText) === change.recommendedQuantity)) throw invalidSpicePreview();
      changed.add(change.usageIndex);
      if (change.action === 'quantity' && (change.recommendedQuantity === null || change.recommendedQuantityText === null || change.unit === 'toTaste')
        || change.action === 'remove' && (candidate.spiceLevel !== 'none' || change.recommendedQuantity !== null || change.recommendedQuantityText !== null)
        || change.action === 'unsupported' && candidate.status !== 'unsupported') throw invalidSpicePreview();
    }
    if (candidate.status === 'already_authored' && candidate.changes.length) throw invalidSpicePreview();
    if (['suggested', 'requires_moderator_review'].includes(candidate.status) && changed.size !== identities.size) throw invalidSpicePreview();
  }
  return value;
}

export function previewRecipeSpiceSuggestions(recipeId, body) {
  if (!validSpiceRequest(recipeId, body)) return Promise.reject(invalidSpicePreview());
  return api.post(`/recipes/${encodeURIComponent(recipeId)}/spice-automation/preview`, { body })
    .then((data) => parseRecipeSpicePreview(data?.spiceSuggestions, recipeId, body));
}

function parseRecipeSpiceAutomation(value) {
  if (value == null) return null;
  if (!exactKeys(value, ['schemaVersion', 'heatUsages']) || value.schemaVersion !== 1 || !Array.isArray(value.heatUsages)
    || value.heatUsages.length > 50 || value.heatUsages.some((entry) => !exactKeys(entry, ['usageIndex', 'ingredientId'])
      || !Number.isInteger(entry.usageIndex) || entry.usageIndex < 0 || entry.usageIndex >= 50
      || typeof entry.ingredientId !== 'string' || !idPattern.test(entry.ingredientId))
    || new Set(value.heatUsages.map((entry) => entry.usageIndex)).size !== value.heatUsages.length) {
    const error = new Error('Saved heat-adjustable ingredient settings are unavailable. Reload the recipe.');
    error.code = 'RECIPE_SPICE_AUTOMATION_MALFORMED';
    throw error;
  }
  return value;
}

export function saveRecipeSpiceAutomation(recipeId, body) {
  if (typeof recipeId !== 'string' || !idPattern.test(recipeId)
    || !exactKeys(body, ['schemaVersion', 'expectedUpdatedAt', 'heatUsages']) || body.schemaVersion !== 1
    || typeof body.expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(body.expectedUpdatedAt))
    || !Array.isArray(body.heatUsages) || body.heatUsages.length > 50
    || body.heatUsages.some((entry) => !exactKeys(entry, ['usageIndex', 'ingredientId'])
      || !Number.isInteger(entry.usageIndex) || entry.usageIndex < 0 || entry.usageIndex >= 50
      || typeof entry.ingredientId !== 'string' || !idPattern.test(entry.ingredientId))
    || new Set(body.heatUsages.map((entry) => entry.usageIndex)).size !== body.heatUsages.length) {
    return Promise.reject(new Error('Choose valid saved ingredient usages before saving.'));
  }
  return api.patch(`/recipes/${encodeURIComponent(recipeId)}/spice-automation`, { body }).then((data) => {
    if (!data?.recipe || data.recipe.id !== recipeId || !Number.isFinite(Date.parse(data.recipe.updatedAt))) {
      const error = new Error('Saved heat settings could not be verified. Reload the recipe.');
      error.code = 'RECIPE_SPICE_AUTOMATION_MALFORMED';
      throw error;
    }
    data.recipe.spiceAutomation = parseRecipeSpiceAutomation(data.recipe.spiceAutomation);
    return data.recipe;
  });
}

export function parseRecipeSpiceDraft(value, recipeId, draftId) {
  if (!record(value) || !idPattern.test(value.id || '') || value.recipeId !== recipeId.toLowerCase()
    || (draftId && value.id !== draftId.toLowerCase()) || !Number.isSafeInteger(value.version) || value.version < 0
    || !['needs_review', 'approved', 'published'].includes(value.status) || typeof value.stale !== 'boolean'
    || !digestPattern.test(value.reviewDigest || '') || !Number.isFinite(Date.parse(value.baseRecipeUpdatedAt))
    || !Array.isArray(value.overrides) || !Array.isArray(value.alternatives) || !value.alternatives.length
    || !value.overrides.every((entry) => record(entry) && SPICE_LEVELS.includes(entry.spiceLevel)
      && Number.isInteger(entry.usageIndex) && entry.usageIndex >= 0 && entry.usageIndex < 50
      && typeof entry.quantity === 'number' && Number.isFinite(entry.quantity) && entry.quantity > 0)
    || value.status !== 'needs_review' && value.approval?.reviewDigest !== value.reviewDigest
    || value.status === 'published' && (!record(value.publication) || value.publication.reviewDigest !== value.reviewDigest
      || !Number.isFinite(Date.parse(value.publication.recipeUpdatedAt)))) throw invalidSpicePreview();
  parseRecipeSpicePreview(value.preview, recipeId, value.previewInput);
  if (Date.parse(value.preview.recipeUpdatedAt) !== Date.parse(value.baseRecipeUpdatedAt)
    || value.alternatives.length !== value.preview.candidates.length
    || value.alternatives.some((entry) => !SPICE_LEVELS.includes(entry?.spiceLevel) || !Array.isArray(entry.ingredients) || !entry.ingredients.length)) throw invalidSpicePreview();
  return value;
}
const draftPath = (recipeId, draftId = '') => `/recipes/${encodeURIComponent(recipeId)}/spice-drafts${draftId ? `/${encodeURIComponent(draftId)}` : ''}`;
export function listRecipeSpiceDrafts(recipeId) {
  return api.get(draftPath(recipeId)).then((data) => {
    if (!Array.isArray(data.spiceDrafts)) throw invalidSpicePreview();
    return data.spiceDrafts.map((draft) => parseRecipeSpiceDraft(draft, recipeId));
  });
}
export function getRecipeSpiceDraft(recipeId, draftId) {
  return api.get(draftPath(recipeId, draftId)).then((data) => parseRecipeSpiceDraft(data.spiceDraft, recipeId, draftId));
}
export function saveRecipeSpiceDraft(recipeId, draftId, body) {
  return api[draftId ? 'patch' : 'post'](draftPath(recipeId, draftId), { body })
    .then((data) => parseRecipeSpiceDraft(data.spiceDraft, recipeId, draftId));
}
export function approveRecipeSpiceDraft(recipeId, draftId, body) {
  return api.post(`${draftPath(recipeId, draftId)}/approve`, { body }).then((data) => parseRecipeSpiceDraft(data.spiceDraft, recipeId, draftId));
}
export function publishRecipeSpiceDraft(recipeId, draftId, body) {
  return api.post(`${draftPath(recipeId, draftId)}/publish`, { body }).then((data) => {
    const spiceDraft = parseRecipeSpiceDraft(data.spiceDraft, recipeId, draftId);
    if (spiceDraft.status !== 'published' || data.recipe?.id !== recipeId
      || !Number.isFinite(Date.parse(data.recipe.updatedAt))) throw invalidSpicePreview();
    return { spiceDraft, recipe: data.recipe };
  });
}

export function parseServingTimePreview(value, input) {
  const keys=['schemaVersion','policyVersion','recipeId','recipeUpdatedAt','baseServings','selectedServings','source','isEstimated','reason','prepTimeMinutes','cookTimeMinutes','totalTimeMinutes','capacityCaveat'];
  const sources=['authored_baseline','heuristic_v1','reviewed_batch_v1','unavailable'];
  const valid = value && typeof value==='object' && !Array.isArray(value)
    && Object.keys(value).length===keys.length && keys.every((key)=>Object.hasOwn(value,key))
    && value.schemaVersion===1 && value.policyVersion==='serving-time-v1' && value.recipeId===null && value.recipeUpdatedAt===null
    && value.baseServings===input.baseServings && value.selectedServings===input.selectedServings && sources.includes(value.source)
    && (value.capacityCaveat===null || typeof value.capacityCaveat==='string');
  const unavailable=value?.source==='unavailable';
  if (!valid || (unavailable
    ? value.isEstimated!==false || !['unsupported_input','ratio_limit','total_limit','moderator_disabled','invalid_policy'].includes(value.reason)
      || [value.prepTimeMinutes,value.cookTimeMinutes,value.totalTimeMinutes].some((n)=>n!==null)
    : value.reason!==null || value.isEstimated!==(value.source!=='authored_baseline')
      || ![value.prepTimeMinutes,value.cookTimeMinutes,value.totalTimeMinutes].every((n)=>Number.isInteger(n)&&n>=0&&n<=2880)
      || value.prepTimeMinutes+value.cookTimeMinutes!==value.totalTimeMinutes)) throw new Error('Time preview is unavailable. Retry the preview.');
  return value;
}

export function previewRecipeTimeEstimate(input) {
  return api.post('/recipes/time-estimate/preview',{body:input}).then((data)=>parseServingTimePreview(data.timeEstimate,input));
}

export function listRecipes(params = {}) {
  const {
    search, region, category, difficulty, dietaryTag, ingredientId,
    maxPrepTimeMinutes, publicationStatus, status, sort, page, limit,
  } = params;
  return api.get('/recipes', { query: {
    search, region, category, difficulty, dietaryTag, ingredientId,
    maxPrepTimeMinutes, publicationStatus, status, sort, page, limit,
  } }).then((data) => ({ recipes: data.recipes || [], pagination: data.pagination || null }));
}

/** Always use this fresh detail snapshot when entering edit or read-only detail. */
export function getRecipe(id) {
  return api.get(`/recipes/${encodeURIComponent(id)}`).then((data) => ({
    ...data.recipe, spiceAutomation: parseRecipeSpiceAutomation(data.recipe.spiceAutomation),
  }));
}

/** Retrieves one inert raw Recipe JSON-LD candidate. It never creates or saves a Recipe. */
export function importRecipeUrl(url) {
  return api.post('/recipes/import-url', { body: { url } });
}

/** The only Staff Portal creation path: create a title-only Draft. */
export function createDraft(body) {
  return api.post('/recipes/drafts', { body }).then((data) => data.recipe);
}

export function checkRecipeDuplicates(recipeId, expectedUpdatedAt) {
  return api.post('/recipes/duplicate-check', { body: { recipeId, expectedUpdatedAt } })
    .then((data) => data.duplicateReview);
}

export function getRecipePublishReadiness(recipeId, expectedUpdatedAt) {
  return api.post(`/recipes/${encodeURIComponent(recipeId)}/publish-readiness`, {
    body: { expectedUpdatedAt },
  }).then((data) => data.publishReadiness);
}

/** Strict partial content update; expectedUpdatedAt belongs in patch. */
export function updateRecipe(id, patch) {
  return api.patch(`/recipes/${encodeURIComponent(id)}`, { body: patch }).then((data) => data.recipe);
}

export function publishRecipe(id, body) {
  return api.post(`/recipes/${encodeURIComponent(id)}/publish`, { body }).then((data) => data.recipe);
}

/** A probation moderator's replacement for publish: the recipe stays a draft awaiting an admin. */
export function submitRecipeForReview(id, body) {
  return api.post(`/recipes/${encodeURIComponent(id)}/submit-review`, { body }).then((data) => data.recipe);
}

/** Admin review queue: pending probation recipes, oldest submission first. */
export function listRecipeReviewQueue({ page = 1, limit = 20 } = {}) {
  return api.get('/recipes/review-queue', { query: { page, limit } })
    .then((data) => ({ recipes: data.recipes || [], pagination: data.pagination || null }));
}

export function approveRecipeReview(id, expectedUpdatedAt) {
  return api.post(`/recipes/review-queue/${encodeURIComponent(id)}/approve`, { body: { expectedUpdatedAt } })
    .then((data) => data.recipe);
}

export function rejectRecipeReview(id, expectedUpdatedAt, reason) {
  return api.post(`/recipes/review-queue/${encodeURIComponent(id)}/reject`, {
    body: { expectedUpdatedAt, reason: reason.trim() },
  }).then((data) => data.recipe);
}

export function archiveRecipe(id, expectedUpdatedAt) {
  const body = expectedUpdatedAt ? { expectedUpdatedAt } : {};
  return api.post(`/recipes/${encodeURIComponent(id)}/archive`, { body }).then((data) => data.recipe);
}

export function restoreRecipe(id, expectedUpdatedAt) {
  const body = expectedUpdatedAt ? { expectedUpdatedAt } : {};
  return api.post(`/recipes/${encodeURIComponent(id)}/restore`, { body }).then((data) => data.recipe);
}

export function uploadRecipeImage(file) {
  const body = new FormData();
  body.append('image', file);
  return api.post('/admin/uploads/recipe-image', { body }).then((data) => data.image);
}
