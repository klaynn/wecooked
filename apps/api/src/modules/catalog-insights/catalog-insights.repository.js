const Ingredient = require('../ingredients/ingredient.model');
const Substitution = require('../substitutions/substitution.model');
const Recipe = require('../recipes/recipe.model');
const LookupMiss = require('./lookup-miss.model');

const OPTIONS = Object.freeze({ maxTimeMS: 5000, allowDiskUse: false });

async function coveredSourceIds() {
  const ids = await Substitution.distinct('sourceIngredientId', { isActive: true }).maxTimeMS(OPTIONS.maxTimeMS);
  return new Set(ids.map(String));
}

function activeIngredients() {
  return Ingredient.find({ isActive: true }).select('name category').lean().maxTimeMS(OPTIONS.maxTimeMS);
}

// Recipes without publicationStatus are legacy-complete and count as published
// (same compatibility rule as the recipe service).
async function publishedRecipeUsage() {
  const rows = await Recipe.aggregate([
    { $match: {
      isActive: true,
      $or: [{ publicationStatus: 'published' }, { publicationStatus: { $exists: false } }],
    } },
    { $project: { ids: { $setUnion: [[], { $ifNull: ['$ingredients.ingredientId', []] }] } } },
    { $unwind: '$ids' },
    { $group: { _id: '$ids', count: { $sum: 1 } } },
  ]).option(OPTIONS);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

async function missCounts(sinceDay) {
  const rows = await LookupMiss.aggregate([
    { $match: { day: { $gte: sinceDay } } },
    { $group: { _id: '$ingredientId', misses: { $sum: '$missCount' } } },
  ]).option(OPTIONS);
  return new Map(rows.map((row) => [String(row._id), row.misses]));
}

module.exports = { coveredSourceIds, activeIngredients, publishedRecipeUsage, missCounts };
