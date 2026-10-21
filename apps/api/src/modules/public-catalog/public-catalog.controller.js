const recipeService = require('../recipes/recipe.service');
const substitutionService = require('../substitutions/substitution.service');
const { asyncHandler } = require('../../shared/http/async-handler');
const { sendSuccess } = require('../../shared/http/response');
const {
  toPublicRecipeCard,
  toPublicRecipeDetail,
  toPublicSubstitutionEntry,
} = require('./public-catalog.serializer');

const PUBLIC_CACHE_SECONDS = 60;
const OVERVIEW_FEATURED_COUNT = 6;

function toPagination({ page, limit, total }) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

// The guest overview is identical for every caller, so one short-lived copy
// serves a burst of anonymous opens instead of three database reads each.
let overviewCache = null;

function resetOverviewCache() {
  overviewCache = null;
}

async function buildOverview() {
  // isAdmin is never true here: the guest surface cannot reach inactive,
  // draft, pending-review or archived recipes by construction.
  const consumer = { status: 'active', isAdmin: false, page: 1 };
  const [featured, newest, substitutions] = await Promise.all([
    recipeService.listRecipes({ ...consumer, sort: 'topRated', limit: OVERVIEW_FEATURED_COUNT }),
    recipeService.listRecipes({ ...consumer, sort: 'newest', limit: OVERVIEW_FEATURED_COUNT }),
    substitutionService.listSubstitutions({
      status: 'active', isAdmin: false, page: 1, limit: 1, sort: 'newest',
    }),
  ]);
  return {
    counts: { recipes: featured.total, substitutions: substitutions.total },
    featured: featured.items.map(toPublicRecipeCard),
    newest: newest.items.map(toPublicRecipeCard),
  };
}

function setPublicCache(req, res) {
  // A bodyless 304 would hand a native client nothing to render, so replayed
  // validators are discarded (same policy as the signed-in recipe list).
  delete req.headers['if-none-match'];
  delete req.headers['if-modified-since'];
  res.set('Cache-Control', `public, max-age=${PUBLIC_CACHE_SECONDS}`);
}

const getOverview = asyncHandler(async (req, res) => {
  setPublicCache(req, res);
  const now = Date.now();
  if (!overviewCache || overviewCache.expiresAt <= now) {
    overviewCache = {
      expiresAt: now + PUBLIC_CACHE_SECONDS * 1000,
      value: await buildOverview(),
    };
  }
  sendSuccess(res, { overview: overviewCache.value });
});

const listRecipes = asyncHandler(async (req, res) => {
  setPublicCache(req, res);
  const { search, region, category, difficulty, dietaryTag, sort, page, limit } = req.validated.query;
  const { items, total } = await recipeService.listRecipes({
    search, region, category, difficulty, dietaryTag, sort, page, limit,
    status: 'active',
    isAdmin: false,
  });
  sendSuccess(res, {
    recipes: items.map(toPublicRecipeCard),
    pagination: toPagination({ page, limit, total }),
  });
});

const getRecipe = asyncHandler(async (req, res) => {
  setPublicCache(req, res);
  const recipe = await recipeService.getRecipeById(req.params.recipeId, { isAdmin: false });
  sendSuccess(res, { recipe: toPublicRecipeDetail(recipe) });
});

const listSubstitutions = asyncHandler(async (req, res) => {
  setPublicCache(req, res);
  const { sourceIngredientId, page, limit } = req.validated.query;
  const { items, total } = await substitutionService.listSubstitutions({
    sourceIngredientId, page, limit,
    status: 'active',
    sort: 'newest',
    isAdmin: false,
  });
  sendSuccess(res, {
    substitutions: items.map(toPublicSubstitutionEntry),
    pagination: toPagination({ page, limit, total }),
  });
});

module.exports = { getOverview, listRecipes, getRecipe, listSubstitutions, resetOverviewCache };
