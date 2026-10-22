process.env.NODE_ENV = 'test';
process.env.PORT = '4040';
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
const communityRepository = require('../src/modules/community/community.repository');
const communityCommentRepository = require('../src/modules/community/community-comment.repository');
const communityReportRepository = require('../src/modules/community/community-report.repository');
const userService = require('../src/modules/users/user.service');
const auditService = require('../src/modules/audit/audit.service');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();
let audit;

test.beforeEach((t) => {
  audit = [];
  t.mock.method(auditService, 'insertV2', async (event) => { audit.push(event); return null; });
});

const ADMIN = '507f1f77bcf86cd799439005';
const SESSION_ADMIN = '507f1f77bcf86cd799439006';
const AUTHOR = '507f1f77bcf86cd799439001';
const REPORTER = '507f1f77bcf86cd799439003';
const SESSION_REPORTER = '507f1f77bcf86cd799439004';
const POST = '507f1f77bcf86cd799439011';
const COMMENT = '507f1f77bcf86cd799439031';
const NOW = new Date('2026-10-01T00:00:00.000Z');

function auth(t, { id, sessionId, role }) {
  t.mock.method(sessionRepository, 'findActiveById', async () => ({ _id: sessionId, userId: id, revokedAt: null }));
  t.mock.method(userRepository, 'findById', async () => ({
    _id: id, name: 'Someone', email: 'x@example.com', role, status: 'active',
  }));
  return `Bearer ${signAccessToken({ userId: id, sessionId, role })}`;
}

const adminAuth = (t) => auth(t, { id: ADMIN, sessionId: SESSION_ADMIN, role: 'admin' });

function post(overrides = {}) {
  return {
    _id: POST, authorId: AUTHOR, caption: 'Dinner is ready.', createdAt: NOW, removedAt: null,
    removedBy: null, removalReason: null, ...overrides,
  };
}

function mockDetailReads(t, { postDoc = post(), reports = [], comments = [] } = {}) {
  t.mock.method(communityRepository, 'findAnyById', async () => postDoc);
  t.mock.method(communityReportRepository, 'findByPostId', async () => reports);
  t.mock.method(communityCommentRepository, 'findAllByPostId', async () => comments);
  t.mock.method(communityReportRepository, 'countOpenForComments', async () => []);
  t.mock.method(userService, 'getPublicUsersByIds', async (ids) => ids.map((id) => ({ id, name: `User ${id.slice(-2)}` })));
}

test('moderation routes reject anonymous callers and non-admin roles', async (t) => {
  assert.equal((await request(app).get('/api/v1/admin/community/posts')).status, 401);
  for (const role of ['user', 'moderator']) {
    const token = auth(t, { id: REPORTER, sessionId: SESSION_REPORTER, role });
    for (const [method, path, body] of [
      ['get', '/api/v1/admin/community/posts'],
      ['get', `/api/v1/admin/community/posts/${POST}`],
      ['post', `/api/v1/admin/community/posts/${POST}/remove`, { reason: 'Spam content.' }],
      ['post', `/api/v1/admin/community/posts/${POST}/restore`, {}],
      ['post', `/api/v1/admin/community/comments/${COMMENT}/remove`, { reason: 'Spam content.' }],
    ]) {
      const response = await request(app)[method](path).set('Authorization', token).send(body);
      assert.equal(response.status, 403, `${role} ${method} ${path}`);
    }
  }
});

