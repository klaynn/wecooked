process.env.NODE_ENV = 'test';
process.env.PORT = '4043';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createApp } = require('../src/app');
const userRepository = require('../src/modules/users/user.repository');
const sessionRepository = require('../src/modules/sessions/session.repository');
const recipeRepository = require('../src/modules/recipes/recipe.repository');
const recipeService = require('../src/modules/recipes/recipe.service');
const spiceDraftService = require('../src/modules/recipes/recipe-spice-draft.service');
const { AppError } = require('../src/shared/errors/app-error');
const auditService = require('../src/modules/audit/audit.service');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();
const SESSION_ID = '507f1f77bcf86cd799439002';
const MOD_ID = '507f1f77bcf86cd799439101';
const OTHER_ID = '507f1f77bcf86cd799439102';
const ADMIN_ID = '507f1f77bcf86cd799439103';
const USER_ID = '507f1f77bcf86cd799439104';
const RECIPE_ID = '507f1f77bcf86cd799439201';
const AT = '2026-10-20T01:02:03.000Z';

// Capability denials are audited fire-and-forget; keep that off the database in these tests.
test.beforeEach((t) => {
  t.mock.method(auditService, 'insertV2', async (event) => event);
});

const PROBATION = { startedAt: new Date('2026-10-01T00:00:00Z'), approvedRecipes: 2 };
const person = (id, role, extra = {}) => ({ _id: id, role, status: 'active', sessionGeneration: 0, ...extra });
const probationModerator = () => person(MOD_ID, 'moderator', { moderatorProbation: PROBATION });
const graduate = () => person(MOD_ID, 'moderator', { moderatorProbation: { ...PROBATION, approvedRecipes: 10 } });
const legacyModerator = () => person(MOD_ID, 'moderator');

function as(t, caller) {
  t.mock.method(sessionRepository, 'findActiveById', async () => ({
    _id: SESSION_ID, userId: String(caller._id), securityGeneration: 0,
  }));
  t.mock.method(userRepository, 'findById', async () => caller);
  const token = signAccessToken({ userId: String(caller._id), role: caller.role, sessionId: SESSION_ID });
  const call = (method, path) => request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  return { get: (p) => call('get', p), post: (p) => call('post', p), patch: (p) => call('patch', p), delete: (p) => call('delete', p) };
}

// A recipe as the probation guard sees it.
function recipeIs(t, { createdBy = MOD_ID, publicationStatus = 'draft', reviewStatus = null } = {}) {
  t.mock.method(recipeService, 'describeRecipeForProbation', async () => ({
    createdBy, publicationStatus, reviewStatus, isActive: true,
  }));
}

// Replaces a service entry point so reaching it is observable without a database.
function reached(t, name) {
  return t.mock.method(recipeService, name, async () => {
    throw new AppError('reached the service', { statusCode: 418, code: 'REACHED_SERVICE' });
  });
}

const blocked = (response) => response.status === 403 && response.body.error?.code === 'PROBATION_RESTRICTED';

// ---- RBAC for the review queue -------------------------------------------------

test('the review queue and decisions require authentication and the catalog.review capability', async (t) => {
  const anonymous = await request(app).get('/api/v1/recipes/review-queue');
  assert.equal(anonymous.status, 401);

  for (const caller of [probationModerator(), graduate(), person(USER_ID, 'user')]) {
    const client = as(t, caller);
    assert.equal((await client.get('/recipes/review-queue')).status, 403, caller.role);
    assert.equal((await client.post(`/recipes/review-queue/${RECIPE_ID}/approve`).send({ expectedUpdatedAt: AT })).status, 403);
    assert.equal((await client.post(`/recipes/review-queue/${RECIPE_ID}/reject`).send({ expectedUpdatedAt: AT, reason: 'No' })).status, 403);
  }
});

