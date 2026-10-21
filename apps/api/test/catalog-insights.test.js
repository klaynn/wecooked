process.env.NODE_ENV = 'test';
process.env.PORT = '4070';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const service = require('../src/modules/catalog-insights/catalog-insights.service');
const repository = require('../src/modules/catalog-insights/catalog-insights.repository');
const sessions = require('../src/modules/sessions/session.repository');
const users = require('../src/modules/users/user.repository');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();
const PATH = '/api/v1/catalog-insights/substitution-gaps';
const USER_ID = '507f1f77bcf86cd799439401';
const SESSION_ID = '507f1f77bcf86cd799439402';

function authorized(role = 'moderator', suffix = '') {
  const token = signAccessToken({ userId: USER_ID, role, sessionId: SESSION_ID });
  return request(app).get(PATH + suffix).set('Authorization', `Bearer ${token}`);
}

function identity(t, role = 'moderator') {
  t.mock.method(sessions, 'findActiveById', async () => ({
    _id: SESSION_ID, userId: USER_ID, securityGeneration: 0,
  }));
  t.mock.method(users, 'findById', async () => ({
    _id: USER_ID, role, status: 'active', sessionGeneration: 0,
  }));
}

const ing = (id, name, category = 'pantry') => ({ _id: id, name, category });

test('buildGapList keeps only uncovered ingredients, ranked by recipe usage then name', () => {
  const result = service.buildGapList({
    ingredients: [ing('a', 'Zucchini'), ing('b', 'Butter'), ing('c', 'Anise'), ing('d', 'Basil')],
    coveredIds: new Set(['d']),
    usage: new Map([['a', 5], ['b', 5], ['c', 1], ['d', 99]]),
  });
  assert.equal(result.totalGaps, 3);
  assert.deepEqual(result.items.map((row) => row.name), ['Butter', 'Zucchini', 'Anise']);
  assert.deepEqual(result.items[0], {
    ingredientId: 'b', name: 'Butter', category: 'pantry', publishedRecipeCount: 5, missesLast30Days: null,
  });
});

test('an ingredient used by no recipe is listed with zero, not dropped', () => {
  const result = service.buildGapList({
    ingredients: [ing('a', 'Saffron')], coveredIds: new Set(), usage: new Map(),
  });
  assert.equal(result.items[0].publishedRecipeCount, 0);
});

test('list is capped but totalGaps reports the real size', () => {
  const ingredients = Array.from({ length: 150 }, (_, i) => ing(String(i), `Item ${String(i).padStart(3, '0')}`));
  const result = service.buildGapList({ ingredients, coveredIds: new Set(), usage: new Map() });
  assert.equal(result.items.length, 100);
  assert.equal(result.totalGaps, 150);
});

test('getSubstitutionGaps joins repository reads', async (t) => {
  t.mock.method(repository, 'coveredSourceIds', async () => new Set(['2']));
  t.mock.method(repository, 'activeIngredients', async () => [ing('1', 'Tofu'), ing('2', 'Egg')]);
  t.mock.method(repository, 'publishedRecipeUsage', async () => new Map([['1', 3]]));
  t.mock.method(repository, 'missCounts', async () => new Map());
  const result = await service.getSubstitutionGaps();
  assert.deepEqual(result.items.map((row) => [row.name, row.publishedRecipeCount]), [['Tofu', 3]]);
});

test('demand ranks first only at 5+ lookups; fewer are hidden as null', () => {
  const result = service.buildGapList({
    ingredients: [ing('a', 'Common'), ing('b', 'Wanted'), ing('c', 'Rare')],
    coveredIds: new Set(),
    usage: new Map([['a', 50], ['b', 1], ['c', 2]]),
    misses: new Map([['b', 12], ['c', 4]]),
  });
  assert.deepEqual(result.items.map((row) => [row.name, row.missesLast30Days]),
    [['Wanted', 12], ['Common', null], ['Rare', null]]);
});

test('getSubstitutionGaps reads misses from the last 30 Manila days', async (t) => {
  let since;
  t.mock.method(repository, 'coveredSourceIds', async () => new Set());
  t.mock.method(repository, 'activeIngredients', async () => []);
  t.mock.method(repository, 'publishedRecipeUsage', async () => new Map());
  t.mock.method(repository, 'missCounts', async (value) => { since = value; return new Map(); });
  await service.getSubstitutionGaps(new Date('2026-10-12T17:00:00Z')); // Manila 2026-10-13
  assert.equal(since.toISOString(), '2026-09-13T16:00:00.000Z'); // Manila 2026-09-14
});

test('unauthenticated request gets 401 with no-store', async () => {
  const response = await request(app).get(PATH);
  assert.equal(response.status, 401);
  assert.equal(response.headers['cache-control'], 'no-store');
});

