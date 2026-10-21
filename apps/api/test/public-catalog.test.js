process.env.NODE_ENV = 'test';
process.env.PORT = '4027';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');

const { createApp } = require('../src/app');
const recipeRepository = require('../src/modules/recipes/recipe.repository');
const substitutionRepository = require('../src/modules/substitutions/substitution.repository');
const controller = require('../src/modules/public-catalog/public-catalog.controller');
const { PUBLIC_MAX_LIMIT, PUBLIC_MAX_PAGE } = require('../src/modules/public-catalog/public-catalog.validation');
const { toPublicRecipeDetail, toPublicRecipeCard } = require('../src/modules/public-catalog/public-catalog.serializer');
const { PUBLIC_RATE_LIMIT } = require('../src/modules/public-catalog/public-catalog.routes');

const app = createApp();

const RECIPE_ID = '507f1f77bcf86cd799439099';
const CHICKEN_ID = '507f1f77bcf86cd799439011';
const SOY_ID = '507f1f77bcf86cd799439012';

// A document that carries every private field the guest surface must never
// emit, so a leak shows up as a failing assertion rather than a silent pass.
function fakeRecipeDoc(overrides = {}) {
  return {
    _id: RECIPE_ID,
    __v: 3,
    title: 'Chicken Adobo',
    description: 'A classic Filipino chicken dish braised in soy sauce, vinegar and garlic.',
    region: 'central-luzon',
    category: 'dinner',
    difficulty: 'easy',
    prepTimeMinutes: 15,
    cookTimeMinutes: 40,
    servings: 4,
    ingredients: [{
      ingredientId: { _id: CHICKEN_ID, name: 'Chicken', isActive: true, normalizedName: 'chicken' },
      quantity: 1, unit: 'kg', note: null, optional: false,
    }],
    instructions: [
      'Combine chicken, soy sauce, garlic, and bay leaves.',
      'Simmer until the chicken is cooked through.',
    ],
    dietaryTags: [],
    imageUrl: null,
    isActive: true,
    publicationStatus: 'published',
    createdBy: '507f1f77bcf86cd799439777',
    updatedBy: '507f1f77bcf86cd799439778',
    publishedBy: '507f1f77bcf86cd799439779',
    review: { status: 'approved', submittedBy: '507f1f77bcf86cd799439777' },
    cooking: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
    ...overrides,
  };
}

function fakeSubstitutionDoc() {
  return {
    _id: '507f1f77bcf86cd7994390aa',
    sourceIngredientId: { _id: CHICKEN_ID, name: 'Chicken', isActive: true },
    substituteIngredientId: { _id: SOY_ID, name: 'Tofu', isActive: true },
    ratio: { sourceAmount: 1, substituteAmount: 1 },
    contexts: ['frying'],
    notes: 'Press the tofu first.',
    isActive: true,
    createdBy: '507f1f77bcf86cd799439777',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const FORBIDDEN_KEYS = [
  '__v', 'createdBy', 'updatedBy', 'publishedBy', 'review', 'publicationStatus',
  'cooking', 'normalizedName', 'isActive', 'createdAt', 'updatedAt', 'nutritionProvenance',
  'spiceAutomation', 'servingTimePolicy',
];

function collectKeys(value, found = new Set()) {
  if (Array.isArray(value)) value.forEach((item) => collectKeys(item, found));
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      found.add(key);
      collectKeys(child, found);
    }
  }
  return found;
}

function assertNoPrivateKeys(body) {
  const keys = collectKeys(body);
  for (const forbidden of FORBIDDEN_KEYS) {
    assert.equal(keys.has(forbidden), false, `public response leaked "${forbidden}"`);
  }
}

test.beforeEach(() => controller.resetOverviewCache());

test('guest list needs no credentials and returns cards without private fields', async (t) => {
  t.mock.method(recipeRepository, 'findConsumerPage', async () => ({ items: [fakeRecipeDoc()], total: 1 }));

  const res = await request(app).get('/api/v1/public/recipes');

  assert.equal(res.status, 200);
  assert.equal(res.body.data.recipes.length, 1);
  assert.equal(res.body.data.recipes[0].title, 'Chicken Adobo');
  assert.deepEqual(res.body.data.pagination, { page: 1, limit: PUBLIC_MAX_LIMIT, total: 1, totalPages: 1 });
  assertNoPrivateKeys(res.body);
  assert.equal('ingredients' in res.body.data.recipes[0], false, 'cards carry no ingredient list');
});

