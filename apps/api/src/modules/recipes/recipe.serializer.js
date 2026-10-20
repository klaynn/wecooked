// Only ever exposes id/name from a populated Ingredient sub-document —
// never isActive or any other internal Ingredient field.
function toIngredientSummary(ingredient) {
  if (!ingredient) {
    return null;
  }
  return {
    id: String(ingredient._id),
    name: ingredient.name,
  };
}

function toPublicRecipeIngredient(entry) {
  return {
    ingredient: toIngredientSummary(entry.ingredientId),
    quantity: entry.quantity ?? null,
    unit: entry.unit,
    note: entry.note ?? null,
    optional: entry.optional ?? false,
  };
}

function toPublicCooking(cooking) {
  if (cooking == null) return null;
  return {
    schemaVersion: 1,
    defaultSpiceLevel: cooking.defaultSpiceLevel ?? null,
    spiceAlternatives: (cooking.spiceAlternatives || []).map((alternative) => ({
      spiceLevel: alternative.spiceLevel,
      ingredients: alternative.ingredients.map(toPublicRecipeIngredient),
    })),
    stepTimers: (cooking.stepTimers || []).map((timer) => ({
      stepOrder: timer.stepOrder,
      servings: timer.servings,
      spiceLevel: timer.spiceLevel ?? null,
      durationSeconds: timer.durationSeconds,
    })),
  };
}

function toStaffCooking(cooking) {
  if (cooking == null) return null;
  return {
    schemaVersion: 1,
    defaultSpiceLevel: cooking.defaultSpiceLevel ?? null,
    spiceAlternatives: (cooking.spiceAlternatives || []).map((alternative) => ({
      spiceLevel: alternative.spiceLevel,
      ingredients: alternative.ingredients.map((entry) => ({
        ingredientId: entry.ingredientId == null ? null : String(entry.ingredientId._id || entry.ingredientId),
        quantity: entry.quantity ?? null,
        unit: entry.unit,
        note: entry.note ?? null,
        optional: entry.optional ?? false,
      })),
    })),
    stepTimers: (cooking.stepTimers || []).map((timer) => ({
      stepOrder: timer.stepOrder,
      servings: timer.servings,
      spiceLevel: timer.spiceLevel ?? null,
      durationSeconds: timer.durationSeconds,
    })),
  };
}

// Derived structured cooking steps. Mongo persists `instructions: string[]`
// as the source of truth (see docs/architecture/recipes.md); `steps` is a
// deterministic 1-based view of that same array, given to later
// RecipeDetail / CookMode work without any storage change. A legacy recipe
// with plain string instructions produces valid `steps` unchanged.
function toStructuredSteps(instructions) {
  return (Array.isArray(instructions) ? instructions : []).map((text, index) => ({
    order: index + 1,
    text,
  }));
}

const NUTRITION_KEYS = Object.freeze([
  'schemaVersion',
  'basis',
  'caloriesKcal',
  'proteinGrams',
  'carbohydrateGrams',
  'fatGrams',
  'sugarGrams',
  'fiberGrams',
]);
const NUTRIENT_KEYS = NUTRITION_KEYS.slice(2);

function malformedNutritionError() {
  const error = new Error('Stored Recipe nutrition is malformed.');
  error.code = 'RECIPE_NUTRITION_MALFORMED';
  return error;
}

function toPublicNutrition(value) {
  if (value === undefined || value === null) return null;
  const nutrition = typeof value.toObject === 'function' ? value.toObject() : value;
  if (!nutrition || typeof nutrition !== 'object' || Array.isArray(nutrition)) {
    throw malformedNutritionError();
  }
  const keys = Object.keys(nutrition).sort();
  if (keys.length !== NUTRITION_KEYS.length || keys.some((key, index) => key !== [...NUTRITION_KEYS].sort()[index])) {
    throw malformedNutritionError();
  }
  if (nutrition.schemaVersion !== 1 || nutrition.basis !== 'perServing') {
    throw malformedNutritionError();
  }
  if (NUTRIENT_KEYS.some((key) => (
    typeof nutrition[key] !== 'number' || !Number.isFinite(nutrition[key]) || nutrition[key] < 0
  ))) {
    throw malformedNutritionError();
  }
  return {
    schemaVersion: 1,
    basis: 'perServing',
    caloriesKcal: nutrition.caloriesKcal,
    proteinGrams: nutrition.proteinGrams,
    carbohydrateGrams: nutrition.carbohydrateGrams,
    fatGrams: nutrition.fatGrams,
    sugarGrams: nutrition.sugarGrams,
    fiberGrams: nutrition.fiberGrams,
  };
}

function toStaffNutritionSource(provenance) {
  if (!provenance) return null;
  const source = {
    kind: provenance.sourceKind,
    label: provenance.sourceLabel,
  };
  if (provenance.sourceUrl) source.url = provenance.sourceUrl;
  return source;
}

