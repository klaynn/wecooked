// View helpers for backend (PublicRecipe) recipes. Pure functions — no
// fabricated fields (no score/rating/nutrition/author/mealType), no unit
// conversion, server order preserved.

import { categoryLabel, regionLabel, dietaryTagLabel, unitLabel } from '../api/recipeOptions';

export function totalTimeMinutes(recipe) {
  const prep = Number(recipe && recipe.prepTimeMinutes) || 0;
  const cook = Number(recipe && recipe.cookTimeMinutes) || 0;
  return prep + cook;
}

export function formatMinutes(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(m / 60);
  const remainingMinutes = m % 60;
  if (!hours) return `${remainingMinutes} min`;
  return `${hours} hr${remainingMinutes ? ` ${remainingMinutes} min` : ''}`;
}

// "45 min" from prep + cook — the only time figure the backend supports.
export function recipeTimeLabel(recipe) {
  return formatMinutes(totalTimeMinutes(recipe));
}

// Badges for an API recipe: the recipe's classifier first (category, else
// region — both optional canonical slugs, absent on legacy records), then
// each dietary tag, as readable labels. `cuisine` is retired and never read.
// Never includes mock-only tags (Dinner, Quick, High-Protein, …) and never
// fabricates a classifier for a recipe that has none.
export function recipeBadges(recipe) {
  const badges = [];
  const classifier = categoryLabel(recipe && recipe.category) || regionLabel(recipe && recipe.region);
  if (classifier) badges.push(classifier);
  for (const tag of (recipe && recipe.dietaryTags) || []) badges.push(dietaryTagLabel(tag));
  return badges;
}

// A Favorites response contains only a recipe summary. It is useful for list
// cards, but it must never be rendered as full Recipe Detail data: doing so can
// seed servings to 1 and briefly expose empty ingredients/steps before GET
// /recipes/:id finishes. Full PublicRecipe payloads always carry both arrays.
export function hasRecipeDetailData(recipe) {
  return (
    !!recipe &&
    Array.isArray(recipe.ingredients) &&
    Array.isArray(recipe.instructions) &&
    Array.isArray(recipe.steps)
  );
}

// Structured quantity scaling: only when `quantity` is a finite number.
// scaledQuantity = quantity * (selectedServings / baseServings). No unit math.
export function scaleQuantity(quantity, selectedServings, baseServings) {
  if (quantity == null || !Number.isFinite(quantity)) return null;
  if (!Number.isFinite(baseServings) || baseServings <= 0) return quantity;
  if (!Number.isFinite(selectedServings) || selectedServings <= 0) return quantity;
  return quantity * (selectedServings / baseServings);
}

export function formatQuantity(value) {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  // Trim floating-point noise from scaling; keep up to 3 decimals.
  return String(Math.round(value * 1000) / 1000);
}

// Render familiar fractions when the value is within 0.005 of one (so rounded
// API values like 0.33/0.67 read as 1/3, 2/3). Otherwise keep the shared
// formatter's decimal display. Presentation-only: stored and scaled numbers
// stay numeric.
export function formatFriendlyQuantity(value) {
  const formatted = formatQuantity(value);
  if (!formatted) return formatted;
  const whole = Math.floor(value);
  const fraction = value - whole;
  const tolerance = 0.005;
  if (fraction <= tolerance || 1 - fraction <= tolerance) return formatted;

  const supportedDenominators = [2, 3, 4, 5, 6, 8];
  let closest = null;
  for (const denominator of supportedDenominators) {
    for (let numerator = 1; numerator < denominator; numerator += 1) {
      const difference = Math.abs(fraction - numerator / denominator);
      if (!closest || difference < closest.difference) {
        closest = { numerator, denominator, difference };
      }
    }
  }

  if (!closest || closest.difference > tolerance) return formatted;
  const fractionText = `${closest.numerator}/${closest.denominator}`;
  return whole > 0 ? `${whole} ${fractionText}` : fractionText;
}

// The primary display line for one structured ingredient usage entry:
//   unit "toTaste"  -> "Black Pepper — to taste"   (quantity is always null)
//   measurable      -> "1 kg Chicken"
//   null ingredient -> null  (caller skips the row — never fabricate a name)
export function ingredientPrimaryLine(entry, opts = {}) {
  if (!entry || !entry.ingredient || !entry.ingredient.name) return null;
  const name = entry.ingredient.name;

  if (entry.unit === 'toTaste') {
    return `${name} — to taste`;
  }

  const hasScale = opts.selectedServings != null && opts.baseServings != null;
  const quantity = hasScale
    ? scaleQuantity(entry.quantity, opts.selectedServings, opts.baseServings)
    : entry.quantity;
  const qty = formatQuantity(quantity);
  const unit = entry.unit ? unitLabel(entry.unit) : '';
  const head = [qty, unit].filter(Boolean).join(' ');
  return head ? `${head} ${name}` : name;
}

