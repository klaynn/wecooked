process.env.NODE_ENV = 'test';
process.env.PORT = '4072';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const activity = require('../src/modules/analytics/activity.service');
const repository = require('../src/modules/analytics/activity.repository');
const sessions = require('../src/modules/sessions/session.repository');
const users = require('../src/modules/users/user.repository');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();
const USER_ID = '507f1f77bcf86cd799439401';
const SESSION_ID = '507f1f77bcf86cd799439402';
const END = new Date('2026-10-12T17:00:00Z'); // Manila 2026-10-13

function identity(t, role = 'admin') {
  t.mock.method(sessions, 'findActiveById', async () => ({ _id: SESSION_ID, userId: USER_ID, securityGeneration: 0 }));
  t.mock.method(users, 'findById', async () => ({ _id: USER_ID, role, status: 'active', sessionGeneration: 0 }));
}
const get = (path, role = 'admin') => request(app).get(path)
  .set('Authorization', `Bearer ${signAccessToken({ userId: USER_ID, role, sessionId: SESSION_ID })}`);

test('getActivity fills a 90-day spine with zeros and maps the three series', async (t) => {
  identity(t);
  t.mock.method(repository, 'dailyCounts', async (kind) => ({
    firstPublications: [{ _id: '2026-10-13', count: 2 }],
    favoriteAdds: [{ _id: '2026-10-12', count: 5 }, { _id: '2026-07-16', count: 1 }],
    cookFinishAccountDays: null,
  }[kind]));
  const result = await activity.getActivity({ userId: USER_ID, sessionId: SESSION_ID }, END);
  assert.equal(result.daily.buckets.length, 90);
  const last = result.daily.buckets[89];
  assert.deepEqual(Object.keys(last).sort(), ['cookFinishAccountDays', 'favoriteAdds', 'firstPublications', 'fromUtc', 'localDate', 'toUtc']);
  assert.equal(last.localDate, '2026-10-13');
  assert.equal(last.firstPublications, 2);
  assert.equal(result.daily.buckets[88].favoriteAdds, 5);
  assert.equal(result.daily.buckets[0].localDate, '2026-07-16');
  assert.equal(result.daily.buckets[0].favoriteAdds, 1);
  assert.equal(result.daily.buckets.reduce((total, b) => total + b.cookFinishAccountDays, 0), 0);
});

test('getActivity rejects dates outside the window and unsafe counts', async (t) => {
  identity(t);
  t.mock.method(repository, 'dailyCounts', async () => [{ _id: '2020-01-01', count: 1 }]);
  await assert.rejects(activity.getActivity({ userId: USER_ID, sessionId: SESSION_ID }, END));
  t.mock.restoreAll();
  identity(t);
  t.mock.method(repository, 'dailyCounts', async () => [{ _id: '2026-10-13', count: -1 }]);
  await assert.rejects(activity.getActivity({ userId: USER_ID, sessionId: SESSION_ID }, END));
});

test('getRecipeFavorites aligns per-recipe daily counts and drops inactive or unknown recipes', async (t) => {
  identity(t);
  t.mock.method(repository, 'favoriteDaily', async () => [
    { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', total: 25, days: [{ d: '2026-10-13', n: 3 }, { d: '2026-09-01', n: 22 }] },
    { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', total: 20, days: [{ d: '2026-10-01', n: 20 }] },
    { _id: 'cccccccccccccccccccccccc', total: 21, days: [{ d: '2026-10-01', n: 21 }] },
  ]);
  t.mock.method(repository, 'activeRecipeTitles', async () => new Map([
    ['aaaaaaaaaaaaaaaaaaaaaaaa', 'Adobo'], ['bbbbbbbbbbbbbbbbbbbbbbbb', 'Sinigang'],
  ]));
  const result = await activity.getRecipeFavorites({ userId: USER_ID, sessionId: SESSION_ID }, END);
  assert.equal(result.localDates.length, 90);
  assert.deepEqual(result.recipes.map((r) => [r.recipeId, r.title, r.total]), [
    ['aaaaaaaaaaaaaaaaaaaaaaaa', 'Adobo', 25], ['bbbbbbbbbbbbbbbbbbbbbbbb', 'Sinigang', 20],
  ]);
  assert.equal(result.recipes[0].daily.length, 90);
  assert.equal(result.recipes[0].daily[89], 3);
  assert.equal(result.recipes[0].daily.reduce((a, b) => a + b, 0), 25);
  assert.deepEqual(Object.keys(result.recipes[0]).sort(), ['daily', 'recipeId', 'title', 'total']);
});

test('routes: 401 anonymous, 403 moderator, 400 with a query, 200 for admin with no-store', async (t) => {
  for (const path of ['/api/v1/admin/analytics/activity', '/api/v1/admin/analytics/recipe-favorites']) {
    assert.equal((await request(app).get(path)).status, 401);
  }
  let role = 'moderator';
  t.mock.method(sessions, 'findActiveById', async () => ({ _id: SESSION_ID, userId: USER_ID, securityGeneration: 0 }));
  t.mock.method(users, 'findById', async () => ({ _id: USER_ID, role, status: 'active', sessionGeneration: 0 }));
  t.mock.method(activity, 'getActivity', async () => ({ ok: 'activity' }));
  t.mock.method(activity, 'getRecipeFavorites', async () => ({ ok: 'favorites' }));
  for (const path of ['/api/v1/admin/analytics/activity', '/api/v1/admin/analytics/recipe-favorites']) {
    const moderator = await get(path, 'moderator');
    assert.equal(moderator.status, 403, path);
    assert.equal(moderator.headers['cache-control'], 'no-store');
  }
  role = 'admin';
  assert.equal((await get('/api/v1/admin/analytics/activity?x=1')).status, 400);
  const a = await get('/api/v1/admin/analytics/activity', 'admin');
  assert.deepEqual(a.body, { success: true, data: { ok: 'activity' } });
  assert.equal(a.headers['cache-control'], 'no-store');
  const b = await get('/api/v1/admin/analytics/recipe-favorites', 'admin');
  assert.deepEqual(b.body, { success: true, data: { ok: 'favorites' } });
});