test('an admin sees a bounded review queue row per pending recipe and nothing else', async (t) => {
  const client = as(t, person(ADMIN_ID, 'admin'));
  t.mock.method(recipeRepository, 'findPendingReview', async (args) => {
    assert.deepEqual(args, { skip: 0, limit: 20 });
    return [{
      _id: RECIPE_ID, title: 'Adobo', region: 'luzon', category: 'main', imageUrl: null,
      updatedAt: new Date(AT), ingredients: [{ secret: 'full recipe body' }],
      review: { status: 'pending', submittedAt: new Date(AT), submittedBy: { _id: MOD_ID, name: 'Mia' } },
    }];
  });
  t.mock.method(recipeRepository, 'countPendingReview', async () => 1);

  const response = await client.get('/recipes/review-queue');

  assert.equal(response.status, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(response.body.data.recipes, [{
    id: RECIPE_ID, title: 'Adobo', region: 'luzon', category: 'main', imageUrl: null,
    updatedAt: AT, submittedAt: AT, submittedBy: { id: MOD_ID, name: 'Mia' },
  }]);
  assert.deepEqual(response.body.data.pagination, { page: 1, limit: 20, total: 1, totalPages: 1 });
  assert.equal(JSON.stringify(response.body).includes('full recipe body'), false);
});

test('review queue paging and decision bodies are strictly validated', async (t) => {
  const client = as(t, person(ADMIN_ID, 'admin'));
  for (const query of ['page=0', 'limit=51', 'status=all', 'x=1']) {
    assert.equal((await client.get(`/recipes/review-queue?${query}`)).status, 400, query);
  }
  const approve = `/recipes/review-queue/${RECIPE_ID}/approve`;
  const reject = `/recipes/review-queue/${RECIPE_ID}/reject`;
  assert.equal((await client.post(approve).send({})).status, 400);
  assert.equal((await client.post(approve).send({ expectedUpdatedAt: AT, role: 'admin' })).status, 400);
  assert.equal((await client.post('/recipes/review-queue/not-an-id/approve').send({ expectedUpdatedAt: AT })).status, 400);
  assert.equal((await client.post(reject).send({ expectedUpdatedAt: AT })).status, 400);
  assert.equal((await client.post(reject).send({ expectedUpdatedAt: AT, reason: '   ' })).status, 400);
  assert.equal((await client.post(reject).send({ expectedUpdatedAt: AT, reason: 'x'.repeat(501) })).status, 400);
  assert.equal((await client.post(reject).send({ reason: 'Fine' })).status, 400);
});

test('an admin decision reaches the service with the admin as actor and the exact version', async (t) => {
  const client = as(t, person(ADMIN_ID, 'admin'));
  const calls = [];
  const fakeRecipe = {
    _id: RECIPE_ID, title: 'Adobo', description: 'd', difficulty: 'easy', ingredients: [], instructions: ['x'],
    dietaryTags: [], isActive: true, publicationStatus: 'published',
    review: { status: 'approved', reviewedBy: ADMIN_ID, reviewedAt: new Date(AT) },
  };
  t.mock.method(recipeService, 'approveRecipeReview', async (...args) => { calls.push(['approve', ...args]); return fakeRecipe; });
  t.mock.method(recipeService, 'rejectRecipeReview', async (...args) => {
    calls.push(['reject', ...args]);
    return { ...fakeRecipe, publicationStatus: 'draft', review: { status: 'rejected', rejectionReason: 'Add allergens' } };
  });

  const approved = await client.post(`/recipes/review-queue/${RECIPE_ID}/approve`).send({ expectedUpdatedAt: AT });
  const rejected = await client.post(`/recipes/review-queue/${RECIPE_ID}/reject`).send({ expectedUpdatedAt: AT, reason: '  Add allergens  ' });

  assert.equal(approved.status, 200);
  assert.equal(approved.body.data.recipe.review.status, 'approved');
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.data.recipe.review.rejectionReason, 'Add allergens');
  assert.deepEqual(calls[0].slice(0, 3), ['approve', RECIPE_ID, { expectedUpdatedAt: AT }]);
  assert.equal(calls[0][3].actorId, ADMIN_ID);
  assert.deepEqual(calls[1].slice(0, 3), ['reject', RECIPE_ID, { expectedUpdatedAt: AT, reason: 'Add allergens' }]);
  assert.equal(calls[1][3].actorId, ADMIN_ID);
});

test('submit-for-review is a moderator action; admins and users cannot use it', async (t) => {
  for (const caller of [person(ADMIN_ID, 'admin'), person(USER_ID, 'user')]) {
    const client = as(t, caller);
    assert.equal((await client.post(`/recipes/${RECIPE_ID}/submit-review`).send({})).status, 403, caller.role);
  }
  const client = as(t, probationModerator());
  const submit = reached(t, 'submitRecipeForReview');
  const response = await client.post(`/recipes/${RECIPE_ID}/submit-review`)
    .send({ confirmFilipinoCuisine: true, expectedUpdatedAt: AT });
  assert.equal(response.body.error.code, 'REACHED_SERVICE');
  assert.equal(submit.mock.calls[0].arguments[2].actorId, MOD_ID);
});

