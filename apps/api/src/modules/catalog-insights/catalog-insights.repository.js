const Ingredient = require('../ingredients/ingredient.model');
const Substitution = require('../substitutions/substitution.model');
const Recipe = require('../recipes/recipe.model');
const LookupMiss = require('./lookup-miss.model');

const isPublished = { $and: [{ $eq: ['$isActive', true] }, { $eq: [{ $ifNull: ['$publicationStatus', 'published'] }, 'published'] }] };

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

// $group adds _id; the API response is an allowlist, so drop it.
const withoutId = (row) => { if (!row) return null; const { _id, ...rest } = row; return rest; };
const when = (condition) => ({ $sum: { $cond: [condition, 1, 0] } });

// Active recipes are split by lifecycle: published (legacy rows without publicationStatus count as
// published), in-progress drafts, waiting for admin review, and sent back. Inactive rows are archived.
async function recipeCounts() {
  const active = { $eq: ['$isActive', true] };
  const draft = { $and: [active, { $eq: ['$publicationStatus', 'draft'] }] };
  const reviewStatus = '$review.status';
  const [row] = await Recipe.aggregate([{ $group: {
    _id: null,
    published: when(isPublished),
    draft: when({ $and: [draft, { $not: [{ $in: [reviewStatus, ['pending', 'rejected']] }] }] }),
    pendingReview: when({ $and: [draft, { $eq: [reviewStatus, 'pending'] }] }),
    sentBack: when({ $and: [draft, { $eq: [reviewStatus, 'rejected'] }] }),
    archived: when({ $ne: ['$isActive', true] }),
    oldestPendingSubmittedAt: { $min: { $cond: [{ $and: [draft, { $eq: [reviewStatus, 'pending'] }] }, '$review.submittedAt', null] } },
  } }]).option(OPTIONS);
  return withoutId(row) || { published: 0, draft: 0, pendingReview: 0, sentBack: 0, archived: 0, oldestPendingSubmittedAt: null };
}

async function ingredientCounts() {
  const [row] = await Ingredient.aggregate([{ $group: {
    _id: null,
    active: when({ $eq: ['$isActive', true] }),
    inactive: when({ $ne: ['$isActive', true] }),
    activeWithoutAliases: when({ $and: [{ $eq: ['$isActive', true] }, { $eq: [{ $size: { $ifNull: ['$aliases', []] } }, 0] }] }),
  } }]).option(OPTIONS);
  return withoutId(row) || { active: 0, inactive: 0, activeWithoutAliases: 0 };
}

async function substitutionCounts() {
  const [row] = await Substitution.aggregate([{ $group: {
    _id: null, active: when({ $eq: ['$isActive', true] }), inactive: when({ $ne: ['$isActive', true] }),
  } }]).option(OPTIONS);
  return withoutId(row) || { active: 0, inactive: 0 };
}

// Active ingredients that are the source of at least one active substitution.
async function ingredientsWithSubstitute() {
  const covered = await Substitution.distinct('sourceIngredientId', { isActive: true }).maxTimeMS(OPTIONS.maxTimeMS);
  return Ingredient.countDocuments({ isActive: true, _id: { $in: covered } }).maxTimeMS(OPTIONS.maxTimeMS);
}

async function createdSince(since) {
  const filter = { createdAt: { $gte: since } };
  const [recipes, ingredients, substitutions] = await Promise.all([
    Recipe.countDocuments(filter).maxTimeMS(OPTIONS.maxTimeMS),
    Ingredient.countDocuments(filter).maxTimeMS(OPTIONS.maxTimeMS),
    Substitution.countDocuments(filter).maxTimeMS(OPTIONS.maxTimeMS),
  ]);
  return { recipes, ingredients, substitutions };
}

const CREATED_MODELS = { recipes: Recipe, ingredients: Ingredient, substitutions: Substitution };

// Records created per Manila day in [from, to); null when there are none.
async function createdByDay(kind, from, to) {
  const rows = await CREATED_MODELS[kind].aggregate([
    { $match: { createdAt: { $gte: from, $lt: to } } },
    { $match: { $expr: { $eq: [{ $type: '$createdAt' }, 'date'] } } },
    { $group: {
      _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Manila' } },
      count: { $sum: 1 },
    } },
  ]).option(OPTIONS);
  return rows.length ? rows : null;
}

module.exports = {
  coveredSourceIds, activeIngredients, publishedRecipeUsage, missCounts,
  recipeCounts, ingredientCounts, substitutionCounts, ingredientsWithSubstitute, createdSince, createdByDay,
};
