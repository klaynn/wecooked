import {
  MAX_COOK_TIME_MINUTES,
  MAX_DESCRIPTION_LENGTH,
  MAX_INGREDIENT_NOTE_LENGTH,
  MAX_INGREDIENTS,
  MAX_INSTRUCTION_LENGTH,
  MAX_INSTRUCTIONS,
  MAX_PREP_TIME_MINUTES,
  MAX_SERVINGS,
  MAX_TITLE_LENGTH,
  RECIPE_DIETARY_TAGS,
  RECIPE_CATEGORIES,
  RECIPE_DIFFICULTIES,
  RECIPE_REGIONS,
  RECIPE_UNITS,
  TO_TASTE_UNIT,
} from '../recipeOptions.js';
import { FREE_TEXT_MIN, validateFreeText } from '@wecooked/contracts';
import { PLAIN_NUMBER_HINT, hasNumberSignOrPadding, parsePlainDecimal, parsePlainInteger } from '../numberInput.js';

export const AUTHORING_STEPS = Object.freeze(['basics', 'ingredients', 'instructions', 'details', 'review']);
export const STEP_LABELS = Object.freeze({
  basics: 'Basics', ingredients: 'Ingredients', instructions: 'Instructions', details: 'Details', review: 'Review',
});

const DIFFICULTIES = new Set(RECIPE_DIFFICULTIES.map(({ value }) => value));
const DIETARY_TAGS = new Set(RECIPE_DIETARY_TAGS.map(({ value }) => value));
const REGIONS = new Set(RECIPE_REGIONS.map(({ value }) => value));
const CATEGORIES = new Set(RECIPE_CATEGORIES.map(({ value }) => value));
const UNITS = new Set(RECIPE_UNITS.map(({ value }) => value));
export const SPICE_LEVELS = Object.freeze(['none', 'mild', 'medium', 'hot', 'extra_hot']);
const SPICES = new Set(SPICE_LEVELS);
const scalarDetails = ['difficulty', 'prepTimeMinutes', 'cookTimeMinutes', 'servings'];
export const NUTRIENT_FIELDS = Object.freeze([
  ['caloriesKcal', 'Calories', 'kcal'],
  ['proteinGrams', 'Protein', 'g'],
  ['carbohydrateGrams', 'Carbohydrate', 'g'],
  ['fatGrams', 'Fat', 'g'],
  ['sugarGrams', 'Sugar', 'g'],
  ['fiberGrams', 'Fiber', 'g'],
]);
const MAX_NUTRITION_SOURCE_LABEL_LENGTH = 500;

export function blankNutrition() {
  return Object.fromEntries(NUTRIENT_FIELDS.map(([field]) => [field, '']));
}

function blankNutritionSource() {
  return { kind: 'manual', label: '', url: '' };
}

export function blankIngredient() {
  return { key: `ingredient-${Date.now()}-${Math.random()}`, ingredient: null, quantity: '', unit: 'g', optional: false, note: '' };
}

export function blankSpiceAlternative(spiceLevel = '') {
  return { spiceLevel, ingredients: [blankIngredient()] };
}

export function blankStepTimer(spiceLevel = null) {
  return { stepOrder: '', servings: '', spiceLevel, durationSeconds: '' };
}

export function cookingMode(cooking) {
  return cooking == null ? 'none' : cooking.defaultSpiceLevel == null ? 'timers' : 'spice';
}

export function cookingForMode(cooking, mode) {
  if (mode === 'none') return null;
  if (mode === 'timers') return {
    schemaVersion: 1, defaultSpiceLevel: null, spiceAlternatives: [],
    stepTimers: cookingMode(cooking) === 'timers' ? cooking.stepTimers : [],
  };
  if (mode === 'spice') return {
    schemaVersion: 1,
    defaultSpiceLevel: cookingMode(cooking) === 'spice' ? cooking.defaultSpiceLevel : 'mild',
    spiceAlternatives: cookingMode(cooking) === 'spice' ? cooking.spiceAlternatives : [],
    stepTimers: cookingMode(cooking) === 'spice' ? cooking.stepTimers : [],
  };
  return cooking;
}

function ingredientRowsFromRecipe(entries = []) {
  return entries.length ? entries.map((entry, index) => ({
    key: `ingredient-${index}-${entry.ingredientId || entry.ingredient?.id || 'missing'}`,
    ingredient: entry.ingredientId
      ? { id: entry.ingredientId, name: entry.ingredient?.name || `Ingredient ${entry.ingredientId}`, unavailable: entry.ingredient?.unavailable === true }
      : entry.ingredient ? { ...entry.ingredient } : { id: null, name: 'Unavailable', unavailable: true },
    quantity: entry.quantity == null ? '' : String(entry.quantity), unit: entry.unit || 'g',
    optional: Boolean(entry.optional), note: entry.note ?? '',
  })) : [blankIngredient()];
}