// Full display text including the optional note and an optional marker.
// Parentheses for the note (reads cleanly even after the "— to taste" suffix);
// a middle-dot suffix for optional entries.
export function ingredientDisplayText(entry, opts = {}) {
  const base = ingredientPrimaryLine(entry, opts);
  if (!base) return null;
  let text = base;
  if (entry.note) text += ` (${entry.note})`;
  if (entry.optional) text += ' · optional';
  return text;
}

// Plain ingredient names for the (still local) shopping list — no amounts, no
// string parser run against structured data.
export function ingredientNames(recipe) {
  return ((recipe && recipe.ingredients) || [])
    .map((entry) => entry && entry.ingredient && entry.ingredient.name)
    .filter(Boolean);
}

// CookMode view adapter. Prefer the public API's structured, contiguous steps;
// fall back to the persisted instruction strings exposed by older API payloads.
// Neither path invents titles, durations, or another source of recipe data.
export function cookModeSteps(recipe) {
  const structured = Array.isArray(recipe && recipe.steps) ? [...recipe.steps] : [];
  structured.sort((a, b) => Number(a && a.order) - Number(b && b.order));

  const hasValidStructuredSteps =
    structured.length > 0 &&
    structured.every(
      (step, index) =>
        step &&
        Number.isInteger(step.order) &&
        step.order === index + 1 &&
        typeof step.text === 'string' &&
        step.text.trim().length > 0
    );

  if (hasValidStructuredSteps) {
    return structured.map((step) => ({ order: step.order, text: step.text }));
  }

  return (Array.isArray(recipe && recipe.instructions) ? recipe.instructions : [])
    .filter((text) => typeof text === 'string' && text.trim().length > 0)
    .map((text, index) => ({ order: index + 1, text }));
}

// Builds the teammate-style two-column prep checklist from real structured
// ingredient usage. The fallback strings preserve the existing route contract
// for compatibility. Scaling is display-only and never mutates the recipe.
export function cookModeIngredientChecklist(recipe, selectedServings, fallbackLines = [], selectedEntries = null) {
  return cookModeIngredientUsages(recipe, selectedServings, fallbackLines, selectedEntries)
    .map(({ name, qty }) => ({ name, qty }));
}

// Identity follows the authored usage index, before invalid rows are filtered.
// Canonical ingredient identity alone cannot distinguish repeated usages.
export function cookModeIngredientUsages(recipe, selectedServings, fallbackLines = [], selectedEntries = null, spiceLevel = null) {
  const entries = Array.isArray(selectedEntries) ? selectedEntries
    : Array.isArray(recipe && recipe.ingredients) ? recipe.ingredients : [];
  const baseServings = Number(recipe && recipe.servings);
  const displayServings = Number(selectedServings);

  const structured = entries
    .map((entry, usageIndex) => {
      if (!entry || !entry.ingredient || !entry.ingredient.name) return null;

      let name = entry.ingredient.name;
      if (entry.note) name += ` (${entry.note})`;
      if (entry.optional) name += ' · optional';

      let qty = '';
      let amount = null;
      if (entry.unit === 'toTaste') {
        qty = 'To taste';
      } else {
        const quantity = scaleQuantity(entry.quantity, displayServings, baseServings);
        amount = quantity;
        qty = [formatFriendlyQuantity(quantity), entry.unit ? unitLabel(entry.unit) : '']
          .filter(Boolean)
          .join(' ');
      }

      return {
        name,
        qty,
        // Numeric scaled amount + canonical unit, so a catalog swap ratio can
        // be applied without parsing the display string.
        quantity: Number.isFinite(amount) ? amount : null,
        unit: typeof entry.unit === 'string' ? entry.unit : null,
        ingredientId: typeof entry.ingredient.id === 'string' ? entry.ingredient.id.trim() : null,
        optional: entry.optional === true,
        usageKey: JSON.stringify([recipe?.id ?? null, recipe?.updatedAt ?? null, spiceLevel, usageIndex]),
      };
    })
    .filter(Boolean);

  if (structured.length > 0
    || (Array.isArray(selectedEntries) && recipe?.cooking?.defaultSpiceLevel != null)) return structured;

  return (Array.isArray(fallbackLines) ? fallbackLines : [])
    .filter((line) => typeof line === 'string' && line.trim().length > 0)
    .map((line, index) => ({
      name: line,
      qty: '',
      ingredientId: null,
      usageKey: JSON.stringify([recipe?.id ?? null, recipe?.updatedAt ?? null, spiceLevel, `legacy:${index}`]),
    }));
}

export function clampCookStepIndex(index, stepCount) {
  const count = Number.isInteger(stepCount) && stepCount > 0 ? stepCount : 0;
  if (count === 0) return 0;
  const candidate = Number.isFinite(index) ? Math.trunc(index) : 0;
  return Math.min(Math.max(candidate, 0), count - 1);
}