test('removing a post needs a valid reason, hides it, closes its reports, and is audited', async (t) => {
  const token = adminAuth(t);
  const removedDoc = post({ removedAt: NOW, removedBy: ADMIN, removalReason: 'Contains spam links.' });
  let marked;
  let resolved;
  mockDetailReads(t, { postDoc: removedDoc });
  t.mock.method(communityRepository, 'markRemoved', async (id, details) => { marked = { id, ...details }; return removedDoc; });
  t.mock.method(communityReportRepository, 'resolveOpen', async (filter, update) => { resolved = { filter, update }; });
  t.mock.method(communityReportRepository, 'summarizeOpenByPost', async () => ({ items: [], total: 0 }));

  for (const reason of ['', 'no', '!!!!!!', 'Bad‮text here', 'x'.repeat(501)]) {
    const rejected = await request(app).post(`/api/v1/admin/community/posts/${POST}/remove`)
      .set('Authorization', token).send({ reason });
    assert.equal(rejected.status, 400, JSON.stringify(reason));
  }
  assert.equal(marked, undefined);

  const response = await request(app).post(`/api/v1/admin/community/posts/${POST}/remove`)
    .set('Authorization', token).send({ reason: 'Contains spam links.' });
  assert.equal(response.status, 200);
  assert.equal(response.body.data.post.removed, true);
  assert.equal(marked.removalReason, 'Contains spam links.');
  assert.equal(String(marked.removedBy), ADMIN);
  assert.equal(resolved.update.status, 'actioned');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].eventType, 'community.post.removed');
  assert.equal(audit[0].actorRole, 'admin');
  assert.equal(String(audit[0].targetId), POST);
});

test('removing an already-removed post is a conflict and restoring a visible one too', async (t) => {
  const token = adminAuth(t);
  mockDetailReads(t);
  t.mock.method(communityRepository, 'markRemoved', async () => null);
  t.mock.method(communityRepository, 'markRestored', async () => null);
  const removed = await request(app).post(`/api/v1/admin/community/posts/${POST}/remove`)
    .set('Authorization', token).send({ reason: 'Contains spam links.' });
  assert.equal(removed.status, 409);
  assert.equal(removed.body.error.code, 'COMMUNITY_ALREADY_REMOVED');
  const restored = await request(app).post(`/api/v1/admin/community/posts/${POST}/restore`)
    .set('Authorization', token).send({});
  assert.equal(restored.status, 409);
  assert.equal(restored.body.error.code, 'COMMUNITY_NOT_REMOVED');
  assert.equal(audit.length, 0);
});

test('restoring a removed post and removing a comment are audited with the post id', async (t) => {
  const token = adminAuth(t);
  mockDetailReads(t);
  t.mock.method(communityRepository, 'markRestored', async () => post());
  t.mock.method(communityCommentRepository, 'findAnyById', async () => ({ _id: COMMENT, postId: POST }));
  t.mock.method(communityCommentRepository, 'markRemoved', async () => ({ _id: COMMENT, postId: POST }));
  t.mock.method(communityReportRepository, 'resolveOpen', async () => {});

  assert.equal((await request(app).post(`/api/v1/admin/community/posts/${POST}/restore`)
    .set('Authorization', token).send({})).status, 200);
  assert.equal((await request(app).post(`/api/v1/admin/community/comments/${COMMENT}/remove`)
    .set('Authorization', token).send({ reason: 'Harassing another user.' })).status, 200);

  assert.deepEqual(audit.map((event) => event.eventType), ['community.post.restored', 'community.comment.removed']);
  assert.equal(String(audit[1].metadata.postId), POST);
});

test('dismissing reports resolves them as dismissed and is audited', async (t) => {
  const token = adminAuth(t);
  mockDetailReads(t);
  let update;
  t.mock.method(communityReportRepository, 'resolveOpen', async (filter, value) => { update = value; });
  const response = await request(app).post(`/api/v1/admin/community/posts/${POST}/dismiss-reports`)
    .set('Authorization', token).send({});
  assert.equal(response.status, 200);
  assert.equal(update.status, 'dismissed');
  assert.equal(audit[0].eventType, 'community.reports.dismissed');
});