function cookingFromRecipe(cooking) {
  if (cooking == null) return null;
  return {
    schemaVersion: 1, defaultSpiceLevel: cooking.defaultSpiceLevel ?? null,
    spiceAlternatives: (cooking.spiceAlternatives || []).map((entry) => ({
      spiceLevel: entry.spiceLevel, ingredients: ingredientRowsFromRecipe(entry.ingredients),
    })),
    stepTimers: (cooking.stepTimers || []).map((timer) => ({
      stepOrder: valueOrBlank(timer.stepOrder), servings: valueOrBlank(timer.servings),
      spiceLevel: timer.spiceLevel ?? null, durationSeconds: valueOrBlank(timer.durationSeconds),
    })),
  };
}

export function emptyRecipeForm() {
  return {
    title: '', description: '', imageUrl: null,
    ingredients: [blankIngredient()], instructions: [''],
    difficulty: '', prepTimeMinutes: '', cookTimeHours: '', cookTimeMinutePart: '', servings: '',
    region: '', category: '', dietaryTags: [],
    nutrition: null, nutritionSource: blankNutritionSource(), cooking: null,
    servingTimePolicy: null, servingTimePolicyNeedsReview: false, servingTimePolicyReviewed: false,
  };
}

export function formFromRecipe(recipe) {
  if (!recipe) return emptyRecipeForm();
  const cookTime = splitDuration(recipe.cookTimeMinutes);
  return {
    title: recipe.title ?? '', description: recipe.description ?? '', imageUrl: recipe.imageUrl ?? null,
    ingredients: ingredientRowsFromRecipe(recipe.ingredients),
    instructions: recipe.instructions?.length ? [...recipe.instructions] : [''],
    difficulty: recipe.difficulty ?? '', prepTimeMinutes: valueOrBlank(recipe.prepTimeMinutes),
    cookTimeHours: cookTime.hours, cookTimeMinutePart: cookTime.minutes, servings: valueOrBlank(recipe.servings),
    region: recipe.region ?? '', category: recipe.category ?? '', dietaryTags: [...(recipe.dietaryTags || [])],
    nutrition: recipe.nutrition ? Object.fromEntries(NUTRIENT_FIELDS.map(([field]) => [field, valueOrBlank(recipe.nutrition[field])])) : null,
    nutritionSource: recipe.nutritionSource ? {
      kind: recipe.nutritionSource.kind || 'manual',
      label: recipe.nutritionSource.label ?? '',
      url: recipe.nutritionSource.url ?? '',
    } : blankNutritionSource(),
    cooking: cookingFromRecipe(recipe.cooking),
    servingTimePolicy: recipe.servingTimePolicy ? { ...recipe.servingTimePolicy } : null,
    servingTimePolicyNeedsReview: false, servingTimePolicyReviewed: false,
  };
}

function valueOrBlank(value) { return value == null ? '' : String(value); }

// Preview data never enters the Recipe form or its mutation payload builders.
export function spicePreviewSnapshot(form) {
  const usages = (rows) => (rows || []).map((row) => ({
    ingredientId: row.ingredient?.id ?? null, quantity: row.quantity, unit: row.unit, note: row.note, optional: row.optional,
  }));
  const cooking = form?.cooking;
  return JSON.stringify({ ingredients: usages(form?.ingredients), servings: form?.servings, instructions: form?.instructions,
    prepTimeMinutes: form?.prepTimeMinutes, cookTimeHours: form?.cookTimeHours, cookTimeMinutePart: form?.cookTimeMinutePart,
    cooking: cooking == null ? null : { schemaVersion: cooking.schemaVersion, defaultSpiceLevel: cooking.defaultSpiceLevel,
      spiceAlternatives: (cooking.spiceAlternatives || []).map((entry) => ({ spiceLevel: entry.spiceLevel, ingredients: usages(entry.ingredients) })),
      stepTimers: cooking.stepTimers } });
}

export function spicePreviewBlockReason(state, busy = false) {
  if (state.mode === 'view') return 'Spice preview requires recipe-authoring permission.';
  if (!/^[a-f\d]{24}$/i.test(state.recipeId || '') || !Number.isFinite(Date.parse(state.updatedAt))) return 'Save this recipe before requesting a spice preview.';
  if (state.conflict) return 'Reload the current saved recipe before requesting a spice preview.';
  if (busy || state.status !== 'idle') return 'Wait for the recipe operation to finish before requesting a spice preview.';
  if (state.isActive === false) return 'Spice preview is unavailable for an archived recipe.';
  if (spicePreviewSnapshot(state.form) !== spicePreviewSnapshot(state.saved)) return 'Save or discard ingredient, serving, instruction and cooking edits before previewing the saved recipe. Nothing is saved automatically.';
  if (!(state.saved?.ingredients || []).some((row) => /^[a-f\d]{24}$/i.test(row.ingredient?.id || ''))) return 'The saved recipe needs catalog ingredient usages before previewing.';
  return '';
}

