process.env.NODE_ENV = 'test';
process.env.PORT = '4040';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');

const { createApp } = require('../src/app');
const communityRepository = require('../src/modules/community/community.repository');
const communityLikeRepository = require('../src/modules/community/community-like.repository');
const communityCommentRepository = require('../src/modules/community/community-comment.repository');
const communityFollowRepository = require('../src/modules/community/community-follow.repository');
const communityBookmarkRepository = require('../src/modules/community/community-bookmark.repository');
const communityFeedSnapshotRepository = require('../src/modules/community/community-feed-snapshot.repository');
const communityService = require('../src/modules/community/community.service');
const CommunityPost = require('../src/modules/community/community-post.model');
const CommunityFeedSnapshot = require('../src/modules/community/community-feed-snapshot.model');
const userService = require('../src/modules/users/user.service');
const sessionRepository = require('../src/modules/sessions/session.repository');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();

const VIEWER = '507f1f77bcf86cd799439001';
const AUTHOR_A = '507f1f77bcf86cd799439002';
const AUTHOR_B = '507f1f77bcf86cd799439003';
const SNAPSHOT = '507f1f77bcf86cd799439099';
const IDS = [
  '507f1f77bcf86cd799439011',
  '507f1f77bcf86cd799439012',
  '507f1f77bcf86cd799439013',
];

function post(id, authorId = AUTHOR_A) {
  return { _id: id, authorId, caption: `Post ${id}`, createdAt: new Date('2026-10-18T12:00:00.000Z') };
}

function candidate(id, score, authorId = AUTHOR_A, createdAt = new Date('2026-10-18T12:00:00.000Z')) {
  return { _id: id, authorId, score, createdAt };
}

function wirePageDependencies(t, posts, { activeAuthorIds } = {}) {
  const eligibleAuthors = activeAuthorIds || [...new Set(posts.map((entry) => String(entry.authorId)))];
  t.mock.method(communityRepository, 'findByIds', async (ids) =>
    ids.map((id) => posts.find((entry) => String(entry._id) === String(id))).filter(Boolean));
  t.mock.method(userService, 'getActivePublicUsersByIds', async (ids) =>
    ids.filter((id) => eligibleAuthors.includes(String(id)))
      .map((id) => ({ id: String(id), name: `Author ${id}`, avatarUrl: null })));
  t.mock.method(userService, 'getPublicUsersByIds', async () => []);
  t.mock.method(communityLikeRepository, 'getMetadataForPosts', async () => []);
  t.mock.method(communityCommentRepository, 'getCountsForPosts', async () => []);
  t.mock.method(communityFollowRepository, 'findFollowedUserIdsAmong', async () => []);
  t.mock.method(communityBookmarkRepository, 'findBookmarkedPostIdsAmong', async () => []);
}

function wireSnapshot(t, snapshotState = {}) {
  const stored = {
    _id: SNAPSHOT,
    viewerId: VIEWER,
    feedType: 'trending',
    postIds: [],
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    ...snapshotState,
  };
  let created;
  const deletes = [];
  t.mock.method(communityFeedSnapshotRepository, 'deleteForViewerFeed', async (viewerId, feedType) => {
    deletes.push({ viewerId, feedType });
  });
  t.mock.method(communityFeedSnapshotRepository, 'create', async (data) => {
    Object.assign(stored, data);
    created = stored;
    return created;
  });
  t.mock.method(communityFeedSnapshotRepository, 'findByIdForViewer', async (id, viewerId, feedType) => {
    if (String(id) !== String(stored._id) || String(viewerId) !== VIEWER || feedType !== stored.feedType) return null;
    return stored;
  });
  return { stored, deletes, created: () => created };
}

function cursor(offset = 0) {
  return Buffer.from(JSON.stringify({ snapshotId: SNAPSHOT, offset })).toString('base64url');
}

function authenticatedRequest(t) {
  const sessionId = '507f1f77bcf86cd799439098';
  t.mock.method(sessionRepository, 'findActiveById', async () => ({
    _id: sessionId,
    userId: VIEWER,
    revokedAt: null,
    securityGeneration: 0,
  }));
  t.mock.method(userService, 'getUserById', async () => ({
    _id: VIEWER,
    role: 'user',
    status: 'active',
    sessionGeneration: 0,
  }));
  return `Bearer ${signAccessToken({ userId: VIEWER, sessionId, role: 'user' })}`;
}