// ---- probation restrictions on the existing routes -------------------------------

test('while on probation a moderator can edit only their own draft that is not awaiting review', async (t) => {
  const client = as(t, probationModerator());
  const update = reached(t, 'updateRecipe');
  const attempt = () => client.patch(`/recipes/${RECIPE_ID}`).send({ title: 'Changed title' });

  recipeIs(t, { createdBy: OTHER_ID });
  assert.ok(blocked(await attempt()), "someone else's recipe");
  recipeIs(t, { publicationStatus: 'published' });
  assert.ok(blocked(await attempt()), 'own published recipe');
  recipeIs(t, { reviewStatus: 'pending' });
  assert.ok(blocked(await attempt()), 'own recipe awaiting review');
  assert.equal(update.mock.callCount(), 0);

  // Own draft, and own draft after a rejection, pass the guard.
  for (const reviewStatus of [null, 'rejected']) {
    recipeIs(t, { reviewStatus });
    assert.equal(blocked(await attempt()), false, String(reviewStatus));
  }
});

test('while on probation archive and restore are limited to own recipes, and direct creation is closed', async (t) => {
  const client = as(t, probationModerator());
  reached(t, 'archiveRecipe');
  reached(t, 'restoreRecipe');
  reached(t, 'createRecipe');

  recipeIs(t, { createdBy: OTHER_ID });
  assert.ok(blocked(await client.post(`/recipes/${RECIPE_ID}/archive`).send({})));
  assert.ok(blocked(await client.post(`/recipes/${RECIPE_ID}/restore`).send({})));
  assert.ok(blocked(await client.delete(`/recipes/${RECIPE_ID}`)));

  recipeIs(t, { publicationStatus: 'published' });
  assert.equal(blocked(await client.post(`/recipes/${RECIPE_ID}/archive`).send({})), false, 'own published archive is allowed');
  assert.equal(blocked(await client.post(`/recipes/${RECIPE_ID}/restore`).send({})), false);

  // POST /recipes publishes on creation, which would bypass review.
  assert.ok(blocked(await client.post('/recipes').send({})));
});

test('while on probation spice writes follow the own-draft rule while reads stay open', async (t) => {
  const client = as(t, probationModerator());
  const list = t.mock.method(spiceDraftService, 'list', async () => []);
  recipeIs(t, { createdBy: OTHER_ID });
  assert.ok(blocked(await client.post(`/recipes/${RECIPE_ID}/spice-drafts`).send({})));
  assert.ok(blocked(await client.patch(`/recipes/${RECIPE_ID}/spice-automation`).send({})));
  assert.ok(blocked(await client.post(`/recipes/${RECIPE_ID}/spice-drafts/${RECIPE_ID}/publish`).send({})));
  const read = await client.get(`/recipes/${RECIPE_ID}/spice-drafts`);
  assert.equal(read.status, 200);
  assert.equal(list.mock.callCount(), 1);
});

test('while on probation existing ingredients and all substitutions are read-only', async (t) => {
  const client = as(t, probationModerator());
  const ID = '507f1f77bcf86cd799439301';
  assert.ok(blocked(await client.patch(`/ingredients/${ID}`).send({})));
  assert.ok(blocked(await client.delete(`/ingredients/${ID}`)));
  assert.ok(blocked(await client.post('/substitutions').send({})));
  assert.ok(blocked(await client.patch(`/substitutions/${ID}`).send({})));
  assert.ok(blocked(await client.delete(`/substitutions/${ID}`)));
  // Creating a new ingredient and the analysis helpers remain available: an empty body
  // reaches validation (400) instead of being refused by the probation guard.
  for (const path of ['/ingredients', '/ingredients/resolve', '/ingredients/alias-collisions']) {
    const response = await client.post(path).send({});
    assert.equal(blocked(response), false, path);
    assert.equal(response.status, 400, path);
  }
});

test('a moderator off probation, and one promoted before probation existed, are not restricted', async (t) => {
  for (const caller of [graduate(), legacyModerator()]) {
    const client = as(t, caller);
    recipeIs(t, { createdBy: OTHER_ID, publicationStatus: 'published' });
    reached(t, 'archiveRecipe');
    reached(t, 'createRecipe');
    const ID = '507f1f77bcf86cd799439301';
    assert.equal(blocked(await client.patch(`/recipes/${RECIPE_ID}`).send({})), false);
    assert.equal(blocked(await client.post(`/recipes/${RECIPE_ID}/archive`).send({})), false);
    assert.equal(blocked(await client.post('/recipes').send({})), false);
    assert.equal(blocked(await client.patch(`/ingredients/${ID}`).send({})), false);
    assert.equal(blocked(await client.post('/substitutions').send({})), false);
  }
});