export function spicePreviewDisplayRows(saved, candidate) {
  const names = new Map();
  const rows = [...(saved.ingredients || []), ...(saved.cooking?.spiceAlternatives || []).flatMap((entry) => entry.ingredients || [])];
  rows.forEach((row) => { if (row.ingredient?.id && row.ingredient?.name) names.set(row.ingredient.id, row.ingredient.name); });
  if (candidate.status === 'already_authored') return candidate.ingredients.map((usage, index) => ({
    usageIndex: index, name: names.get(usage.ingredientId) || `Ingredient ${usage.ingredientId || '(unavailable)'}`,
    original: null, proposed: usage, kind: 'protected', adjustable: false, warnings: [],
  }));
  let cursor = 0;
  return (saved.ingredients || []).map((row, usageIndex) => {
    const change = candidate.changes.find((entry) => entry.usageIndex === usageIndex);
    const removed = change?.action === 'remove';
    const proposed = candidate.ingredients && !removed ? candidate.ingredients[cursor++] : null;
    return { usageIndex, name: row.ingredient?.name || `Ingredient ${usageIndex + 1}`, original: row,
      proposed, kind: removed ? 'removed' : !proposed ? 'unavailable'
        : (proposed.quantity ?? null) !== (row.quantity === '' ? null : Number(row.quantity)) ? 'changed' : 'unchanged',
      adjustable: candidate.status !== 'unsupported' && change?.action === 'quantity' && change.recommendedQuantity !== null,
      warnings: change?.warnings || [], reason: change?.reason || null };
  });
}
function collapsed(value) { return String(value ?? '').trim().replace(/\s+/g, ' '); }
function unicodeLetterCount(value) { return (value.match(/\p{L}/gu) || []).length; }

export function parseIngredientQuantity(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  let quantity;
  let match = text.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (match) {
    const [, whole, numerator, denominator] = match.map(Number);
    if (numerator <= 0 || denominator <= 0) return null;
    quantity = whole + (numerator / denominator);
  } else {
    match = text.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (match) {
      const [, numerator, denominator] = match.map(Number);
      if (numerator <= 0 || denominator <= 0) return null;
      quantity = numerator / denominator;
    } else if (Number.isFinite(parsePlainDecimal(text))) {
      quantity = parsePlainDecimal(text);
    } else {
      return null;
    }
  }
  return Number.isFinite(quantity) && quantity > 0 ? quantity : null;
}

export function splitDuration(totalMinutes) {
  if (totalMinutes === '' || totalMinutes == null) return { hours: '', minutes: '' };
  const total = Number(totalMinutes);
  if (!Number.isInteger(total) || total < 0) return { hours: '', minutes: '' };
  return { hours: String(Math.floor(total / 60)), minutes: String(total % 60) };
}

export function combineDuration(hours, minutes) {
  const hoursText = String(hours ?? '').trim();
  const minutesText = String(minutes ?? '').trim();
  if (!hoursText && !minutesText) return null;
  if ((hoursText && !/^\d+$/.test(hoursText)) || (minutesText && !/^\d+$/.test(minutesText))) return null;
  const parsedHours = hoursText ? Number(hoursText) : 0;
  const parsedMinutes = minutesText ? Number(minutesText) : 0;
  if (!Number.isInteger(parsedHours) || parsedHours < 0 || !Number.isInteger(parsedMinutes) || parsedMinutes < 0 || parsedMinutes > 59) return null;
  return (parsedHours * 60) + parsedMinutes;
}

export function formatDuration(totalMinutes) {
  if (totalMinutes === '' || totalMinutes == null) return '—';
  const total = Number(totalMinutes);
  if (!Number.isInteger(total) || total < 0) return '—';
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (!hours) return `${minutes} min`;
  return `${hours} hr${minutes ? ` ${minutes} min` : ''}`;
}
function isBlankIngredient(row) {
  return !row?.ingredient?.id && String(row?.quantity ?? '').trim() === '' && String(row?.note ?? '').trim() === ''
    && !row?.optional && (!row?.unit || row.unit === 'g');
}
function hasAnyIngredientValue(row) {
  return Boolean(row?.ingredient?.id || String(row?.quantity ?? '').trim() || String(row?.note ?? '').trim() || row?.optional || (row?.unit && row.unit !== 'g'));
}

export function normalizeIngredients(rows = []) {
  return rows.filter((row) => !isBlankIngredient(row)).map((row) => {
    const item = { ingredientId: row.ingredient?.id || '', unit: row.unit, optional: Boolean(row.optional) };
    if (row.unit !== TO_TASTE_UNIT && String(row.quantity ?? '').trim() !== '') item.quantity = parseIngredientQuantity(row.quantity);
    const note = String(row.note ?? '').trim();
    if (note) item.note = note;
    return item;
  });
}