test('ranked-feed endpoints require the existing authenticated session', async (t) => {
  t.mock.method(console, 'error', () => {});
  let calls = 0;
  t.mock.method(communityService, 'listRankedPosts', async () => {
    calls += 1;
    return { items: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 }, nextCursor: null };
  });

  for (const path of ['/api/v1/community/posts/trending', '/api/v1/community/posts/for-you']) {
    const response = await request(app).get(path);
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_TOKEN_MISSING');
  }
  assert.equal(calls, 0);
});

test('ranked-feed endpoints pass the authenticated viewer, mode, and opaque cursor to the service', async (t) => {
  const calls = [];
  const auth = authenticatedRequest(t);
  const rankedItem = {
    post: { _id: IDS[0], caption: 'Ranked post', createdAt: new Date('2026-10-18T12:00:00.000Z') },
    author: { id: AUTHOR_A, name: 'Author A', avatarUrl: null },
    recipeAttachment: null,
    likeCount: 2,
    likedByCurrentUser: false,
    commentCount: 1,
    isOwner: false,
    isFollowingAuthor: true,
    bookmarkedByCurrentUser: false,
    score: 3,
  };
  t.mock.method(communityService, 'listRankedPosts', async (params) => {
    calls.push(params);
    return {
      items: [rankedItem],
      pagination: { page: 1, limit: params.limit, total: 1, totalPages: 1 },
      nextCursor: null,
    };
  });

  const trending = await request(app).get('/api/v1/community/posts/trending?limit=3&cursor=opaque')
    .set('Authorization', auth);
  const forYou = await request(app).get('/api/v1/community/posts/for-you?limit=3&cursor=opaque')
    .set('Authorization', auth);

  assert.equal(trending.status, 200);
  assert.equal(forYou.status, 200);
  assert.deepEqual(calls, [
    { viewerId: VIEWER, feedType: 'trending', limit: 3, cursor: 'opaque' },
    { viewerId: VIEWER, feedType: 'for-you', limit: 3, cursor: 'opaque' },
  ]);
  assert.deepEqual(Object.keys(trending.body.data.posts[0]).sort(), [
    'author', 'bookmarkedByCurrentUser', 'caption', 'commentCount', 'createdAt', 'id',
    'isFollowingAuthor', 'isOwner', 'likeCount', 'likedByCurrentUser', 'recipeAttachment',
  ].sort());
  assert.equal(JSON.stringify(trending.body).includes('score'), false);
  assert.deepEqual(trending.body.data.pagination, { page: 1, limit: 3, total: 1, totalPages: 1 });
  assert.equal(trending.body.data.posts[0].caption, 'Ranked post');
});

test('ranked-feed query validation rejects offset pagination and unapproved parameters', async (t) => {
  t.mock.method(console, 'error', () => {});
  const auth = authenticatedRequest(t);
  let calls = 0;
  t.mock.method(communityService, 'listRankedPosts', async () => {
    calls += 1;
    return { items: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 }, nextCursor: null };
  });

  for (const path of [
    '/api/v1/community/posts/trending?page=2',
    '/api/v1/community/posts/for-you?limit=20&viewerId=other',
    '/api/v1/community/posts/trending?limit=101',
  ]) {
    const response = await request(app).get(path).set('Authorization', auth);
    assert.equal(response.status, 400, path);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR', path);
  }
  assert.equal(calls, 0);
});