test('consumer is denied before any read', async (t) => {
  identity(t, 'user');
  let called = false;
  t.mock.method(service, 'getSubstitutionGaps', async () => { called = true; return {}; });
  const response = await authorized('user');
  assert.equal(response.status, 403);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(called, false);
});

test('query parameters are rejected', async (t) => {
  identity(t);
  for (const suffix of ['?limit=5', '?x=1&x=2']) {
    const response = await authorized('moderator', suffix);
    assert.equal(response.status, 400, suffix);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
});

test('moderator and admin both receive the fixed envelope, no-store', async (t) => {
  const data = { items: [], totalGaps: 0, limit: 100 };
  t.mock.method(service, 'getSubstitutionGaps', async () => data);
  for (const role of ['moderator', 'admin']) {
    identity(t, role);
    const response = await authorized(role);
    assert.equal(response.status, 200, role);
    assert.deepEqual(response.body, { success: true, data });
    assert.equal(response.headers['cache-control'], 'no-store');
  }
});

const OVERVIEW = '/api/v1/catalog-insights/overview';

test('buildOverview shapes counts, coverage and the review queue', () => {
  const result = service.buildOverview({
    recipes: { published: 10, draft: 3, pendingReview: 2, sentBack: 1, archived: 4, oldestPendingSubmittedAt: new Date('2026-10-10T00:00:00Z') },
    ingredients: { active: 50, inactive: 5, activeWithoutAliases: 7 },
    substitutions: { active: 20, inactive: 2 },
    ingredientsWithSubstitute: 12,
    recent: { days7: { recipes: 1, ingredients: 2, substitutions: 3 }, days30: { recipes: 4, ingredients: 5, substitutions: 6 } },
    now: new Date('2026-10-21T00:00:00Z'),
  });
  assert.deepEqual(result.recipes, { published: 10, draft: 3, pendingReview: 2, sentBack: 1, archived: 4 });
  assert.deepEqual(result.reviewQueue, { waiting: 2, oldestSubmittedAt: '2026-10-10T00:00:00.000Z' });
  assert.deepEqual(result.substitutions, { active: 20, inactive: 2, activeIngredients: 50, ingredientsWithSubstitute: 12 });
  assert.equal(result.generatedAtUtc, '2026-10-21T00:00:00.000Z');
  assert.deepEqual(result.recent.days30, { recipes: 4, ingredients: 5, substitutions: 6 });
});

test('empty review queue reports null oldest; coverage never exceeds active ingredients', () => {
  const result = service.buildOverview({
    recipes: { published: 0, draft: 0, pendingReview: 0, sentBack: 0, archived: 0, oldestPendingSubmittedAt: null },
    ingredients: { active: 3, inactive: 0, activeWithoutAliases: 0 },
    substitutions: { active: 0, inactive: 0 }, ingredientsWithSubstitute: 9,
    recent: { days7: { recipes: 0, ingredients: 0, substitutions: 0 }, days30: { recipes: 0, ingredients: 0, substitutions: 0 } },
    now: new Date('2026-10-21T00:00:00Z'),
  });
  assert.equal(result.reviewQueue.oldestSubmittedAt, null);
  assert.equal(result.substitutions.ingredientsWithSubstitute, 3);
});

test('getOverview joins the repository reads and uses Manila 7/30 day starts', async (t) => {
  const starts = [];
  t.mock.method(repository, 'recipeCounts', async () => ({ published: 1, draft: 0, pendingReview: 0, sentBack: 0, archived: 0, oldestPendingSubmittedAt: null }));
  t.mock.method(repository, 'ingredientCounts', async () => ({ active: 2, inactive: 0, activeWithoutAliases: 1 }));
  t.mock.method(repository, 'substitutionCounts', async () => ({ active: 1, inactive: 0 }));
  t.mock.method(repository, 'ingredientsWithSubstitute', async () => 1);
  t.mock.method(repository, 'createdSince', async (since) => { starts.push(since.toISOString()); return { recipes: 0, ingredients: 0, substitutions: 0 }; });
  const result = await service.getOverview(new Date('2026-10-12T17:00:00Z')); // Manila 2026-10-13
  assert.deepEqual(starts, ['2026-10-06T16:00:00.000Z', '2026-09-13T16:00:00.000Z']); // Manila 10-07 and 09-14
  assert.equal(result.substitutions.ingredientsWithSubstitute, 1);
});

test('7-day counts never exceed 30-day counts when the two reads race', async (t) => {
  const reads = [{ recipes: 5, ingredients: 0, substitutions: 2 }, { recipes: 4, ingredients: 0, substitutions: 2 }];
  t.mock.method(repository, 'recipeCounts', async () => ({ published: 0, draft: 0, pendingReview: 0, sentBack: 0, archived: 0, oldestPendingSubmittedAt: null }));
  t.mock.method(repository, 'ingredientCounts', async () => ({ active: 0, inactive: 0, activeWithoutAliases: 0 }));
  t.mock.method(repository, 'substitutionCounts', async () => ({ active: 0, inactive: 0 }));
  t.mock.method(repository, 'ingredientsWithSubstitute', async () => 0);
  t.mock.method(repository, 'createdSince', async () => reads.shift());
  const result = await service.getOverview(new Date('2026-10-12T17:00:00Z'));
  assert.equal(result.recent.days7.recipes, 4);
  assert.equal(result.recent.days30.recipes, 4);
});

test('overview route: 401, 403 for consumer, 400 for query, 200 for moderator and admin', async (t) => {
  assert.equal((await request(app).get(OVERVIEW)).status, 401);
  let role = 'user';
  t.mock.method(sessions, 'findActiveById', async () => ({ _id: SESSION_ID, userId: USER_ID, securityGeneration: 0 }));
  t.mock.method(users, 'findById', async () => ({ _id: USER_ID, role, status: 'active', sessionGeneration: 0 }));
  const data = { generatedAtUtc: 'x' };
  t.mock.method(service, 'getOverview', async () => data);
  const call = (suffix = '') => request(app).get(OVERVIEW + suffix)
    .set('Authorization', `Bearer ${signAccessToken({ userId: USER_ID, role, sessionId: SESSION_ID })}`);
  assert.equal((await call()).status, 403);
  role = 'moderator';
  assert.equal((await call('?x=1')).status, 400);
  for (role of ['moderator', 'admin']) {
    const response = await call();
    assert.equal(response.status, 200, role);
    assert.deepEqual(response.body, { success: true, data });
    assert.equal(response.headers['cache-control'], 'no-store');
  }
});

test('getActivity returns 30 Manila days of created recipes, ingredients and substitutions', async (t) => {
  t.mock.method(repository, 'createdByDay', async (kind) => ({
    recipes: [{ _id: '2026-10-13', count: 2 }],
    ingredients: null,
    substitutions: [{ _id: '2026-09-14', count: 1 }],
  }[kind]));
  const result = await service.getActivity(new Date('2026-10-12T17:00:00Z')); // Manila 2026-10-13
  assert.equal(result.daily.buckets.length, 30);
  assert.equal(result.daily.buckets[0].localDate, '2026-09-14');
  assert.equal(result.daily.buckets[29].localDate, '2026-10-13');
  assert.deepEqual(Object.keys(result.daily.buckets[29]).sort(), ['fromUtc', 'ingredients', 'localDate', 'recipes', 'substitutions', 'toUtc']);
  assert.equal(result.daily.buckets[29].recipes, 2);
  assert.equal(result.daily.buckets[0].substitutions, 1);
  assert.equal(result.daily.buckets.reduce((total, bucket) => total + bucket.ingredients, 0), 0);
});

test('getActivity rejects out-of-window dates and unsafe counts', async (t) => {
  t.mock.method(repository, 'createdByDay', async () => [{ _id: '2020-01-01', count: 1 }]);
  await assert.rejects(service.getActivity(new Date('2026-10-12T17:00:00Z')));
  t.mock.restoreAll();
  t.mock.method(repository, 'createdByDay', async () => [{ _id: '2026-10-13', count: -2 }]);
  await assert.rejects(service.getActivity(new Date('2026-10-12T17:00:00Z')));
});

test('activity route: 401, 403 for consumer, 400 for query, 200 for moderator and admin', async (t) => {
  const PATH_ACTIVITY = '/api/v1/catalog-insights/activity';
  assert.equal((await request(app).get(PATH_ACTIVITY)).status, 401);
  let role = 'user';
  t.mock.method(sessions, 'findActiveById', async () => ({ _id: SESSION_ID, userId: USER_ID, securityGeneration: 0 }));
  t.mock.method(users, 'findById', async () => ({ _id: USER_ID, role, status: 'active', sessionGeneration: 0 }));
  const data = { daily: { buckets: [] } };
  t.mock.method(service, 'getActivity', async () => data);
  const call = (suffix = '') => request(app).get(PATH_ACTIVITY + suffix)
    .set('Authorization', `Bearer ${signAccessToken({ userId: USER_ID, role, sessionId: SESSION_ID })}`);
  assert.equal((await call()).status, 403);
  role = 'moderator';
  assert.equal((await call('?x=1')).status, 400);
  for (role of ['moderator', 'admin']) {
    const response = await call();
    assert.equal(response.status, 200, role);
    assert.deepEqual(response.body, { success: true, data });
    assert.equal(response.headers['cache-control'], 'no-store');
  }
});
