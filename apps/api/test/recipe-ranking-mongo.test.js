process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Recipe = require('../src/modules/recipes/recipe.model');
const Review = require('../src/modules/reviews/review.model');
const Ingredient = require('../src/modules/ingredients/ingredient.model');
const recipeService = require('../src/modules/recipes/recipe.service');
const {
  assertCommandTarget,
  migrateRecipeRankingIndex,
} = require('../scripts/migrate-recipe-ranking-index');

const uri = process.env.RECIPE_RANKING_MONGO_URI;
const silentLogger = { log() {} };

function reviewRows(recipeId, ratings) {
  return ratings.map((rating) => ({
    _id: new mongoose.Types.ObjectId(),
    userId: new mongoose.Types.ObjectId(),
    recipeId,
    rating,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
}

test('isolated Mongo proves physical text index, relevance, raw Top Rated order, and live Review reflection', {
  skip: !uri,
  timeout: 60000,
}, async () => {
  assertCommandTarget(uri, { apply: true });
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });

  const ingredientId = new mongoose.Types.ObjectId();
  const ids = [0, 1, 2, 3, 4, 5].map(() => new mongoose.Types.ObjectId());
  const now = new Date();
  const base = {
    description: 'A complete ranked recipe description.',
    difficulty: 'easy',
    prepTimeMinutes: 10,
    cookTimeMinutes: 20,
    servings: 4,
    ingredients: [{ ingredientId, quantity: 1, unit: 'piece', optional: false }],
    instructions: ['Cook until ready.'],
    dietaryTags: [],
    imageUrlIsPublicHttps: false,
    isActive: true,
    publicationStatus: 'published',
    createdAt: now,
    updatedAt: now,
  };
  const missingDerived = {
    ...base,
    _id: ids[5],
    title: 'Eligibility Probe Missing',
    imageUrl: 'https://example.com/missing.jpg',
  };
  delete missingDerived.imageUrlIsPublicHttps;

  try {
    const applied = await migrateRecipeRankingIndex({ collection: Recipe.collection, apply: true, logger: silentLogger });
    const repeated = await migrateRecipeRankingIndex({ collection: Recipe.collection, apply: true, logger: silentLogger });
    assert.equal(applied.exact, true);
    assert.equal(repeated.created, 0);
    await Ingredient.collection.insertOne({
      _id: ingredientId,
      name: `Rank1 ingredient ${ingredientId}`,
      slug: `rank1-${ingredientId}`,
      category: 'other',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    await Recipe.collection.insertMany([
      { ...base, _id: ids[0], title: 'Sinigang Feast', description: 'A bright broth.' },
      { ...base, _id: ids[1], title: 'Broth Supper', description: 'A Sinigang feast for everyone.' },
      { ...base, _id: ids[2], title: 'Rated Newcomer' },
      {
        ...base,
        _id: ids[3],
        title: 'Eligibility Probe Valid',
        imageUrl: 'https://example.com/valid.jpg',
        imageUrlIsPublicHttps: true,
      },
      {
        ...base,
        _id: ids[4],
        title: 'Eligibility Probe Private',
        imageUrl: 'https://2130706433/private.jpg',
        imageUrlIsPublicHttps: false,
      },
      missingDerived,
    ]);
    await Review.collection.insertMany([
      ...reviewRows(ids[0], [5, 5, 5, 5, 5, 4, 4, 4, 4, 4]),
      ...reviewRows(ids[1], [5, 5, 5, 5, 5, 5, 5, 4, 4, 3, 3]),
    ]);

    const relevance = await recipeService.listRecipes({
      search: 'sinigang feast', ingredientId: String(ingredientId), status: 'active', page: 1, limit: 20,
      sort: 'relevance', isAdmin: false,
    });
    assert.deepEqual(relevance.items.map((recipe) => String(recipe._id)).slice(0, 2), [String(ids[0]), String(ids[1])]);

    const eligibility = await recipeService.listRecipes({
      search: 'Eligibility Probe', ingredientId: String(ingredientId), status: 'active', page: 1, limit: 20,
      sort: 'titleAsc', isAdmin: false,
    });
    assert.equal(eligibility.total, 1);
    assert.deepEqual(eligibility.items.map((recipe) => String(recipe._id)), [String(ids[3])]);

    const topRated = await recipeService.listRecipes({
      ingredientId: String(ingredientId), status: 'active', page: 1, limit: 20, sort: 'topRated', isAdmin: false,
    });
    const proofItems = topRated.items.filter((recipe) => ids.some((id) => id.equals(recipe._id)));
    assert.deepEqual(proofItems.slice(0, 2).map((recipe) => String(recipe._id)), [String(ids[0]), String(ids[1])]);
    assert.equal(proofItems[0]._ratingSummary.averageRating, 4.5);
    assert.equal(proofItems[1]._ratingSummary.averageRating, 4.5);
    assert.ok(proofItems[0]._ratingSummary.ratingCount < proofItems[1]._ratingSummary.ratingCount);

    const newcomerReview = reviewRows(ids[2], [5])[0];
    await Review.collection.insertOne(newcomerReview);
    let reflected = await recipeService.listRecipes({
      ingredientId: String(ingredientId), status: 'active', page: 1, limit: 20, sort: 'topRated', isAdmin: false,
    });
    assert.ok(reflected.items.some((recipe) => String(recipe._id) === String(ids[2])));

    await Review.collection.updateOne({ _id: newcomerReview._id }, { $set: { rating: 1 } });
    reflected = await recipeService.listRecipes({
      ingredientId: String(ingredientId), status: 'active', page: 1, limit: 20, sort: 'topRated', isAdmin: false,
    });
    assert.equal(reflected.items.find((recipe) => String(recipe._id) === String(ids[2]))._ratingSummary.averageRating, 1);

    await Review.collection.deleteOne({ _id: newcomerReview._id });
    reflected = await recipeService.listRecipes({
      ingredientId: String(ingredientId), status: 'active', page: 1, limit: 20, sort: 'topRated', isAdmin: false,
    });
    assert.equal(reflected.items.some((recipe) => String(recipe._id) === String(ids[2])), false);
  } finally {
    await Review.collection.deleteMany({ recipeId: { $in: ids } });
    await Recipe.collection.deleteMany({ _id: { $in: ids } });
    await Ingredient.collection.deleteOne({ _id: ingredientId });
    await mongoose.disconnect();
  }
});
