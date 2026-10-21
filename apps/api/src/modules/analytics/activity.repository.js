const mongoose = require('mongoose');
const Recipe = require('../recipes/recipe.model');
const Favorite = require('../favorites/favorite.model');
const CookHistory = require('../cook-history/cook-history.model');

const OPTIONS = Object.freeze({ maxTimeMS: 5000, allowDiskUse: false });
const TIME_ZONE = 'Asia/Manila';
const MIN_FAVORITES = 20;
const MAX_RECIPES = 20;

// Timestamp field and counting rule for each daily series.
const SERIES = Object.freeze({
  firstPublications: { Model: Recipe, field: 'publishedAt', distinct: null },
  favoriteAdds: { Model: Favorite, field: 'createdAt', distinct: null },
  // Distinct accounts per day, so repeated or duplicate Finish requests never inflate the count.
  cookFinishAccountDays: { Model: CookHistory, field: 'completedAt', distinct: '$userId' },
});

async function dailyCounts(kind, from, to) {
  const { Model, field, distinct } = SERIES[kind];
  const dayKey = { $dateToString: { format: '%Y-%m-%d', date: `$${field}`, timezone: TIME_ZONE } };
  const pipeline = [
    { $match: { [field]: { $gte: from, $lt: to } } },
    // Keep the bounded range first for index eligibility; then make sure the field is a real Date.
    { $match: { $expr: { $eq: [{ $type: `$${field}` }, 'date'] } } },
    { $group: distinct
      ? { _id: dayKey, users: { $addToSet: distinct } }
      : { _id: dayKey, count: { $sum: 1 } } },
  ];
  if (distinct) pipeline.push({ $project: { count: { $size: '$users' } } });
  const rows = await Model.aggregate(pipeline).option(OPTIONS);
  return rows.length ? rows : null;
}

// Recipes with at least MIN_FAVORITES favorite adds in the window, busiest first.
async function favoriteDaily(from, to) {
  const rows = await Favorite.aggregate([
    { $match: { createdAt: { $gte: from, $lt: to } } },
    { $match: { $expr: { $eq: [{ $type: '$createdAt' }, 'date'] } } },
    { $group: {
      _id: { recipeId: '$recipeId', day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: TIME_ZONE } } },
      n: { $sum: 1 },
    } },
    { $group: { _id: '$_id.recipeId', total: { $sum: '$n' }, days: { $push: { d: '$_id.day', n: '$n' } } } },
    { $match: { total: { $gte: MIN_FAVORITES } } },
    { $sort: { total: -1, _id: 1 } },
    { $limit: MAX_RECIPES * 2 }, // headroom: some may be archived or drafts and are dropped later
  ]).option(OPTIONS);
  return rows.map((row) => ({ ...row, _id: String(row._id) }));
}

// Only active, published recipes are shown (legacy rows without publicationStatus count as published).
async function activeRecipeTitles(ids) {
  const rows = await Recipe.find({
    _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) },
    isActive: true,
    $or: [{ publicationStatus: 'published' }, { publicationStatus: { $exists: false } }],
  }).select('title').lean().maxTimeMS(OPTIONS.maxTimeMS);
  return new Map(rows.map((row) => [String(row._id), row.title]));
}

module.exports = { dailyCounts, favoriteDaily, activeRecipeTitles, MIN_FAVORITES, MAX_RECIPES };