test('Trending freezes seven-day score order, caps the snapshot, and advances an opaque cursor', async (t) => {
  const candidates = [
    candidate(IDS[0], 2, AUTHOR_A),
    candidate(IDS[1], 8, AUTHOR_A),
    candidate(IDS[2], 8, AUTHOR_B),
  ];
  const posts = candidates.map((row) => post(row._id, row.authorId));
  const snapshot = wireSnapshot(t);
  wirePageDependencies(t, posts);
  let window;
  t.mock.method(communityRepository, 'findRankedCandidates', async (query) => {
    window = query;
    return candidates;
  });

  const first = await communityService.listRankedPosts({ viewerId: VIEWER, feedType: 'trending', limit: 2 });
  assert.equal(window.until.getTime() - window.since.getTime(), 7 * 24 * 60 * 60 * 1000);
  assert.deepEqual(snapshot.created().postIds.map(String), [IDS[2], IDS[1], IDS[0]]);
  assert.equal(snapshot.created().viewerId, VIEWER);
  assert.equal(snapshot.created().feedType, 'trending');
  assert.deepEqual(snapshot.deletes, [{ viewerId: VIEWER, feedType: 'trending' }]);
  assert.equal(snapshot.created().expiresAt.getTime() - window.until.getTime(), 15 * 60 * 1000);
  assert.deepEqual(first.items.map(({ post: row }) => String(row._id)), [IDS[2], IDS[1]]);
  assert.deepEqual(first.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 });
  assert.equal(JSON.parse(Buffer.from(first.nextCursor, 'base64url').toString()).offset, 2);

  const second = await communityService.listRankedPosts({
    viewerId: VIEWER, feedType: 'trending', limit: 2, cursor: first.nextCursor,
  });
  assert.deepEqual(second.items.map(({ post: row }) => String(row._id)), [IDS[0]]);
  assert.equal(second.nextCursor, null);
});

test('For You puts followed authors first while retaining Trending order within each group', async (t) => {
  const candidates = [
    candidate(IDS[0], 10, AUTHOR_A),
    candidate(IDS[1], 7, AUTHOR_B),
    candidate(IDS[2], 4, AUTHOR_A),
  ];
  const posts = candidates.map((row) => post(row._id, row.authorId));
  const snapshot = wireSnapshot(t, { feedType: 'for-you' });
  wirePageDependencies(t, posts);
  t.mock.method(communityRepository, 'findRankedCandidates', async () => candidates);
  t.mock.method(communityFollowRepository, 'findFollowedUserIds', async () => [AUTHOR_B]);

  await communityService.listRankedPosts({ viewerId: VIEWER, feedType: 'for-you', limit: 20 });

  assert.deepEqual(snapshot.created().postIds.map(String), [IDS[1], IDS[0], IDS[2]]);
});

test('For You with no follows uses the unpartitioned Trending order', async (t) => {
  const candidates = [candidate(IDS[0], 1), candidate(IDS[1], 5)];
  const snapshot = wireSnapshot(t, { feedType: 'for-you' });
  wirePageDependencies(t, candidates.map((row) => post(row._id, row.authorId)));
  t.mock.method(communityRepository, 'findRankedCandidates', async () => candidates);
  t.mock.method(communityFollowRepository, 'findFollowedUserIds', async () => []);

  await communityService.listRankedPosts({ viewerId: VIEWER, feedType: 'for-you', limit: 20 });

  assert.deepEqual(snapshot.created().postIds.map(String), [IDS[1], IDS[0]]);
});

test('snapshot construction stores no more than 500 ranked post ids', async (t) => {
  const candidates = Array.from({ length: 503 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId((index + 1).toString(16).padStart(24, '0')),
    authorId: AUTHOR_A,
    score: 503 - index,
    createdAt: new Date('2026-10-18T12:00:00.000Z'),
  }));
  const snapshot = wireSnapshot(t);
  wirePageDependencies(t, candidates.slice(0, 20).map((row) => post(row._id, row.authorId)));
  t.mock.method(communityRepository, 'findRankedCandidates', async () => candidates);

  await communityService.listRankedPosts({ viewerId: VIEWER, feedType: 'trending', limit: 20 });

  assert.equal(snapshot.created().postIds.length, 500);
});