export function normalizeInstructions(rows = []) {
  return rows.map((row) => String(row ?? '').trim()).filter(Boolean);
}

export function normalizeCooking(cooking) {
  if (cooking == null) return null;
  return {
    schemaVersion: 1, defaultSpiceLevel: cooking.defaultSpiceLevel,
    spiceAlternatives: (cooking.spiceAlternatives || []).map((entry) => ({
      spiceLevel: entry.spiceLevel, ingredients: normalizeIngredients(entry.ingredients),
    })),
    stepTimers: (cooking.stepTimers || []).map((timer) => ({
      stepOrder: Number(timer.stepOrder), servings: Number(timer.servings),
      spiceLevel: timer.spiceLevel, durationSeconds: Number(timer.durationSeconds),
    })),
  };
}

function normalizedSpice(cooking) {
  if (cooking == null) return null;
  const normalized = normalizeCooking(cooking);
  return { defaultSpiceLevel: normalized.defaultSpiceLevel, spiceAlternatives: normalized.spiceAlternatives };
}

function normalizedTimers(cooking) {
  return cooking == null ? null : normalizeCooking(cooking).stepTimers;
}

function normalizeNutrition(nutrition) {
  if (nutrition == null) return null;
  return {
    schemaVersion: 1,
    basis: 'perServing',
    ...Object.fromEntries(NUTRIENT_FIELDS.map(([field]) => {
      const text = String(nutrition[field] ?? '').trim();
      return [field, text === '' ? null : Number(text)];
    })),
  };
}

function normalizeNutritionSource(source) {
  const normalized = {
    kind: source?.kind === 'jsonLd' ? 'jsonLd' : 'manual',
    label: String(source?.label ?? '').trim(),
  };
  const url = String(source?.url ?? '').trim();
  if (url) normalized.url = url;
  return normalized;
}

export function normalizeSection(form, step) {
  if (step === 'basics') return { title: collapsed(form.title), description: String(form.description ?? '').trim(), imageUrl: form.imageUrl ?? null };
  if (step === 'ingredients') return { ingredients: normalizeIngredients(form.ingredients), cookingSpice: normalizedSpice(form.cooking) };
  if (step === 'instructions') return { instructions: normalizeInstructions(form.instructions), cookingTimers: normalizedTimers(form.cooking) };
  if (step === 'details') return {
    difficulty: form.difficulty || '',
    prepTimeMinutes: form.prepTimeMinutes === '' ? '' : Number(form.prepTimeMinutes),
    cookTimeMinutes: combineDuration(form.cookTimeHours, form.cookTimeMinutePart) ?? '',
    servings: form.servings === '' ? '' : Number(form.servings),
    region: form.region || '', category: form.category || '',
    dietaryTags: [...new Set(form.dietaryTags || [])],
    nutrition: normalizeNutrition(form.nutrition),
    nutritionSource: form.nutrition == null ? null : normalizeNutritionSource(form.nutritionSource),
    servingTimePolicy: normalizeServingTimePolicy(form.servingTimePolicy),
  };
  return {};
}

export function normalizeServingTimePolicy(policy) {
  if (policy == null) return null;
  return { schemaVersion: 1, mode: policy.mode,
    ...(policy.mode === 'reviewed_batch' ? { servingsPerBatch: policy.servingsPerBatch === '' ? null : Number(policy.servingsPerBatch),
      minutesPerBatch: policy.minutesPerBatch === '' ? null : Number(policy.minutesPerBatch) } : {}),
  };
}

export function servingTimePreviewInput(form, selectedServings) {
  return { baseServings: form.servings === '' ? null : Number(form.servings), selectedServings: selectedServings === '' ? null : Number(selectedServings),
    prepTimeMinutes: form.prepTimeMinutes === '' ? null : Number(form.prepTimeMinutes),
    cookTimeMinutes: combineDuration(form.cookTimeHours, form.cookTimeMinutePart),
    servingTimePolicy: normalizeServingTimePolicy(form.servingTimePolicy) };
}

function error(errors, field, message) { if (!errors[field]) errors[field] = message; }
function validateInteger(errors, field, value, min, max, label, required) {
  if (value === '' || value == null) { if (required) error(errors, field, `${label} is required.`); return; }
  const number = parsePlainInteger(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    error(errors, field, `${label} must be a whole number from ${min} to ${max}.${hasNumberSignOrPadding(value) ? ` ${PLAIN_NUMBER_HINT}` : ''}`);
  }
}

function isPublicHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validateNutrition(errors, form) {
  if (form.nutrition == null) return;
  for (const [field, label] of NUTRIENT_FIELDS) {
    const text = String(form.nutrition[field] ?? '').trim();
    const number = parsePlainDecimal(text);
    if (!Number.isFinite(number) || number < 0) {
      error(errors, `nutrition.${field}`, `${label} must be a finite nonnegative number. ${PLAIN_NUMBER_HINT}`);
    }
  }
  const label = String(form.nutritionSource?.label ?? '').trim();
  if (!label) error(errors, 'nutritionSource.label', 'Nutrition source is required.');
  else if (label.length > MAX_NUTRITION_SOURCE_LABEL_LENGTH) {
    error(errors, 'nutritionSource.label', `Nutrition source must be ${MAX_NUTRITION_SOURCE_LABEL_LENGTH} characters or fewer.`);
  }
  const url = String(form.nutritionSource?.url ?? '').trim();
  if (url && !isPublicHttpsUrl(url)) {
    error(errors, 'nutritionSource.url', 'Nutrition source URL must be HTTPS and contain no credentials.');
  }
}

// `saved` is the last form the server accepted. Text that has not changed from it is not held to
// the newer content rules (control characters, minimum lengths), so an older recipe stays editable
// until someone actually touches that field. Publishing re-checks everything without `saved`.
export function validateStep(form, step, { published = false, requireImage = false, saved = null } = {}) {
  const errors = {};
  if (form.servingTimePolicy?.mode === 'reviewed_batch') {
    const policy = normalizeServingTimePolicy(form.servingTimePolicy);
    if (form.servingTimePolicyNeedsReview && !form.servingTimePolicyReviewed) error(errors, 'servingTimePolicy', 'Review the batch rule in Details for the current recipe before saving.');
    if (![policy.servingsPerBatch, policy.minutesPerBatch].every(Number.isInteger)
      || policy.servingsPerBatch < 1 || policy.servingsPerBatch > 100 || policy.minutesPerBatch < 1 || policy.minutesPerBatch > 1440
      || combineDuration(form.cookTimeHours, form.cookTimeMinutePart) !== Math.ceil(Number(form.servings)/policy.servingsPerBatch)*policy.minutesPerBatch) {
      error(errors,'servingTimePolicy','Batch capacity and duration must match the authored base cooking time.');
    }
  }
  if (step === 'basics') {
    const title = collapsed(form.title);
    if (title.length < FREE_TEXT_MIN.title) error(errors, 'title', `Title must be at least ${FREE_TEXT_MIN.title} characters.`);
    else if (title.length > MAX_TITLE_LENGTH) error(errors, 'title', `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`);
    else if (unicodeLetterCount(title) < FREE_TEXT_MIN.title) error(errors, 'title', `Title must contain at least ${FREE_TEXT_MIN.title} letters.`);
    else if (!(saved && collapsed(saved.title) === title) && validateFreeText(title, { quality: true }).length) error(errors, 'title', validateFreeText(title, { quality: true })[0]);
    if (requireImage && !form.imageUrl) error(errors, 'image', 'A photo is required before this recipe can be published.');
    const description = String(form.description ?? '').trim();
    if (published && !description) error(errors, 'description', 'Description is required for a Published recipe.');
    else if (description && !(saved && String(saved.description ?? '').trim() === description) && description.length < FREE_TEXT_MIN.description) error(errors, 'description', `Description must be at least ${FREE_TEXT_MIN.description} characters.`);
    else if (description.length > MAX_DESCRIPTION_LENGTH) error(errors, 'description', `Description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`);
    else if (description && !(saved && String(saved.description ?? '').trim() === description) && validateFreeText(description, { requireLetter: true, allowNewlines: true, quality: true, maxWord: 60 }).length) error(errors, 'description', validateFreeText(description, { requireLetter: true, allowNewlines: true, quality: true, maxWord: 60 })[0]);
  }
  if (step === 'ingredients') {
    const rows = form.ingredients || [];
    const persisted = rows.map((row, index) => ({ row, index })).filter(({ row }) => !isBlankIngredient(row));
    if (published && persisted.length === 0) error(errors, 'ingredients', 'At least one ingredient is required for a Published recipe.');
    if (persisted.length > MAX_INGREDIENTS) error(errors, 'ingredients', `A maximum of ${MAX_INGREDIENTS} ingredients is allowed.`);
    persisted.forEach(({ row, index }) => {
      if (!hasAnyIngredientValue(row)) return;
      if (!row.ingredient?.id) error(errors, `ingredients.${index}.ingredient`, 'Choose an ingredient.');
      if (!UNITS.has(row.unit)) error(errors, `ingredients.${index}.unit`, 'Choose a valid unit.');
      if (row.unit !== TO_TASTE_UNIT && parseIngredientQuantity(row.quantity) == null) error(errors, `ingredients.${index}.quantity`, 'Enter a positive number, fraction, or mixed fraction.');
      if (String(row.note ?? '').trim().length > MAX_INGREDIENT_NOTE_LENGTH) error(errors, `ingredients.${index}.note`, `Note must be ${MAX_INGREDIENT_NOTE_LENGTH} characters or fewer.`);
      else if (String(row.note ?? '').trim() && String(row.note).trim().length < FREE_TEXT_MIN.note && String(saved?.ingredients?.[index]?.note ?? '').trim() !== String(row.note).trim()) error(errors, `ingredients.${index}.note`, `Note must be at least ${FREE_TEXT_MIN.note} characters when provided.`);
      else if (String(row.note ?? '').trim() && String(saved?.ingredients?.[index]?.note ?? '').trim() !== String(row.note).trim()
        && validateFreeText(String(row.note).trim(), { requireLetter: true, quality: true, maxWord: 60 }).length) {
        error(errors, `ingredients.${index}.note`, validateFreeText(String(row.note).trim(), { requireLetter: true, quality: true, maxWord: 60 })[0]);
      }
    });
    const cooking = form.cooking;
    if (cooking) {
      if (cooking.defaultSpiceLevel !== null && !SPICES.has(cooking.defaultSpiceLevel)) error(errors, 'cooking.defaultSpiceLevel', 'Choose an authored default spice level.');
      if (cooking.defaultSpiceLevel === null && cooking.spiceAlternatives.length) error(errors, 'cooking.defaultSpiceLevel', 'Spice alternatives require a default level.');
      const offered = new Set([cooking.defaultSpiceLevel]);
      if (cooking.spiceAlternatives.length > SPICE_LEVELS.length - 1) error(errors, 'cooking.spiceAlternatives', 'A maximum of four alternative levels is allowed.');
      cooking.spiceAlternatives.forEach((alternative, altIndex) => {
        const prefix = `cooking.spiceAlternatives.${altIndex}`;
        if (!SPICES.has(alternative.spiceLevel) || offered.has(alternative.spiceLevel)) error(errors, `${prefix}.spiceLevel`, 'Choose a distinct authored spice level.');
        offered.add(alternative.spiceLevel);
        const rows = alternative.ingredients || [];
        const active = rows.map((row, index) => ({ row, index })).filter(({ row }) => !isBlankIngredient(row));
        if (!active.length || active.length > MAX_INGREDIENTS) error(errors, `${prefix}.ingredients`, `Each alternative needs 1 to ${MAX_INGREDIENTS} complete ingredients.`);
        active.forEach(({ row, index }) => {
          if (!row.ingredient?.id || row.ingredient.unavailable) error(errors, `${prefix}.ingredients.${index}.ingredientId`, 'Choose an active canonical ingredient.');
          if (!UNITS.has(row.unit)) error(errors, `${prefix}.ingredients.${index}.unit`, 'Choose a valid unit.');
          if (row.unit !== TO_TASTE_UNIT && parseIngredientQuantity(row.quantity) == null) error(errors, `${prefix}.ingredients.${index}.quantity`, 'Enter a positive finite quantity.');
          if (String(row.note ?? '').trim().length > MAX_INGREDIENT_NOTE_LENGTH) error(errors, `${prefix}.ingredients.${index}.note`, 'Ingredient note is too long.');
        });
      });
      if (cooking.spiceAlternatives.length && !persisted.length) error(errors, 'cooking.spiceAlternatives', 'Alternatives require a nonempty default ingredient list.');
    }
  }
  if (step === 'instructions') {
    const instructions = (form.instructions || [])
      .map((text, index) => ({ text: String(text ?? '').trim(), index }))
      .filter(({ text }) => text.length > 0);
    if (published && instructions.length === 0) error(errors, 'instructions', 'At least one instruction is required for a Published recipe.');
    if (instructions.length > MAX_INSTRUCTIONS) error(errors, 'instructions', `A maximum of ${MAX_INSTRUCTIONS} instructions is allowed.`);
    instructions.forEach(({ text, index }) => {
      if (text.length < 3) error(errors, `instructions.${index}`, 'Instruction must be at least 3 characters.');
      else if (text.length > MAX_INSTRUCTION_LENGTH) error(errors, `instructions.${index}`, `Instruction must be ${MAX_INSTRUCTION_LENGTH} characters or fewer.`);
      else if (!/\p{L}/u.test(text)) error(errors, `instructions.${index}`, 'Instruction must contain text.');
      else if (String(saved?.instructions?.[index] ?? '').trim() !== text && validateFreeText(text, { allowNewlines: true, quality: true, maxWord: 60 }).length) {
        error(errors, `instructions.${index}`, validateFreeText(text, { allowNewlines: true, quality: true, maxWord: 60 })[0]);
      }
    });
    const cooking = form.cooking;
    if (cooking) {
      const offered = new Set([cooking.defaultSpiceLevel, ...cooking.spiceAlternatives.map((entry) => entry.spiceLevel)]);
      const tuples = new Set();
      cooking.stepTimers.forEach((timer, index) => {
        const prefix = `cooking.stepTimers.${index}`;
        validateInteger(errors, `${prefix}.stepOrder`, timer.stepOrder, 1, instructions.length, 'Timer step', true);
        validateInteger(errors, `${prefix}.servings`, timer.servings, 1, MAX_SERVINGS, 'Timer servings', true);
        validateInteger(errors, `${prefix}.durationSeconds`, timer.durationSeconds, 1, 10800, 'Timer duration', true);
        if (!offered.has(timer.spiceLevel)) error(errors, `${prefix}.spiceLevel`, 'Choose an authored spice level.');
        const tuple = `${timer.stepOrder}:${timer.servings}:${timer.spiceLevel}`;
        if (tuples.has(tuple)) error(errors, prefix, 'Each step, serving, and spice combination must be unique.');
        tuples.add(tuple);
      });
    }
  }
  if (step === 'details') {
    if (form.difficulty && !DIFFICULTIES.has(form.difficulty)) error(errors, 'difficulty', 'Choose a valid difficulty.');
    if (published && !form.difficulty) error(errors, 'difficulty', 'Difficulty is required for a Published recipe.');
    validateInteger(errors, 'prepTimeMinutes', form.prepTimeMinutes, 1, MAX_PREP_TIME_MINUTES, 'Prep time', false);
    const cookTime = combineDuration(form.cookTimeHours, form.cookTimeMinutePart);
    const hasCookTime = String(form.cookTimeHours ?? '').trim() !== '' || String(form.cookTimeMinutePart ?? '').trim() !== '';
    if (!hasCookTime) {
      if (published) error(errors, 'cookTimeMinutes', 'Cooking time is required.');
    } else if (cookTime == null || cookTime < 3 || cookTime > MAX_COOK_TIME_MINUTES) {
      error(errors, 'cookTimeMinutes', `Cooking time must use whole hours and 0–59 minutes, totaling 3 to ${MAX_COOK_TIME_MINUTES} minutes.`);
    }
    validateInteger(errors, 'servings', form.servings, 1, MAX_SERVINGS, 'Servings', published || Boolean(form.cooking?.spiceAlternatives?.length));
    if (form.region && !REGIONS.has(form.region)) error(errors, 'region', 'Choose a supported region.');
    if (form.category && !CATEGORIES.has(form.category)) error(errors, 'category', 'Choose a supported category.');
    if ((form.dietaryTags || []).some((tag) => !DIETARY_TAGS.has(tag))) error(errors, 'dietaryTags', 'Choose only supported dietary tags.');
    validateNutrition(errors, form);
  }
  return errors;
}