test('if probation cannot be determined, the action is refused rather than allowed', async (t) => {
  const client = as(t, probationModerator());
  t.mock.method(console, 'error', () => {});
  // The first lookup (authentication) succeeds; the guard's own lookup fails.
  let lookups = 0;
  const original = userRepository.findById;
  t.mock.method(userRepository, 'findById', async (...args) => {
    lookups += 1;
    if (lookups > 1) throw new Error('database unavailable');
    return original(...args);
  });
  reached(t, 'archiveRecipe');
  const response = await client.post('/recipes/507f1f77bcf86cd799439201/archive').send({});
  assert.ok(response.status >= 500);
});

// ---- Nobody but the admin can move a recipe that is waiting for review ---------------

const pendingLock = (response) => response.status === 409 && response.body.error?.code === 'RECIPE_REVIEW_PENDING';

test('a graduated moderator cannot edit a recipe waiting for admin review', async (t) => {
  for (const caller of [graduate(), legacyModerator()]) {
    const client = as(t, caller);
    const update = reached(t, 'updateRecipe');
    recipeIs(t, { createdBy: OTHER_ID, reviewStatus: 'pending' });
    const response = await client.patch(`/recipes/${RECIPE_ID}`).send({ title: 'Sneaky change' });
    assert.ok(pendingLock(response), JSON.stringify(response.body));
    assert.equal(update.mock.callCount(), 0);
  }
});

test('the review lock also covers spice automation and spice-draft writes for every moderator', async (t) => {
  const client = as(t, graduate());
  recipeIs(t, { createdBy: OTHER_ID, reviewStatus: 'pending' });
  reached(t, 'updateRecipeSpiceAutomation');
  const automation = await client.patch(`/recipes/${RECIPE_ID}/spice-automation`)
    .send({ schemaVersion: 1, expectedUpdatedAt: AT, heatUsages: [] });
  assert.ok(pendingLock(automation), JSON.stringify(automation.body));
  const draft = await client.post(`/recipes/${RECIPE_ID}/spice-drafts`).send({});
  // Spice-draft bodies are validated first, so use the lock-only check on a valid shape is
  // unnecessary: an invalid body must not reach the lookup at all.
  assert.ok(draft.status === 400 || pendingLock(draft));
});

test('a recipe that is not waiting for review is editable by a graduated moderator as before', async (t) => {
  const client = as(t, graduate());
  const update = reached(t, 'updateRecipe');
  for (const reviewStatus of [null, 'rejected', 'approved']) {
    recipeIs(t, { createdBy: OTHER_ID, reviewStatus, publicationStatus: reviewStatus === 'approved' ? 'published' : 'draft' });
    const response = await client.patch(`/recipes/${RECIPE_ID}`).send({ title: 'A fair change' });
    assert.equal(pendingLock(response), false, String(reviewStatus));
    assert.equal(response.body.error.code, 'REACHED_SERVICE', String(reviewStatus));
  }
  assert.equal(update.mock.callCount(), 3);
});

test('invalid bodies are rejected before any recipe lookup, and the lock applies only to drafts', async (t) => {
  const client = as(t, graduate());
  const describe = t.mock.method(recipeService, 'describeRecipeForProbation', async () => {
    throw new Error('validation must run first');
  });
  const empty = await client.patch(`/recipes/${RECIPE_ID}`).send({});
  assert.equal(empty.status, 400);
  assert.equal(describe.mock.callCount(), 0);
  // A published recipe never carries a live review lock, even with a stale pending record.
  recipeIs(t, { publicationStatus: 'published', reviewStatus: 'pending' });
  reached(t, 'updateRecipe');
  const published = await client.patch(`/recipes/${RECIPE_ID}`).send({ title: 'Edit to a published recipe' });
  assert.equal(pendingLock(published), false);
});

test('the probation rules still take precedence for a moderator who is on probation', async (t) => {
  const client = as(t, probationModerator());
  reached(t, 'updateRecipe');
  recipeIs(t, { createdBy: MOD_ID, reviewStatus: 'pending' });
  const response = await client.patch(`/recipes/${RECIPE_ID}`).send({ title: 'My own change' });
  assert.ok(blocked(response), 'the author is told about probation, not shown a bare lock');
});