// Maps a Recipe document to the public API representation, field-by-field
// rather than spreading the document, so __v, a legacy physical `cuisine`
// property, and any other internal field is never leaked. `cuisine` is
// retired from the target contract (M3) — old documents may still carry it
// in Mongo but it is never read here.
function toPublicRecipe(recipe, { includeRatingSummary = false, includeCooking = false } = {}) {
  const serialized = {
    id: String(recipe._id),
    title: recipe.title,
    description: recipe.description,
    region: recipe.region ?? null,
    category: recipe.category ?? null,
    difficulty: recipe.difficulty,
    prepTimeMinutes: recipe.prepTimeMinutes,
    cookTimeMinutes: recipe.cookTimeMinutes,
    servings: recipe.servings,
    nutrition: toPublicNutrition(recipe.nutrition),
    ingredients: (recipe.ingredients || []).map(toPublicRecipeIngredient),
    instructions: recipe.instructions || [],
    steps: toStructuredSteps(recipe.instructions || []),
    dietaryTags: recipe.dietaryTags ?? [],
    imageUrl: recipe.imageUrl ?? null,
    isActive: recipe.isActive,
    createdAt: recipe.createdAt,
    updatedAt: recipe.updatedAt,
  };
  if (includeCooking) serialized.cooking = toPublicCooking(recipe.cooking);
  if (includeRatingSummary) {
    serialized.ratingSummary = {
      averageRating: recipe._ratingSummary.averageRating,
      ratingCount: recipe._ratingSummary.ratingCount,
    };
  }
  return serialized;
}

function actorId(value) {
  if (!value) return null;
  return String(value._id || value);
}

function toReview(review) {
  if (!review) return null;
  return {
    status: review.status,
    submittedAt: review.submittedAt ?? null,
    submittedBy: actorId(review.submittedBy),
    reviewedAt: review.reviewedAt ?? null,
    reviewedBy: actorId(review.reviewedBy),
    rejectionReason: review.rejectionReason ?? null,
  };
}

// Admin review queue row: enough to choose what to open, never the full recipe.
function toReviewQueueItem(recipe) {
  const submitter = recipe.review?.submittedBy;
  return {
    id: String(recipe._id),
    title: recipe.title,
    region: recipe.region ?? null,
    category: recipe.category ?? null,
    imageUrl: recipe.imageUrl ?? null,
    updatedAt: recipe.updatedAt,
    submittedAt: recipe.review?.submittedAt ?? null,
    submittedBy: submitter ? { id: String(submitter._id || submitter), name: submitter.name ?? null } : null,
  };
}

// Staff-only representation. Normal consumer responses continue to use
// toPublicRecipe and therefore never expose actor attribution.
function toStaffRecipe(recipe, options) {
  return {
    ...toPublicRecipe(recipe, options),
    ...(options?.includeCooking ? { cooking: toStaffCooking(recipe.cooking) } : {}),
    ...(options?.includeSpiceAutomation ? { spiceAutomation: recipe.spiceAutomation == null ? null : {
      schemaVersion: recipe.spiceAutomation.schemaVersion,
      heatUsages: (recipe.spiceAutomation.heatUsages || []).map((entry) => ({
        usageIndex: entry.usageIndex,
        ingredientId: String(entry.ingredientId?._id || entry.ingredientId),
      })),
    } } : {}),
    publicationStatus: recipe.publicationStatus === undefined ? 'published' : recipe.publicationStatus,
    createdBy: actorId(recipe.createdBy),
    updatedBy: actorId(recipe.updatedBy),
    publishedBy: actorId(recipe.publishedBy),
    publishedAt: recipe.publishedAt ?? null,
    review: toReview(recipe.review),
    nutritionSource: recipe.nutrition == null ? null : toStaffNutritionSource(recipe.nutritionProvenance),
    servingTimePolicy: recipe.servingTimePolicy == null ? null : {
      schemaVersion: recipe.servingTimePolicy.schemaVersion,
      mode: recipe.servingTimePolicy.mode,
      ...(recipe.servingTimePolicy.mode === 'reviewed_batch' ? {
        servingsPerBatch: recipe.servingTimePolicy.servingsPerBatch,
        minutesPerBatch: recipe.servingTimePolicy.minutesPerBatch,
      } : {}),
    },
  };
}

function toDuplicateCandidateRecipe(recipe) {
  const legacy = recipe.publicationStatus == null;
  return {
    id: String(recipe._id || recipe.id),
    title: recipe.title,
    publicationStatus: legacy ? 'published' : recipe.publicationStatus,
    publicationStatusSource: legacy ? 'legacy' : 'explicit',
    isActive: recipe.isActive !== false,
    updatedAt: recipe.updatedAt,
  };
}

module.exports = {
  toServingTimeEstimate,
  toPublicRecipe,
  toStaffRecipe,
  toReviewQueueItem,
  toStructuredSteps,
  toDuplicateCandidateRecipe,
  toPublicNutrition,
};

function toServingTimeEstimate(value) {
  const fields = ['schemaVersion','policyVersion','recipeId','recipeUpdatedAt','baseServings','selectedServings','source','isEstimated','reason','prepTimeMinutes','cookTimeMinutes','totalTimeMinutes','capacityCaveat'];
  return Object.fromEntries(fields.map((key) => [key, value[key]]));
}
