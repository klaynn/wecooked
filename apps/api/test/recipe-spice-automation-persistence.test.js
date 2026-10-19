process.env.NODE_ENV = 'test';
process.env.PORT = '4027';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const users = require('../src/modules/users/user.repository');
const sessions = require('../src/modules/sessions/session.repository');
const recipes = require('../src/modules/recipes/recipe.repository');
const ingredients = require('../src/modules/ingredients/ingredient.service');
const { signAccessToken } = require('../src/shared/security/access-token');
const { toPublicRecipe, toStaffRecipe } = require('../src/modules/recipes/recipe.serializer');
const { updateRecipeSchema, spiceAutomationSchema } = require('../src/modules/recipes/recipe.validation');

const userService = require('../src/modules/users/user.service');
const app = createApp();
test.beforeEach((t) => {
  t.mock.method(userService, 'runPrivilegedAuditTransaction', async ({ mutate }) => mutate({}));
});

const MODERATOR = '507f1f77bcf86cd799439001';
const MODERATOR_SESSION = '507f1f77bcf86cd799439002';
const USER = '507f1f77bcf86cd799439003';
const USER_SESSION = '507f1f77bcf86cd799439004';
const RECIPE = '507f1f77bcf86cd799439099';
const CHILI = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439012';
const REVISION = new Date('2026-10-17T03:00:00.000Z');

function row(ingredientId, quantity) {
  return { ingredientId: { _id: ingredientId, name: 'Synthetic ingredient', isActive: true }, quantity, unit: 'g', note: null, optional: false };
}
function recipe(overrides = {}) {
  return { _id: RECIPE, __v: 4, title: 'Synthetic recipe', description: 'A complete synthetic recipe fixture.',
    difficulty: 'easy', servings: 2, prepTimeMinutes: 0, cookTimeMinutes: 20,
    ingredients: [row(CHILI, 1), row(CHILI, 2), row(OTHER, 3)], instructions: ['Cook.'], dietaryTags: [],
    isActive: true, publicationStatus: 'draft', createdAt: REVISION, updatedAt: REVISION, ...overrides };
}
function auth(t, actor) {
  t.mock.method(sessions, 'findActiveById', async () => ({ _id: actor.sessionId, userId: actor.id, revokedAt: null }));
  t.mock.method(users, 'findById', async () => ({ _id: actor.id, role: actor.role, status: 'active' }));
}
function token(actor) { return signAccessToken({ userId: actor.id, role: actor.role, sessionId: actor.sessionId }); }

test('heat-usage identities are strict, duplicate-safe and cannot be mass-assigned through ordinary Recipe PATCH', () => {
  const body = { params: { recipeId: RECIPE }, query: {}, body: { schemaVersion: 1, expectedUpdatedAt: REVISION.toISOString(),
    heatUsages: [{ usageIndex: 0, ingredientId: CHILI }, { usageIndex: 1, ingredientId: CHILI }] } };
  assert.equal(spiceAutomationSchema.safeParse(body).success, true);
  assert.equal(spiceAutomationSchema.safeParse({ ...body, body: { ...body.body, heatUsages: [...body.body.heatUsages, body.body.heatUsages[0]] } }).success, false);
  assert.equal(spiceAutomationSchema.safeParse({ ...body, body: { ...body.body, unknown: true } }).success, false);
  assert.equal(updateRecipeSchema.safeParse({ params: { recipeId: RECIPE }, query: {}, body: { spiceAutomation: { schemaVersion: 1, heatUsages: [] } } }).success, false);
});