test('guest list always queries the consumer view: active and published only', async (t) => {
  let seen;
  t.mock.method(recipeRepository, 'findConsumerPage', async (args) => {
    seen = args;
    return { items: [], total: 0 };
  });

  const res = await request(app).get('/api/v1/public/recipes?search=adobo');

  assert.equal(res.status, 200);
  assert.equal(seen.filter.isActive, true);
  assert.deepEqual(seen.filter.$and, [{
    $or: [{ publicationStatus: 'published' }, { publicationStatus: { $exists: false } }],
  }]);
  assert.equal(seen.filter.publicationStatus, undefined, 'draft listing is not reachable');
});

test('staff-only list parameters are rejected rather than ignored', async () => {
  for (const query of [
    'status=all', 'status=inactive', 'publicationStatus=draft', 'excludeRecipeId=' + RECIPE_ID,
    'ingredientId=' + CHICKEN_ID, 'sort=updatedDesc', 'sort=relevance', 'unknown=1',
  ]) {
    const res = await request(app).get(`/api/v1/public/recipes?${query}`);
    assert.equal(res.status, 400, query);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR', query);
  }
});

test('page size, page depth and search length are capped', async (t) => {
  t.mock.method(recipeRepository, 'findConsumerPage', async () => ({ items: [], total: 0 }));

  for (const query of [
    `limit=${PUBLIC_MAX_LIMIT + 1}`,
    `page=${PUBLIC_MAX_PAGE + 1}`,
    'page=0',
    `search=${'a'.repeat(61)}`,
  ]) {
    const res = await request(app).get(`/api/v1/public/recipes?${query}`);
    assert.equal(res.status, 400, query);
  }
  const ok = await request(app).get(`/api/v1/public/recipes?limit=${PUBLIC_MAX_LIMIT}&page=${PUBLIC_MAX_PAGE}`);
  assert.equal(ok.status, 200);
});

test('guest recipe detail omits Cook Mode data, actors and review state', async (t) => {
  t.mock.method(recipeRepository, 'findByIdWithIngredients', async () => fakeRecipeDoc());

  const res = await request(app).get(`/api/v1/public/recipes/${RECIPE_ID}`);

  assert.equal(res.status, 200);
  const { recipe } = res.body.data;
  assert.equal(recipe.id, RECIPE_ID);
  assert.deepEqual(recipe.ingredients[0].ingredient, { id: CHICKEN_ID, name: 'Chicken' });
  assert.equal(recipe.steps.length, 2);
  assertNoPrivateKeys(res.body);
});

test('the serializers drop Cook Mode data even when a document carries it', () => {
  const withCooking = fakeRecipeDoc({
    cooking: {
      defaultSpiceLevel: 'mild',
      spiceAlternatives: [],
      stepTimers: [{ stepOrder: 1, servings: 4, spiceLevel: 'mild', durationSeconds: 600 }],
    },
  });
  assertNoPrivateKeys(toPublicRecipeDetail(withCooking));
  assertNoPrivateKeys(toPublicRecipeCard(withCooking));
});

test('a draft, archived or pending recipe is a 404 to a guest', async (t) => {
  for (const overrides of [
    { publicationStatus: 'draft' },
    { isActive: false },
    { publicationStatus: 'draft', review: { status: 'pending' } },
  ]) {
    const mocked = t.mock.method(recipeRepository, 'findByIdWithIngredients', async () => fakeRecipeDoc(overrides));
    const res = await request(app).get(`/api/v1/public/recipes/${RECIPE_ID}`);
    assert.equal(res.status, 404, JSON.stringify(overrides));
    mocked.mock.restore();
  }
});

test('a malformed recipe id is rejected before any lookup', async (t) => {
  t.mock.method(recipeRepository, 'findByIdWithIngredients', async () => assert.fail('looked up a bad id'));
  const res = await request(app).get('/api/v1/public/recipes/not-an-id');
  assert.equal(res.status, 400);
});

test('guest substitutions return the swap and its note only', async (t) => {
  let filter;
  t.mock.method(substitutionRepository, 'findMany', async (args) => {
    filter = args.filter;
    return [fakeSubstitutionDoc()];
  });
  t.mock.method(substitutionRepository, 'countByFilter', async () => 1);

  const res = await request(app).get(`/api/v1/public/substitutions?sourceIngredientId=${CHICKEN_ID}`);

  assert.equal(res.status, 200);
  assert.equal(filter.isActive, true);
  assert.equal(String(filter.sourceIngredientId), CHICKEN_ID);
  const [entry] = res.body.data.substitutions;
  assert.deepEqual(entry.substituteIngredient, { id: SOY_ID, name: 'Tofu' });
  assert.equal('ratio' in entry, false, 'the app deliberately never shows ratios');
  assertNoPrivateKeys(res.body);
});

