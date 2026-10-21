process.env.NODE_ENV = 'test';
process.env.PORT = '4041';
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
const recipeRepository = require('../src/modules/recipes/recipe.repository');
const recipeService = require('../src/modules/recipes/recipe.service');
const userService = require('../src/modules/users/user.service');
const communityRepository = require('../src/modules/community/community.repository');
const communityReportRepository = require('../src/modules/community/community-report.repository');
const StaffNotification = require('../src/modules/notifications/staff-notification.model');
const service = require('../src/modules/notifications/staff-notification.service');
const User = require('../src/modules/users/user.model');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();
const ADMIN = '507f1f77bcf86cd799439005';
const MOD = '507f1f77bcf86cd799439001';
const OTHER_MOD = '507f1f77bcf86cd799439007';
const USER = '507f1f77bcf86cd799439003';
const SESSION = '507f1f77bcf86cd799439006';
const NOTIFICATION = '507f1f77bcf86cd799439041';
const POST = '507f1f77bcf86cd799439011';

function as(t, id, role) {
  t.mock.method(sessionRepository, 'findActiveById', async () => ({ _id: SESSION, userId: id, revokedAt: null }));
  t.mock.method(userRepository, 'findById', async () => ({ _id: id, name: 'Someone', email: 'x@example.com', role, status: 'active' }));
  return `Bearer ${signAccessToken({ userId: id, sessionId: SESSION, role })}`;
}

test('notify writes one upserted row per recipient and raises the count on repeats', async (t) => {
  const calls = [];
  t.mock.method(StaffNotification, 'findOneAndUpdate', async (filter, update, options) => { calls.push({ filter, update, options }); });
  const sent = await service.notify([ADMIN, ADMIN, MOD], {
    type: 'postReported', eventKey: `postReported:${POST}`, title: 'Reported community content',
    body: `  A   post\nwas reported.  `, action: { kind: 'tab', tab: 'community' },
  });
  assert.equal(sent, 2);
  assert.deepEqual(calls.map((call) => String(call.filter.recipientId)), [ADMIN, MOD]);
  assert.equal(calls[0].filter.eventKey, `postReported:${POST}`);
  assert.equal(calls[0].options.upsert, true);
  assert.deepEqual(calls[0].update.$inc, { count: 1 });
  assert.equal(calls[0].update.$set.readAt, null);
  assert.equal(calls[0].update.$set.body, 'A post was reported.');
  assert.ok(calls[0].update.$set.expiresAt > calls[0].update.$set.createdAt);
});

test('long titles and bodies are clipped to the stored limits', () => {
  assert.equal(service.clip('x'.repeat(600), 500).length, 500);
  assert.equal(service.clip('  short  ', 120), 'short');
});

test('writers do nothing without a database, and never throw when a write fails', async (t) => {
  let writes = 0;
  t.mock.method(StaffNotification, 'findOneAndUpdate', async () => { writes += 1; throw new Error('db down'); });
  t.mock.method(User, 'find', () => ({ select: () => ({ lean: async () => [{ _id: ADMIN }] }) }));
  t.mock.method(console, 'error', () => {});
  const original = service.state.canWrite;
  try {
    service.state.canWrite = () => false;
    await service.notifyAdmins({ type: 'postReported', eventKey: 'k', title: 't', body: 'b', action: { kind: 'none' } });
    assert.equal(writes, 0);
    service.state.canWrite = () => true;
    await service.notifyAdmins({ type: 'postReported', eventKey: 'k', title: 't', body: 'b', action: { kind: 'none' } });
    assert.equal(writes, 1);
    await service.notifyUser(MOD, async () => null);
    assert.equal(writes, 1);
  } finally {
    service.state.canWrite = original;
  }
});

test('the staff feed is for admins and moderators only and lists the caller\'s own notifications', async (t) => {
  assert.equal((await request(app).get('/api/v1/staff/notifications')).status, 401);
  const userToken = as(t, USER, 'user');
  assert.equal((await request(app).get('/api/v1/staff/notifications').set('Authorization', userToken)).status, 403);

  const row = {
    _id: NOTIFICATION, type: 'recipeSubmitted', title: 'Recipe awaiting review', body: 'Sisig was submitted by Maria.',
    count: 1, action: { kind: 'tab', tab: 'recipes' }, createdAt: new Date('2026-10-21T00:00:00Z'), readAt: null,
  };
  let findFilter;
  t.mock.method(StaffNotification, 'find', (filter) => {
    findFilter = filter;
    return { sort: () => ({ limit: () => ({ lean: async () => [row] }) }) };
  });
  t.mock.method(StaffNotification, 'countDocuments', async () => 1);
  const token = as(t, ADMIN, 'admin');
  const response = await request(app).get('/api/v1/staff/notifications').set('Authorization', token);
  assert.equal(response.status, 200);
  assert.equal(String(findFilter.recipientId), ADMIN);
  assert.equal(response.body.data.unreadCount, 1);
  assert.deepEqual(response.body.data.notifications[0].action, { kind: 'tab', tab: 'recipes' });
  assert.equal('recipientId' in response.body.data.notifications[0], false);
});

