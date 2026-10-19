const { createHash } = require('node:crypto');
const recipeRepository = require('./recipe.repository');
const { spicePreviewSchema, ingredientsArraySchema, cookingSchema, cookingContextIssues } = require('./recipe.validation');
const { AppError } = require('../../shared/errors/app-error');

const POLICY_VERSION = 'spice-suggestions-v1';
const WEIGHTS = Object.freeze({ none: 0, mild: 1, medium: 2, hot: 3, extra_hot: 4 });
const DISCRETE_UNITS = new Set(['piece', 'clove', 'slice', 'can', 'pack', 'bunch', 'pinch']);
const CAUTION = 'Preview-only recipe-relative recommendation; heat intensity is not validated. Moderator review is required before any future save.';
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const idOf = (value) => value == null ? null : String(value._id || value).toLowerCase();
const plain = (value) => typeof value?.toObject === 'function' ? value.toObject() : value;

function invalid(message) {
  return new AppError(message, { statusCode: 400, code: 'VALIDATION_ERROR' });
}

// Canonical staff usage projection. Preserve missing/null fields and never
// expose a populated Ingredient's internal fields or change unmarked rows.
function copyUsage(value) {
  const entry = plain(value);
  const result = { ingredientId: idOf(entry?.ingredientId) };
  for (const key of ['quantity', 'unit', 'note', 'optional']) {
    if (Object.hasOwn(entry || {}, key)) result[key] = entry[key];
  }
  return result;
}

// Decimal rational arithmetic avoids binary rounding at a half-up boundary.
// Number#toString may use exponents even for valid legacy quantities.
function recommendedQuantity(quantity, numerator, denominator) {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return { reason: 'unsupported_quantity' };
  const [mantissa, exponentText = '0'] = quantity.toString().toLowerCase().split('e');
  const fractionalDigits = (mantissa.split('.')[1] || '').length;
  const exponent = Number(exponentText) - fractionalDigits;
  let top = BigInt(mantissa.replace('.', '')) * BigInt(numerator);
  let bottom = BigInt(denominator);
  if (exponent >= 0) top *= 10n ** BigInt(exponent);
  else bottom *= 10n ** BigInt(-exponent);
  const isFractional = top % bottom !== 0n;
  const scaled = top * 1000000n;
  const rounded = scaled / bottom + (2n * (scaled % bottom) >= bottom ? 1n : 0n);
  if (rounded === 0n) return { reason: 'quantity_below_precision' };
  const decimal = `${rounded / 1000000n}.${(rounded % 1000000n).toString().padStart(6, '0')}`;
  const value = Number(decimal);
  if (!Number.isFinite(value) || value <= 0) return { reason: 'quantity_overflow' };
  return { value, isFractional, rounded: scaled % bottom !== 0n };
}

function validateInput(recipeId, input) {
  const parsed = spicePreviewSchema.safeParse({ params: { recipeId }, query: {}, body: input });
  if (!parsed.success) throw invalid('Invalid spice preview request.');
  return parsed.data.body;
}

