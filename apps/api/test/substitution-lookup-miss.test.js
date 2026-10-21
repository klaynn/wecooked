process.env.NODE_ENV = 'test';
process.env.PORT = '4071';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const lookupMiss = require('../src/modules/catalog-insights/lookup-miss.service');
const LookupMiss = require('../src/modules/catalog-insights/lookup-miss.model');
const Ingredient = require('../src/modules/ingredients/ingredient.model');
const substitutionService = require('../src/modules/substitutions/substitution.service');
const sessions = require('../src/modules/sessions/session.repository');
const users = require('../src/modules/users/user.repository');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();
const ING = '507f1f77bcf86cd799439411';
const USER_ID = '507f1f77bcf86cd799439401';
const SESSION_ID = '507f1f77bcf86cd799439402';

test('manilaDay is the Manila calendar midnight as a UTC instant', () => {
  // 2026-10-12 17:00Z is 2026-10-13 01:00 in Manila.
  assert.equal(lookupMiss.manilaDay(new Date('2026-10-12T17:00:00Z')).toISOString(), '2026-10-12T16:00:00.000Z');
  assert.equal(lookupMiss.manilaDay(new Date('2026-10-12T15:59:59Z')).toISOString(), '2026-10-11T16:00:00.000Z');
});

test('recordMiss upserts one anonymous counter row for an active ingredient', async (t) => {
  t.mock.method(Ingredient, 'exists', async (filter) => { assert.equal(String(filter._id), ING); assert.equal(filter.isActive, true); return { _id: ING }; });
  let call;
  t.mock.method(LookupMiss, 'updateOne', async (...args) => { call = args; return {}; });
  assert.equal(await lookupMiss.recordMiss(ING, new Date('2026-10-12T17:00:00Z')), true);
  const [filter, update, options] = call;
  assert.deepEqual(Object.keys(filter).sort(), ['day', 'ingredientId']);
  assert.deepEqual(update, { $inc: { missCount: 1 } });
  assert.deepEqual(options, { upsert: true });
});

test('recordMiss ignores unknown or inactive ingredients and swallows failures', async (t) => {
  let writes = 0;
  t.mock.method(LookupMiss, 'updateOne', async () => { writes += 1; return {}; });
  t.mock.method(Ingredient, 'exists', async () => null);
  assert.equal(await lookupMiss.recordMiss(ING), false);
  Ingredient.exists.mock.restore();
  t.mock.method(Ingredient, 'exists', async () => { throw new Error('db down'); });
  assert.equal(await lookupMiss.recordMiss(ING), false);
  assert.equal(writes, 0);
});

test('stored fields contain no user, session, ip or text field', () => {
  assert.deepEqual(Object.keys(LookupMiss.schema.paths).filter((p) => !p.startsWith('_')).sort(), ['day', 'ingredientId', 'missCount']);
});

function get(role, query) {
  const token = signAccessToken({ userId: USER_ID, role, sessionId: SESSION_ID });
  return request(app).get(`/api/v1/substitutions${query}`).set('Authorization', `Bearer ${token}`);
}
function identity(t, role) {
  t.mock.method(sessions, 'findActiveById', async () => ({ _id: SESSION_ID, userId: USER_ID, securityGeneration: 0 }));
  t.mock.method(users, 'findById', async () => ({ _id: USER_ID, role, status: 'active', sessionGeneration: 0 }));
}
async function lookup(t, { role = 'user', query = `?sourceIngredientId=${ING}`, total = 0, recorder } = {}) {
  identity(t, role);
  t.mock.method(substitutionService, 'listSubstitutions', async () => ({ items: [], total }));
  const calls = [];
  t.mock.method(lookupMiss, 'recordMiss', recorder || (async (id) => { calls.push(id); return true; }));
  const response = await get(role, query);
  await new Promise((resolve) => setImmediate(resolve));
  return { response, calls };
}

test('a consumer lookup with zero active results counts one miss', async (t) => {
  const { response, calls } = await lookup(t);
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [ING]);
});

test('hits, staff lookups and non-source-only queries are not counted', async (t) => {
  assert.deepEqual((await lookup(t, { total: 2 })).calls, []);
  t.mock.restoreAll();
  assert.deepEqual((await lookup(t, { role: 'moderator' })).calls, []);
  t.mock.restoreAll();
  assert.deepEqual((await lookup(t, { query: '' })).calls, []);
  t.mock.restoreAll();
  assert.deepEqual((await lookup(t, { query: `?sourceIngredientId=${ING}&context=baking` })).calls, []);
  t.mock.restoreAll();
  assert.deepEqual((await lookup(t, { query: `?sourceIngredientId=${ING}&page=2` })).calls, []);
});

test('counter failure never changes the lookup response', async (t) => {
  const { response } = await lookup(t, { recorder: async () => { throw new Error('boom'); } });
  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
});
