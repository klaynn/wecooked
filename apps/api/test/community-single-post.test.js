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
const communityLikeRepository = require('../src/modules/community/community-like.repository');
const communityCommentRepository = require('../src/modules/community/community-comment.repository');
const communityFollowRepository = require('../src/modules/community/community-follow.repository');
const communityBookmarkRepository = require('../src/modules/community/community-bookmark.repository');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();

const USER_A = '507f1f77bcf86cd799439001';
const SESSION_A = '507f1f77bcf86cd799439002';
const USER_B = '507f1f77bcf86cd799439003';
const POST_A = '507f1f77bcf86cd799439011';
const CREATED_AT = new Date('2026-09-13T08:00:00.000Z');

function mockAuth(t) {
  t.mock.method(sessionRepository, 'findActiveById', async () => ({ _id: SESSION_A, userId: USER_A, revokedAt: null }));
  t.mock.method(userRepository, 'findById', async () => ({
    _id: USER_A, name: 'User A', email: 'private@example.com', role: 'user', status: 'active',
  }));
  return `Bearer ${signAccessToken({ userId: USER_A, sessionId: SESSION_A, role: 'user' })}`;
}

function mockPostContext(t, post, { likes = [], comments = [] } = {}) {
  t.mock.method(communityRepository, 'findById', async (id) => (String(id) === POST_A ? post : null));
  t.mock.method(userRepository, 'findPublicByIds', async () => [
    { _id: USER_B, name: 'User B', email: 'secret-b@example.com', role: 'admin' },
  ]);
  t.mock.method(communityLikeRepository, 'getMetadataForPosts', async () => likes);
  t.mock.method(communityCommentRepository, 'getCountsForPosts', async () => comments);
  t.mock.method(communityFollowRepository, 'findFollowedUserIdsAmong', async () => []);
  t.mock.method(communityBookmarkRepository, 'findBookmarkedPostIdsAmong', async () => []);
}

const post = () => ({ _id: POST_A, authorId: USER_B, caption: 'Dinner is ready.', createdAt: CREATED_AT, updatedAt: CREATED_AT });

test('GET /community/posts/:postId returns one post in the same safe shape as a feed item', async (t) => {
  const auth = mockAuth(t);
  mockPostContext(t, post(), {
    likes: [{ _id: POST_A, likeCount: 3, likedByCurrentUser: true }],
    comments: [{ _id: POST_A, commentCount: 7 }],
  });

  const response = await request(app).get(`/api/v1/community/posts/${POST_A}`).set('Authorization', auth);

  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.body.data), ['post']);
  const { post: body } = response.body.data;
  assert.equal(body.id, POST_A);
  assert.equal(body.caption, 'Dinner is ready.');
  assert.deepEqual(body.author, { id: USER_B, name: 'User B', avatarUrl: null });
  assert.equal(body.likeCount, 3);
  assert.equal(body.likedByCurrentUser, true);
  assert.equal(body.commentCount, 7);
  assert.equal(body.isOwner, false);
  assert.equal(body.recipeAttachment, null);
  assert.equal(JSON.stringify(response.body).includes('secret-b@example.com'), false);
  assert.equal(JSON.stringify(response.body).includes('role'), false);
});

test('GET /community/posts/:postId derives ownership from the authenticated viewer', async (t) => {
  const auth = mockAuth(t);
  mockPostContext(t, { ...post(), authorId: USER_A });
  t.mock.method(userRepository, 'findPublicByIds', async () => [{ _id: USER_A, name: 'User A' }]);

  const response = await request(app).get(`/api/v1/community/posts/${POST_A}`).set('Authorization', auth);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.post.isOwner, true);
});

test('GET /community/posts/:postId is 404 for a missing or removed post', async (t) => {
  const auth = mockAuth(t);
  mockPostContext(t, null);

  const response = await request(app).get(`/api/v1/community/posts/${POST_A}`).set('Authorization', auth);

  assert.equal(response.status, 404);
  assert.equal(response.body.error.code, 'COMMUNITY_POST_NOT_FOUND');
});

test('GET /community/posts/:postId requires authentication before any validation or lookup', async (t) => {
  const lookup = t.mock.method(communityRepository, 'findById', async () => post());

  const anonymous = await request(app).get(`/api/v1/community/posts/${POST_A}`);
  const malformed = await request(app).get('/api/v1/community/posts/not-an-id');

  assert.equal(anonymous.status, 401);
  assert.equal(malformed.status, 401);
  assert.equal(lookup.mock.callCount(), 0);
});

test('GET /community/posts/:postId rejects a malformed id and any query field', async (t) => {
  const auth = mockAuth(t);
  const lookup = t.mock.method(communityRepository, 'findById', async () => post());

  const malformed = await request(app).get('/api/v1/community/posts/not-an-id').set('Authorization', auth);
  const extra = await request(app).get(`/api/v1/community/posts/${POST_A}?authorId=${USER_A}`).set('Authorization', auth);

  assert.equal(malformed.status, 400);
  assert.equal(extra.status, 400);
  assert.equal(lookup.mock.callCount(), 0);
});

test('the fixed feed routes are not shadowed by the :postId route', async (t) => {
  const auth = mockAuth(t);
  t.mock.method(communityRepository, 'findMany', async () => []);
  t.mock.method(communityRepository, 'countPosts', async () => 0);
  const lookup = t.mock.method(communityRepository, 'findById', async () => post());

  const feed = await request(app).get('/api/v1/community/posts').set('Authorization', auth);

  assert.equal(feed.status, 200);
  assert.equal(lookup.mock.callCount(), 0);
});
