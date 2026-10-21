const { toPublicRecipe } = require('../recipes/recipe.serializer');
const { toPublicSubstitution } = require('../substitutions/substitution.serializer');

// Guest-facing shapes are built field by field from the consumer serializers'
// output. Nothing is spread from a document, so a field added to a model later
// stays private to guests until it is listed here on purpose.

function toRatingSummary(recipe) {
  const summary = recipe._ratingSummary;
  if (!summary) return null;
  return { averageRating: summary.averageRating, ratingCount: summary.ratingCount };
}

/** A recipe card for lists: enough to choose what to open. */
function toPublicRecipeCard(recipe) {
  const full = toPublicRecipe(recipe);
  return {
    id: full.id,
    title: full.title,
    description: full.description,
    region: full.region,
    category: full.category,
    difficulty: full.difficulty,
    prepTimeMinutes: full.prepTimeMinutes,
    cookTimeMinutes: full.cookTimeMinutes,
    servings: full.servings,
    dietaryTags: full.dietaryTags,
    imageUrl: full.imageUrl,
    ratingSummary: toRatingSummary(recipe),
  };
}

/**
 * Full read-only recipe. Deliberately omits `cooking` (spice alternatives and
 * step timers belong to Cook Mode, which records history and needs an account)
 * and the record timestamps.
 */
function toPublicRecipeDetail(recipe) {
  const full = toPublicRecipe(recipe);
  return {
    id: full.id,
    title: full.title,
    description: full.description,
    region: full.region,
    category: full.category,
    difficulty: full.difficulty,
    prepTimeMinutes: full.prepTimeMinutes,
    cookTimeMinutes: full.cookTimeMinutes,
    servings: full.servings,
    nutrition: full.nutrition,
    ingredients: full.ingredients,
    instructions: full.instructions,
    steps: full.steps,
    dietaryTags: full.dietaryTags,
    imageUrl: full.imageUrl,
    ratingSummary: toRatingSummary(recipe),
  };
}

function toPublicSubstitutionEntry(substitution) {
  const full = toPublicSubstitution(substitution);
  return {
    id: full.id,
    sourceIngredient: full.sourceIngredient,
    substituteIngredient: full.substituteIngredient,
    ratio: full.ratio,
    contexts: full.contexts,
    notes: full.notes,
  };
}

module.exports = { toPublicRecipeCard, toPublicRecipeDetail, toPublicSubstitutionEntry };