test('deleted posts and newly inactive authors are omitted while the snapshot cursor advances', async (t) => {
  const candidates = [
    candidate(IDS[0], 4, AUTHOR_A),
    candidate(IDS[1], 3, AUTHOR_B),
    candidate(IDS[2], 2, AUTHOR_B),
    candidate('507f1f77bcf86cd799439014', 1, AUTHOR_A),
  ];
  const posts = [post(IDS[0], AUTHOR_A), post(IDS[2], AUTHOR_B), post(candidates[3]._id, AUTHOR_A)];
  const snapshot = wireSnapshot(t);
  wirePageDependencies(t, posts, { activeAuthorIds: [AUTHOR_A] });
  t.mock.method(communityRepository, 'findRankedCandidates', async () => candidates);

  const first = await communityService.listRankedPosts({ viewerId: VIEWER, feedType: 'trending', limit: 3 });
  assert.deepEqual(first.items.map(({ post: row }) => String(row._id)), [IDS[0]]);
  assert.equal(JSON.parse(Buffer.from(first.nextCursor, 'base64url').toString()).offset, 3);

  const second = await communityService.listRankedPosts({
    viewerId: VIEWER, feedType: 'trending', limit: 3, cursor: first.nextCursor,
  });
  assert.deepEqual(second.items.map(({ post: row }) => String(row._id)), [candidates[3]._id]);
  assert.equal(second.nextCursor, null);
  assert.equal(snapshot.created().postIds.length, 4);
});

test('expired snapshots are rejected explicitly', async (t) => {
  wirePageDependencies(t, []);
  wireSnapshot(t, { expiresAt: new Date(Date.now() - 1) });
  await assert.rejects(
    communityService.listRankedPosts({ viewerId: VIEWER, feedType: 'trending', limit: 20, cursor: cursor() }),
    (error) => error.statusCode === 410 && error.code === 'COMMUNITY_FEED_SNAPSHOT_EXPIRED'
  );
});

test('another viewer cannot continue a snapshot they do not own', async (t) => {
  wireSnapshot(t);
  await assert.rejects(
    communityService.listRankedPosts({
      viewerId: '507f1f77bcf86cd799439009', feedType: 'trending', limit: 20, cursor: cursor(),
    }),
    (error) => error.statusCode === 410 && error.code === 'COMMUNITY_FEED_SNAPSHOT_EXPIRED'
  );
});

test('malformed continuation cursor is rejected before snapshot access', async (t) => {
  let lookedUp = false;
  t.mock.method(communityFeedSnapshotRepository, 'findByIdForViewer', async () => {
    lookedUp = true;
    return null;
  });
  await assert.rejects(
    communityService.listRankedPosts({ viewerId: VIEWER, feedType: 'trending', limit: 20, cursor: 'bad' }),
    (error) => error.statusCode === 400 && error.code === 'COMMUNITY_FEED_CURSOR_INVALID'
  );
  assert.equal(lookedUp, false);
});

test('ranking aggregation uses the selected time window, current likes/comments, and active authors', async (t) => {
  let pipeline;
  t.mock.method(CommunityPost, 'aggregate', async (stages) => {
    pipeline = stages;
    return [];
  });
  const since = new Date('2026-10-12T00:00:00.000Z');
  const until = new Date('2026-10-19T00:00:00.000Z');

  await communityRepository.findRankedCandidates({ since, until });

  assert.deepEqual(pipeline[0], { $match: { createdAt: { $gte: since, $lte: until }, removedAt: null } });
  assert.equal(pipeline[1].$lookup.from, require('../src/modules/community/community-post-like.model').collection.name);
  assert.equal(pipeline[2].$lookup.from, require('../src/modules/community/community-comment.model').collection.name);
  const authorLookup = pipeline.find((stage) => stage.$lookup?.as === 'eligibleAuthor').$lookup;
  assert.ok(authorLookup.pipeline.some((stage) => stage.$match?.status === 'active'
    && stage.$match?.deactivatedAt === null));
  assert.deepEqual(pipeline.at(-1).$project.score.$add, [
    { $ifNull: [{ $arrayElemAt: ['$likeRows.count', 0] }, 0] },
    { $ifNull: [{ $arrayElemAt: ['$commentRows.count', 0] }, 0] },
  ]);
});

test('snapshot model declares TTL retention and the viewer/feed lookup index', () => {
  const indexes = CommunityFeedSnapshot.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.expiresAt === 1 && options.expireAfterSeconds === 0));
  assert.ok(indexes.some(([keys]) => keys.viewerId === 1 && keys.feedType === 1
    && keys.createdAt === -1 && keys._id === -1));
});