export function publicationReadiness(form) {
  const sections = {};
  for (const step of AUTHORING_STEPS.slice(0, 4)) {
    const errors = validateStep(form, step, { published: true, requireImage: true });
    sections[step] = { complete: Object.keys(errors).length === 0, errors, messages: [...new Set(Object.values(errors))] };
  }
  return { sections, complete: Object.values(sections).every(({ complete }) => complete) };
}

export function firstIncompleteStep(form) {
  const readiness = publicationReadiness(form);
  return AUTHORING_STEPS.slice(0, 4).find((step) => !readiness.sections[step].complete) || 'review';
}

export function stepForField(field = '') {
  if (/^(title|description|image)/.test(field)) return 'basics';
  if (/^(ingredients|cooking\.(defaultSpiceLevel|spiceAlternatives))/.test(field)) return 'ingredients';
  if (/^(instructions|steps|cooking\.stepTimers)/.test(field)) return 'instructions';
  if (/^(difficulty|prepTimeMinutes|cookTimeMinutes|servings|servingTimePolicy|region|category|dietaryTags|nutrition)/.test(field)) return 'details';
  return 'review';
}

function comparable(value) { return JSON.stringify(value); }
export function isStepDirty(savedForm, workingForm, step) { return comparable(normalizeSection(savedForm, step)) !== comparable(normalizeSection(workingForm, step)); }
export function dirtySteps(savedForm, workingForm) { return AUTHORING_STEPS.slice(0, 4).filter((step) => isStepDirty(savedForm, workingForm, step)); }