function buildSpicePreview(recipeId, rawRecipe, input) {
  const body = validateInput(recipeId, input);
  const recipe = plain(rawRecipe);
  if (!recipe || idOf(recipe._id || recipe.id) !== recipeId.toLowerCase() || recipe.isActive === false) {
    throw new AppError('Recipe not found.', { statusCode: 404, code: 'RECIPE_NOT_FOUND' });
  }
  const revision = recipe.updatedAt == null ? NaN : new Date(recipe.updatedAt).getTime();
  if (!Number.isFinite(revision) || revision !== Date.parse(body.expectedUpdatedAt)) {
    throw new AppError('Recipe changed. Refresh before previewing spice levels.', { statusCode: 409, code: 'RECIPE_STALE' });
  }
  const recipeUpdatedAt = new Date(revision).toISOString();
  const original = Array.isArray(recipe.ingredients) ? recipe.ingredients.map(copyUsage) : [];
  const cooking = plain(recipe.cooking);
  const existingBase = cooking?.defaultSpiceLevel ?? null;
  if (existingBase !== null && body.baseSpiceLevel !== undefined && body.baseSpiceLevel !== existingBase) {
    throw invalid('The preview anchor must match the authored default spice level.');
  }
  const baseSpiceLevel = existingBase ?? body.baseSpiceLevel ?? null;
  if (body.targetLevels.includes(baseSpiceLevel)) throw invalid('A target cannot repeat the default spice level.');
  const heatUsages = [...body.heatUsages].sort((a, b) => a.usageIndex - b.usageIndex).map((usage) => {
    const ingredientId = usage.ingredientId.toLowerCase();
    if (original[usage.usageIndex]?.ingredientId !== ingredientId) throw invalid('Heat usage does not match the saved recipe ingredient row.');
    return { usageIndex: usage.usageIndex, ingredientId,
      usageKey: hash([recipeId.toLowerCase(), recipeUpdatedAt, usage.usageIndex, ingredientId]) };
  });
  const marked = new Map(heatUsages.map((usage) => [usage.usageIndex, usage]));
  const normalizeCooking = cooking == null ? null : {
    schemaVersion: cooking.schemaVersion, defaultSpiceLevel: cooking.defaultSpiceLevel,
    spiceAlternatives: Array.isArray(cooking.spiceAlternatives) ? cooking.spiceAlternatives.map((alternative) => ({
      spiceLevel: alternative?.spiceLevel, ingredients: Array.isArray(alternative?.ingredients) ? alternative.ingredients.map(copyUsage) : [],
    })) : [],
    stepTimers: Array.isArray(cooking.stepTimers) ? cooking.stepTimers.map((timer) => ({
      stepOrder: timer?.stepOrder, servings: timer?.servings, spiceLevel: timer?.spiceLevel ?? null, durationSeconds: timer?.durationSeconds,
    })) : [],
  };
  const ingredientValidation = ingredientsArraySchema.safeParse(original);
  let unsupported = ingredientValidation.success ? null : 'unsupported_baseline';
  if (!Number.isInteger(recipe.servings) || recipe.servings < 1 || recipe.servings > 100) unsupported = 'unsupported_base_servings';
  if (normalizeCooking && (!cookingSchema.safeParse(normalizeCooking).success
    || cookingContextIssues({ servings: recipe.servings, ingredients: original,
      instructions: Array.isArray(recipe.instructions) ? recipe.instructions : [], cooking: normalizeCooking }).length)) unsupported = 'unsupported_cooking_profile';
  if (cooking?.defaultSpiceLevel == null && cooking?.stepTimers?.length) unsupported = 'timer_only_profile';
  if (baseSpiceLevel === null) unsupported = 'unprofiled_anchor_required';
  else if (baseSpiceLevel === 'none') unsupported = 'default_none';
  else if (!WEIGHTS[baseSpiceLevel]) unsupported = 'unsupported_cooking_profile';
  // The repository populates unfiltered staff references, including activity.
  if (Array.isArray(recipe.ingredients) && recipe.ingredients.some((entry) => !entry?.ingredientId
    || typeof entry.ingredientId !== 'object' || typeof entry.ingredientId.isActive !== 'boolean'
    || !entry.ingredientId.isActive)) unsupported = 'ingredient_unavailable';

  const candidates = Object.keys(WEIGHTS).filter((level) => body.targetLevels.includes(level)).map((spiceLevel) => {
    const existing = normalizeCooking?.spiceAlternatives.find((alternative) => alternative.spiceLevel === spiceLevel);
    if (existing) return { spiceLevel, status: 'already_authored', reason: 'existing_alternative_protected',
      ingredients: existing.ingredients, changes: [], warnings: ['Existing authored alternative is protected; preview cannot replace it.'] };
    if (unsupported) return { spiceLevel, status: 'unsupported', reason: unsupported, ingredients: null, changes: [], warnings: [] };
    const ingredients = [];
    const changes = [];
    const warnings = [];
    let reason = null;
    for (const [usageIndex, entry] of original.entries()) {
      const identity = marked.get(usageIndex);
      if (!identity) { ingredients.push({ ...entry }); continue; }
      const change = { ...identity, unit: entry.unit, originalQuantity: entry.quantity ?? null,
        recommendedQuantity: null, recommendedQuantityText: null, action: 'quantity', reason: null, warnings: [] };
      changes.push(change);
      if (spiceLevel === 'none') {
        change.action = 'remove';
        change.warnings.push('Removal also removes this ingredient usage\'s flavor, structure and carrier ingredients.');
        continue;
      }
      if (entry.unit === 'toTaste') {
        reason = 'to_taste_not_quantified'; change.reason = reason; change.action = 'unsupported'; ingredients.push({ ...entry }); continue;
      }
      const recommendation = recommendedQuantity(entry.quantity, WEIGHTS[spiceLevel], WEIGHTS[baseSpiceLevel]);
      if (recommendation.reason) {
        reason = recommendation.reason; change.reason = reason; change.action = 'unsupported'; ingredients.push({ ...entry }); continue;
      }
      change.recommendedQuantity = recommendation.value;
      change.recommendedQuantityText = String(recommendation.value);
      if (recommendation.rounded) change.warnings.push('Recommendation rounded half-up to six decimal places in the original unit.');
      if (DISCRETE_UNITS.has(entry.unit) && recommendation.isFractional) {
        const warning = 'Fractional discrete-unit suggestion: review practical measurement; no whole-item rounding was applied.';
        warnings.push(warning); change.warnings.push(warning);
      }
      ingredients.push({ ...entry, quantity: recommendation.value });
    }
    if (spiceLevel === 'none') warnings.push('Preview removes all marked usages. Confirm heat coverage and flavor/structure impact before any future persistence; none is not a zero-capsaicin guarantee.');
    if (!reason && !ingredientsArraySchema.safeParse(ingredients).success) reason = 'invalid_complete_list';
    if (existingBase === null) warnings.push('Unprofiled recipe: the supplied anchor is preview-only and has not been saved.');
    return { spiceLevel, status: reason ? 'unsupported' : spiceLevel === 'none' || existingBase === null
      || changes.some((change) => DISCRETE_UNITS.has(change.unit) && change.warnings.length) ? 'requires_moderator_review' : 'suggested',
    reason, ingredients: reason ? null : ingredients, changes, warnings };
  });
  const result = { schemaVersion: 1, policyVersion: POLICY_VERSION, recipeId: recipeId.toLowerCase(), recipeUpdatedAt,
    baseSpiceLevel, baseContextHash: hash([original, recipe.servings, recipe.instructions, normalizeCooking]),
    heatUsages, candidates, caution: CAUTION, persistenceAllowed: false };
  return { ...result, previewDigest: hash(result) };
}

async function previewSpiceSuggestions(recipeId, input) {
  validateInput(recipeId, input); // Never query with an invalid identity/request.
  const recipe = await recipeRepository.findByIdWithIngredients(recipeId);
  return buildSpicePreview(recipeId, recipe, input);
}

module.exports = { previewSpiceSuggestions, buildSpicePreview };