test('marking read is scoped to the caller, and read-all clears only their rows', async (t) => {
  const token = as(t, MOD, 'moderator');
  let filter;
  t.mock.method(StaffNotification, 'findOneAndUpdate', (value) => {
    filter = value;
    return { lean: async () => null };
  });
  const missing = await request(app).patch(`/api/v1/staff/notifications/${NOTIFICATION}/read`).set('Authorization', token).send({});
  assert.equal(missing.status, 404);
  assert.equal(String(filter.recipientId), MOD);

  let many;
  t.mock.method(StaffNotification, 'updateMany', async (value) => { many = value; });
  const all = await request(app).patch('/api/v1/staff/notifications/read-all').set('Authorization', token).send({});
  assert.equal(all.status, 200);
  assert.equal(String(many.recipientId), MOD);
  assert.equal((await request(app).patch('/api/v1/staff/notifications/not-an-id/read').set('Authorization', token).send({})).status, 400);
});

test('the first report of a post notifies admins; a repeat from the same user does not', async (t) => {
  const token = as(t, USER, 'user');
  t.mock.method(communityRepository, 'findById', async () => ({ _id: POST, authorId: MOD }));
  const notified = t.mock.method(service, 'notifyAdmins', () => {});
  let duplicate = false;
  t.mock.method(communityReportRepository, 'createReport', async (doc) => {
    return !duplicate;
  });
  const report = () => request(app).post(`/api/v1/community/posts/${POST}/report`).set('Authorization', token).send({ reason: 'spam' });

  assert.equal((await report()).status, 201);
  assert.equal(notified.mock.callCount(), 1);
  const payload = notified.mock.calls[0].arguments[0];
  assert.equal(payload.type, 'postReported');
  assert.equal(payload.eventKey, `postReported:${POST}`);
  assert.deepEqual(payload.action, { kind: 'tab', tab: 'community' });

  duplicate = true;
  assert.equal((await report()).status, 201);
  assert.equal(notified.mock.callCount(), 1);
});

test('editing or publishing someone else\'s recipe tells its creator; editing your own does not', async (t) => {
  const RECIPE = '507f1f77bcf86cd799439099';
  const toUser = t.mock.method(service, 'notifyUser', () => {});
  t.mock.method(userService, 'getPublicUsersByIds', async (ids) => ids.map((id) => ({ id: String(id), name: 'Juan' })));
  t.mock.method(userService, 'getModeratorProbation', async () => ({ active: false }));
  const edited = { _id: RECIPE, title: 'Pork Sisig', createdBy: MOD, updatedBy: OTHER_MOD, isActive: true };
  t.mock.method(recipeService, 'updateRecipe', async () => edited);
  t.mock.method(recipeService, 'describeRecipeForProbation', async () => ({ createdBy: MOD, publicationStatus: 'published', reviewStatus: null }));
  t.mock.method(recipeRepository, 'findByIdWithIngredients', async () => edited);

  const otherToken = as(t, OTHER_MOD, 'moderator');
  const patch = (token) => request(app).patch(`/api/v1/recipes/${RECIPE}`).set('Authorization', token)
    .send({ expectedUpdatedAt: '2026-10-21T00:00:00.000Z', title: 'Pork Sisig' });
  assert.equal((await patch(otherToken)).status, 200);
  assert.equal(toUser.mock.callCount(), 1);
  assert.equal(toUser.mock.calls[0].arguments[0], MOD);
  const payload = await toUser.mock.calls[0].arguments[1]();
  assert.equal(payload.type, 'recipeEditedByOther');
  assert.equal(payload.body, 'Juan edited Pork Sisig.');

  const ownToken = as(t, MOD, 'moderator');
  assert.equal((await patch(ownToken)).status, 200);
  assert.equal(toUser.mock.callCount(), 1);
});