export function buildStepPatch(savedForm, workingForm, step) {
  const before = normalizeSection(savedForm, step);
  const after = normalizeSection(workingForm, step);
  const patch = {};
  for (const [field, value] of Object.entries(after)) {
    if (field === 'cookingSpice' || field === 'cookingTimers') continue;
    if (step === 'details' && (field === 'nutrition' || field === 'nutritionSource')) continue;
    if (comparable(value) === comparable(before[field])) continue;
    if (step === 'basics' && field === 'description' && value === '') patch[field] = null;
    else if (step === 'details' && (scalarDetails.includes(field) || field === 'region' || field === 'category') && value === '') patch[field] = null;
    else patch[field] = value;
  }
  if (step === 'details' && (
    comparable(before.nutrition) !== comparable(after.nutrition)
    || comparable(before.nutritionSource) !== comparable(after.nutritionSource)
  )) {
    patch.nutrition = after.nutrition;
    if (after.nutrition !== null) patch.nutritionSource = after.nutritionSource;
  }
  const cookingChanged = JSON.stringify(normalizeCooking(savedForm.cooking)) !== JSON.stringify(normalizeCooking(workingForm.cooking));
  const dependentChanged = ['ingredients', 'instructions', 'servings'].some((field) => Object.hasOwn(patch, field));
  if (cookingChanged || (dependentChanged && savedForm.cooking != null)) {
    patch.cooking = normalizeCooking(workingForm.cooking);
    // A profile and the base fields it references must describe one snapshot.
    // Include locally changed dependent fields in the same PATCH even when the
    // Moderator reaches Save from a different wizard section.
    for (const field of ['ingredients', 'instructions', 'servings']) {
      if (Object.hasOwn(patch, field)) continue;
      const section = field === 'servings' ? 'details' : field;
      const beforeField = normalizeSection(savedForm, section)[field];
      const afterField = normalizeSection(workingForm, section)[field];
      if (comparable(beforeField) !== comparable(afterField)) patch[field] = field === 'servings' && afterField === '' ? null : afterField;
    }
  }
  const timeContext = ['ingredients','instructions','servings','prepTimeMinutes','cookTimeMinutes'];
  const batchContextSave = savedForm.servingTimePolicy?.mode === 'reviewed_batch' && timeContext.some((field) => Object.hasOwn(patch,field));
  if ((batchContextSave && (workingForm.servingTimePolicy?.mode !== 'reviewed_batch' || workingForm.servingTimePolicyReviewed)) || (workingForm.servingTimePolicyNeedsReview && workingForm.servingTimePolicyReviewed)) {
    patch.servingTimePolicy = normalizeServingTimePolicy(workingForm.servingTimePolicy);
    for (const field of timeContext) {
      const section = field === 'ingredients' || field === 'instructions' ? field : 'details';
      const value = normalizeSection(workingForm,section)[field];
      if (comparable(value) !== comparable(normalizeSection(savedForm,section)[field])) patch[field] = value === '' ? null : value;
    }
  }
  return patch;
}