test('staff-only save uses expectedUpdatedAt and __v, keeps duplicate usages distinct, and never exposes metadata publicly', async (t) => {
  const actor = { id: MODERATOR, role: 'moderator', sessionId: MODERATOR_SESSION };
  auth(t, actor);
  const current = recipe();
  t.mock.method(recipes, 'findRawById', async () => ({ ...current, ingredients: current.ingredients.map((entry) => ({ ...entry, ingredientId: entry.ingredientId._id })) }));
  let saved;
  t.mock.method(recipes, 'updateById', async (_id, update, options) => {
    assert.equal(_id, RECIPE);
    assert.equal(options.expectedUpdatedAt, REVISION.toISOString());
    assert.equal(options.expectedRevision, 4);
    assert.ok(options.nextUpdatedAt.getTime() > REVISION.getTime());
    assert.equal(options.includeSpiceAutomation, true);
    saved = recipe({ ...update.$set, __v: 5, updatedAt: options.nextUpdatedAt,
      spiceAutomation: update.$set.spiceAutomation });
    return saved;
  });
  const response = await request(app).patch(`/api/v1/recipes/${RECIPE}/spice-automation`)
    .set('Authorization', `Bearer ${token(actor)}`)
    .send({ schemaVersion: 1, expectedUpdatedAt: REVISION.toISOString(), heatUsages: [
      { usageIndex: 0, ingredientId: CHILI }, { usageIndex: 1, ingredientId: CHILI },
    ] }).expect(200);
  assert.deepEqual(response.body.data.recipe.spiceAutomation.heatUsages,
    [{ usageIndex: 0, ingredientId: CHILI }, { usageIndex: 1, ingredientId: CHILI }]);
  assert.equal(saved.__v, 5);
  t.mock.method(recipes, 'findByIdWithIngredients', async (_id, options) => {
    assert.equal(options.includeSpiceAutomation, true);
    return saved;
  });
  const reloaded = await request(app).get(`/api/v1/recipes/${RECIPE}`)
    .set('Authorization', `Bearer ${token(actor)}`).expect(200);
  assert.deepEqual(reloaded.body.data.recipe.spiceAutomation.heatUsages,
    [{ usageIndex: 0, ingredientId: CHILI }, { usageIndex: 1, ingredientId: CHILI }]);
  assert.equal(Object.hasOwn(toPublicRecipe(saved), 'spiceAutomation'), false);
  assert.equal(Object.hasOwn(toStaffRecipe(saved), 'spiceAutomation'), false);
  assert.deepEqual(toStaffRecipe(saved, { includeSpiceAutomation: true }).spiceAutomation.heatUsages,
    [{ usageIndex: 0, ingredientId: CHILI }, { usageIndex: 1, ingredientId: CHILI }]);
});

test('non-staff cannot write heat metadata and invalid or stale usage identity is rejected before persistence', async (t) => {
  const actor = { id: USER, role: 'user', sessionId: USER_SESSION };
  auth(t, actor);
  t.mock.method(recipes, 'findRawById', async () => assert.fail('Unauthorized writes must stop before recipe lookup'));
  const url = `/api/v1/recipes/${RECIPE}/spice-automation`;
  await request(app).patch(url).set('Authorization', `Bearer ${token(actor)}`)
    .send({ schemaVersion: 1, expectedUpdatedAt: REVISION.toISOString(), heatUsages: [] }).expect(403);
});

test('stale revision and reordered/replaced usage identity fail closed', async (t) => {
  const service = require('../src/modules/recipes/recipe.service');
  const source = recipe();
  t.mock.method(recipes, 'findRawById', async () => ({ ...source,
    ingredients: source.ingredients.map((entry) => ({ ...entry, ingredientId: entry.ingredientId._id })) }));
  t.mock.method(recipes, 'updateById', async () => assert.fail('Rejected identity must not write'));
  await assert.rejects(service.updateRecipeSpiceAutomation(RECIPE, {
    schemaVersion: 1, expectedUpdatedAt: new Date(REVISION.getTime() - 1000).toISOString(), heatUsages: [],
  }, { actorId: MODERATOR }), { code: 'RECIPE_EDIT_CONFLICT' });
  await assert.rejects(service.updateRecipeSpiceAutomation(RECIPE, {
    schemaVersion: 1, expectedUpdatedAt: REVISION.toISOString(), heatUsages: [{ usageIndex: 1, ingredientId: OTHER }],
  }, { actorId: MODERATOR }), { code: 'RECIPE_EDIT_CONFLICT' });
});

test('ordinary ingredient-list edits clear saved usage markings in the same CAS write', async (t) => {
  const service = require('../src/modules/recipes/recipe.service');
  const source = recipe({ spiceAutomation: { schemaVersion: 1, heatUsages: [{ usageIndex: 0, ingredientId: CHILI }] } });
  t.mock.method(recipes, 'findRawById', async () => ({ ...source,
    ingredients: source.ingredients.map((entry) => ({ ...entry, ingredientId: entry.ingredientId._id })) }));
  t.mock.method(ingredients, 'findIngredientById', async (id) => ({ _id: id, name: 'Synthetic ingredient', isActive: true }));
  let write;
  t.mock.method(recipes, 'updateById', async (_id, ops, options) => {
    write = { ops, options };
    return { ...source, updatedAt: options.nextUpdatedAt, __v: source.__v + 1, spiceAutomation: undefined };
  });
  await service.updateRecipe(RECIPE, {
    expectedUpdatedAt: REVISION.toISOString(),
    ingredients: [{ ingredientId: OTHER, quantity: 3, unit: 'g', note: null, optional: false }],
  }, { actorId: MODERATOR, now: REVISION });
  assert.equal(write.options.expectedRevision, 4);
  assert.equal(write.ops.$unset.spiceAutomation, '');
});
