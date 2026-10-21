process.env.NODE_ENV = 'test';
process.env.PORT = '4027';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createApp } = require('../src/app');
const userRepository = require('../src/modules/users/user.repository');
const sessionRepository = require('../src/modules/sessions/session.repository');
const recipeService = require('../src/modules/recipes/recipe.service');
const userService = require('../src/modules/users/user.service');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();
const RECIPE_ID = '507f1f77bcf86cd799439099';
const ACTORS = {
  user: { id: '507f1f77bcf86cd799439003', session: '507f1f77bcf86cd799439004' },
  moderator: { id: '507f1f77bcf86cd799439001', session: '507f1f77bcf86cd799439002' },
  admin: { id: '507f1f77bcf86cd799439005', session: '507f1f77bcf86cd799439006' },
};

function signIn(t, role) {
  const { id, session } = ACTORS[role];
  t.mock.method(sessionRepository, 'findActiveById', async () => ({ _id: session, userId: id, revokedAt: null }));
  t.mock.method(userRepository, 'findById', async () => ({ _id: id, role, status: 'active' }));
  t.mock.method(userService, 'getPublicUsersByIds', async () => []);
  return `Bearer ${signAccessToken({ userId: id, role, sessionId: session })}`;
}

function spyService(t) {
  const calls = { list: [], detail: [] };
  t.mock.method(recipeService, 'listRecipes', async (args) => { calls.list.push(args); return { items: [], total: 0 }; });
  t.mock.method(recipeService, 'getRecipeById', async (id, args) => { calls.detail.push(args); throw Object.assign(new Error('stop'), { statusCode: 404, code: 'RECIPE_NOT_FOUND' }); });
  return calls;
}

for (const role of ['moderator', 'admin']) {
  test(`${role} on the mobile client gets the public recipe view (list and detail agree)`, async (t) => {
    const auth = signIn(t, role);
    const calls = spyService(t);
    await request(app).get('/api/v1/recipes').set('Authorization', auth).set('X-WeCooked-Client', 'mobile').expect(200);
    await request(app).get(`/api/v1/recipes/${RECIPE_ID}`).set('Authorization', auth).set('X-WeCooked-Client', 'mobile');
    assert.equal(calls.list[0].isAdmin, false);
    assert.equal(calls.detail[0].isAdmin, false);
  });

  test(`${role} without the mobile header keeps the staff catalog view`, async (t) => {
    const auth = signIn(t, role);
    const calls = spyService(t);
    await request(app).get('/api/v1/recipes').set('Authorization', auth).set('X-WeCooked-Client', 'admin').expect(200);
    await request(app).get(`/api/v1/recipes/${RECIPE_ID}`).set('Authorization', auth);
    assert.equal(calls.list[0].isAdmin, true);
    assert.equal(calls.detail[0].isAdmin, true);
  });
}

test('the mobile header never widens an ordinary user view', async (t) => {
  const auth = signIn(t, 'user');
  const calls = spyService(t);
  await request(app).get('/api/v1/recipes').set('Authorization', auth).set('X-WeCooked-Client', 'admin').expect(200);
  assert.equal(calls.list[0].isAdmin, false);
});