export function cookingSaveDisposition(form, patch, { step, advance = false } = {}) {
  const needsServings = Object.hasOwn(patch, 'cooking')
    && Boolean(form.cooking?.spiceAlternatives?.length)
    && Boolean(validateStep(form, 'details').servings);
  if (!needsServings) return 'save';
  return advance && step !== 'details' ? 'defer' : 'needsServings';
}

export function createDraftBody(form) { return { title: collapsed(form.title) }; }
export function publishBody(updatedAt, duplicateReview) {
  const body = { confirmFilipinoCuisine: true, expectedUpdatedAt: updatedAt };
  if (duplicateReview?.resultDigest) {
    body.duplicateReview = { resultDigest: duplicateReview.resultDigest, confirmDistinctRecipe: true };
  }
  return body;
}
export function mutationBody(patch, updatedAt) { return { ...patch, expectedUpdatedAt: updatedAt }; }

// Private staging payload; never part of form, buildStepPatch or publishBody.
export function spiceDraftPayload(input, preview, adjustments = {}) {
  if (!input || !preview || !Array.isArray(preview.candidates)
    || preview.candidates.length !== input.targetLevels?.length
    || preview.candidates.some((candidate) => !input.targetLevels.includes(candidate.spiceLevel)
      || !['suggested', 'requires_moderator_review'].includes(candidate.status))) return null;
  const overrides = [];
  // Flat adjustments remain valid for a saved, single-level legacy draft.
  const byLevel = preview.candidates.length === 1 && Object.keys(adjustments).every((key) => /^\d+$/.test(key))
    ? { [preview.candidates[0].spiceLevel]: adjustments } : adjustments;
  for (const [spiceLevel, quantities] of Object.entries(byLevel)) {
    const candidate = preview.candidates.find((entry) => entry.spiceLevel === spiceLevel);
    if (!candidate || !quantities || typeof quantities !== 'object') return null;
    for (const [index, value] of Object.entries(quantities)) {
      const usageIndex = Number(index); const quantity = parseIngredientQuantity(value);
      const change = candidate.changes.find((entry) => entry.usageIndex === usageIndex);
      if (!Number.isInteger(usageIndex) || quantity === null
        || change?.action !== 'quantity' || change.unit === 'toTaste') return null;
      overrides.push({ spiceLevel, usageIndex, quantity });
    }
  }
  overrides.sort((a, b) => a.spiceLevel.localeCompare(b.spiceLevel) || a.usageIndex - b.usageIndex);
  return { previewInput: input, previewDigest: preview.previewDigest, overrides };
}
export function statusLabel(recipe) {
  const publication = recipe?.publicationStatus === 'draft' ? 'Draft' : 'Published';
  return recipe?.isActive === false ? `Archived ${publication}` : publication;
}