test('the reported queue lists the most reported posts first with open counts', async (t) => {
  const token = adminAuth(t);
  t.mock.method(communityReportRepository, 'summarizeOpenByPost', async () => ({
    items: [{ _id: POST, openReportCount: 3 }], total: 1,
  }));
  t.mock.method(communityRepository, 'findForModeration', async () => [post()]);
  t.mock.method(communityReportRepository, 'countOpenForPosts', async () => [{ _id: POST, openReportCount: 3 }]);
  t.mock.method(userService, 'getPublicUsersByIds', async (ids) => ids.map((id) => ({ id, name: 'Author' })));
  const response = await request(app).get('/api/v1/admin/community/posts?status=reported')
    .set('Authorization', token);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.posts[0].openReportCount, 3);
  assert.equal(response.body.data.posts[0].author.name, 'Author');
  assert.equal(response.body.data.pagination.total, 1);
  assert.equal((await request(app).get('/api/v1/admin/community/posts?status=bogus')
    .set('Authorization', token)).status, 400);
});

test('users can report another user\'s post once; own posts and removed posts cannot be reported', async (t) => {
  const token = auth(t, { id: REPORTER, sessionId: SESSION_REPORTER, role: 'user' });
  const created = [];
  let visiblePost = post();
  let createReport = async (doc) => { created.push(doc); return true; };
  t.mock.method(communityRepository, 'findById', async () => visiblePost);
  t.mock.method(communityReportRepository, 'createReport', async (doc) => createReport(doc));

  const ok = await request(app).post(`/api/v1/community/posts/${POST}/report`)
    .set('Authorization', token).send({ reason: 'spam', note: 'Looks like an ad.' });
  assert.equal(ok.status, 201);
  assert.equal(created.length, 1);
  assert.equal(created[0].targetType, 'post');

  const invalid = await request(app).post(`/api/v1/community/posts/${POST}/report`)
    .set('Authorization', token).send({ reason: 'because' });
  assert.equal(invalid.status, 400);

  createReport = async () => false;
  const repeat = await request(app).post(`/api/v1/community/posts/${POST}/report`)
    .set('Authorization', token).send({ reason: 'spam' });
  assert.equal(repeat.status, 201);

  visiblePost = post({ authorId: REPORTER });
  const own = await request(app).post(`/api/v1/community/posts/${POST}/report`)
    .set('Authorization', token).send({ reason: 'spam' });
  assert.equal(own.status, 400);
  assert.equal(own.body.error.code, 'COMMUNITY_SELF_REPORT_NOT_ALLOWED');

  visiblePost = null;
  const gone = await request(app).post(`/api/v1/community/posts/${POST}/report`)
    .set('Authorization', token).send({ reason: 'spam' });
  assert.equal(gone.status, 404);
});

test('user-facing post lookups use the visible-only predicate', (t) => {
  const Post = require('../src/modules/community/community-post.model');
  let captured;
  t.mock.method(Post, 'findOne', (value) => { captured = value; return null; });
  communityRepository.findById(POST);
  assert.deepEqual(captured, { _id: POST, removedAt: null });
  assert.equal(typeof communityRepository.findAnyById, 'function');
});

test('moderation detail includes the attached recipe photo so reviewers can see what was posted', async (t) => {
  const recipeService = require('../src/modules/recipes/recipe.service');
  const RECIPE = '507f1f77bcf86cd799439077';
  mockDetailReads(t, { postDoc: post({ recipeId: RECIPE }) });
  t.mock.method(recipeService, 'findUsableRecipeById', async () => ({ title: 'Adobo', imageUrl: 'https://img.example/adobo.jpg' }));
  const res = await request(app).get(`/api/v1/admin/community/posts/${POST}`).set('Authorization', adminAuth(t));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.post.recipe, { id: RECIPE, title: 'Adobo', imageUrl: 'https://img.example/adobo.jpg' });
});

test('a post without a recipe has recipe: null', async (t) => {
  mockDetailReads(t);
  const res = await request(app).get(`/api/v1/admin/community/posts/${POST}`).set('Authorization', adminAuth(t));
  assert.equal(res.body.data.post.recipe, null);
});