test('substitution status and write-oriented parameters are rejected', async () => {
  for (const query of ['status=all', 'substituteIngredientId=' + SOY_ID, 'sort=oldest', 'limit=500']) {
    const res = await request(app).get(`/api/v1/public/substitutions?${query}`);
    assert.equal(res.status, 400, query);
  }
});

test('overview reports counts and card lists, and is served from a short cache', async (t) => {
  const ranked = t.mock.method(recipeRepository, 'findRanked', async () => ({
    items: [{ ...fakeRecipeDoc(), _ratingSummary: { averageRating: 4.5, ratingCount: 12 } }],
    total: 7,
  }));
  t.mock.method(recipeRepository, 'findConsumerPage', async () => ({ items: [fakeRecipeDoc()], total: 7 }));
  t.mock.method(substitutionRepository, 'findMany', async () => [fakeSubstitutionDoc()]);
  const counted = t.mock.method(substitutionRepository, 'countByFilter', async () => 3);

  const first = await request(app).get('/api/v1/public/overview');
  const second = await request(app).get('/api/v1/public/overview');

  assert.equal(first.status, 200);
  assert.deepEqual(first.body.data.overview.counts, { recipes: 7, substitutions: 3 });
  assert.deepEqual(first.body.data.overview.featured[0].ratingSummary, { averageRating: 4.5, ratingCount: 12 });
  assert.equal(first.body.data.overview.newest.length, 1);
  assertNoPrivateKeys(first.body);
  assert.equal(second.status, 200);
  assert.equal(ranked.mock.callCount(), 1, 'second open must not re-query');
  assert.equal(counted.mock.callCount(), 1);
  assert.match(first.headers['cache-control'], /public, max-age=60/);
});

test('public responses never reveal an authenticated session or set cookies', async (t) => {
  t.mock.method(recipeRepository, 'findConsumerPage', async () => ({ items: [], total: 0 }));
  const res = await request(app).get('/api/v1/public/recipes');
  assert.equal(res.headers['set-cookie'], undefined);
});

test('the guest surface is read-only: every write verb is refused', async () => {
  for (const method of ['post', 'put', 'patch', 'delete']) {
    for (const url of ['/api/v1/public/recipes', `/api/v1/public/recipes/${RECIPE_ID}`, '/api/v1/public/overview']) {
      const res = await request(app)[method](url).send({});
      assert.ok([404, 405].includes(res.status), `${method} ${url} -> ${res.status}`);
    }
  }
});

test('signed-in endpoints still require authentication', async () => {
  for (const url of [
    '/api/v1/recipes', `/api/v1/recipes/${RECIPE_ID}`, '/api/v1/substitutions',
    '/api/v1/ingredients', '/api/v1/favorites', '/api/v1/shopping-list',
    '/api/v1/meal-plan', '/api/v1/community/posts', '/api/v1/users/me',
  ]) {
    const res = await request(app).get(url);
    assert.equal(res.status, 401, url);
  }
});

test('the public router registers only GET handlers and no authenticate or role middleware', () => {
  const dir = path.join(__dirname, '../src/modules/public-catalog');
  const stripComments = (src) => src.replace(/\/\/.*$/gm, '');
  const routes = stripComments(fs.readFileSync(path.join(dir, 'public-catalog.routes.js'), 'utf8'));
  const methods = [...routes.matchAll(/router\.(get|post|put|patch|delete|all|use)\(/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(methods)].sort(), ['get', 'use']);
  assert.doesNotMatch(routes, /authenticate|requireCapability|authorize/);
  // The controller must only ever ask the services for the consumer view.
  const controllerSource = stripComments(
    fs.readFileSync(path.join(dir, 'public-catalog.controller.js'), 'utf8'),
  );
  assert.doesNotMatch(controllerSource, /isAdmin:\s*(true|canReadAll|req\.)/);
  assert.doesNotMatch(controllerSource, /status:\s*'(inactive|all)'/);
});

test('the public limiter is tighter than the app-wide baseline', () => {
  assert.ok(PUBLIC_RATE_LIMIT.limit < 300);
  assert.ok(PUBLIC_RATE_LIMIT.limit * PUBLIC_MAX_LIMIT <= 120 * 20);
});
