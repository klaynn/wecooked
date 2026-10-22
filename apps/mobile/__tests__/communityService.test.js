jest.mock('../src/api/client', () => ({ api: { get: jest.fn(), post: jest.fn(), del: jest.fn() } }));

const { api } = require('../src/api/client');
const {
  listCommunityPosts,
  listFollowingCommunityPosts,
  listSavedCommunityPosts,
  createCommunityPost,
  getCommunityPost,
  createCommunityComment,
  deleteCommunityComment,
  deleteCommunityPost,
  listCommunityComments,
  setCommunityPostLiked,
  setCommunityAuthorFollowed,
  setCommunityPostBookmarked,
} = require('../src/api/communityService');

beforeEach(() => jest.clearAllMocks());

function publicComment(overrides = {}) {
  return {
    id: 'c1',
    body: 'Hello',
    author: { id: 'u1', name: 'User One', avatarUrl: null },
    createdAt: '2026-10-03T00:00:00.000Z',
    isOwner: true,
    ...overrides,
  };
}

function publicPost(overrides = {}) {
  return {
    id: 'p1',
    caption: 'Dinner',
    createdAt: '2026-10-03T00:00:00.000Z',
    author: { id: 'u1', name: 'User One', avatarUrl: null },
    recipeAttachment: null,
    likeCount: 0,
    likedByCurrentUser: false,
    commentCount: 0,
    isOwner: false,
    isFollowingAuthor: false,
    bookmarkedByCurrentUser: false,
    ...overrides,
  };
}

it('lists only page/limit and preserves the server feed envelope', async () => {
  const response = { posts: [publicPost()], pagination: { page: 2, limit: 20, total: 21, totalPages: 2 } };
  api.get.mockResolvedValue(response);
  await expect(listCommunityPosts({ page: 2, limit: 20, userId: 'never-send', sort: 'oldest' }))
    .resolves.toEqual(response);
  expect(api.get).toHaveBeenCalledWith('/community/posts', { query: { page: 2, limit: 20 } });
});

it('uses the exact Following endpoint with the same strict page/limit allowlist', async () => {
  const response = { posts: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  api.get.mockResolvedValue(response);
  await expect(listFollowingCommunityPosts({ page: 1, limit: 20, actor: 'never-send' }))
    .resolves.toEqual(response);
  expect(api.get).toHaveBeenCalledWith('/community/posts/following', { query: { page: 1, limit: 20 } });
});

it('uses the exact Saved endpoint with the same strict page/limit allowlist', async () => {
  const response = { posts: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  api.get.mockResolvedValue(response);
  await expect(listSavedCommunityPosts({ page: 1, limit: 20, userId: 'never-send' }))
    .resolves.toEqual(response);
  expect(api.get).toHaveBeenCalledWith('/community/posts/saved', { query: { page: 1, limit: 20 } });
});

it('uses encoded bodyless follow routes and requires the authoritative Boolean', async () => {
  api.post.mockResolvedValue({ following: true });
  api.del.mockResolvedValue({ following: false });
  await expect(setCommunityAuthorFollowed('user/id', true)).resolves.toEqual({ following: true });
  await expect(setCommunityAuthorFollowed('user/id', false)).resolves.toEqual({ following: false });
  expect(api.post).toHaveBeenCalledWith('/community/users/user%2Fid/follow');
  expect(api.del).toHaveBeenCalledWith('/community/users/user%2Fid/follow');
});

it.each([
  null,
  {},
  { following: 'yes' },
  { following: true, followerId: 'u1' },
])('rejects malformed successful follow responses', async (response) => {
  api.post.mockResolvedValue(response);
  await expect(setCommunityAuthorFollowed('u1', true)).rejects.toThrow('Invalid Community follow response.');
});

it.each([
  null,
  {},
  { posts: [], pagination: { page: 1 } },
  { posts: [publicPost({ isFollowingAuthor: undefined })], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } },
  { posts: [publicPost({ bookmarkedByCurrentUser: undefined })], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } },
  { posts: [publicPost({ bookmarkedByCurrentUser: 'yes' })], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } },
  { posts: [publicPost({ author: { id: 'u1', name: 'User', avatarUrl: null, email: 'private' } })], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } },
  { posts: [publicPost({ followerCount: 4 })], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } },
  { posts: [], pagination: { page: 2, limit: 20, total: 0, totalPages: 0 } },
  { posts: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0, cursor: null } },
])('rejects malformed successful feed envelopes and rows', async (response) => {
  api.get.mockResolvedValue(response);
  await expect(listCommunityPosts()).rejects.toThrow('Invalid Community feed response.');
});

it('creates with caption and optional recipeId only', async () => {
  api.post.mockResolvedValue({ post: publicPost() });
  await createCommunityPost({
    caption: 'Dinner',
    recipeId: 'r1',
    authorId: 'never-send',
    imageUrl: 'never-send',
    likeCount: 99,
  });
  expect(api.post).toHaveBeenCalledWith('/community/posts', {
    body: { caption: 'Dinner', recipeId: 'r1' },
  });
});

it('fetches one post by id and returns only the validated post', async () => {
  api.get.mockResolvedValue({ post: publicPost({ id: 'p9' }) });
  await expect(getCommunityPost('p9')).resolves.toEqual(expect.objectContaining({ id: 'p9', caption: 'Dinner' }));
  expect(api.get).toHaveBeenCalledWith('/community/posts/p9');
});

it('encodes the post id in the single-post path', async () => {
  api.get.mockResolvedValue({ post: publicPost() });
  await getCommunityPost('a/b?c');
  expect(api.get).toHaveBeenCalledWith('/community/posts/a%2Fb%3Fc');
});

it('rejects a malformed single-post response', async () => {
  api.get.mockResolvedValue({ post: { id: 'p1' } });
  await expect(getCommunityPost('p1')).rejects.toThrow();
  api.get.mockResolvedValue({ post: publicPost(), extra: true });
  await expect(getCommunityPost('p1')).rejects.toThrow();
  api.get.mockResolvedValue({ posts: [publicPost()] });
  await expect(getCommunityPost('p1')).rejects.toThrow();
});

it('omits recipeId for a text-only post', async () => {
  api.post.mockResolvedValue({ post: publicPost() });
  await createCommunityPost({ caption: 'Text only', recipeId: null });
  expect(api.post).toHaveBeenCalledWith('/community/posts', { body: { caption: 'Text only' } });
});

it('deletes an encoded post id and returns only confirmed success', async () => {
  api.del.mockResolvedValue({ deleted: true });
  await expect(deleteCommunityPost('post/id')).resolves.toBe(true);
  expect(api.del).toHaveBeenCalledWith('/community/posts/post%2Fid');
});

it('uses idempotent POST-like and DELETE-unlike state routes', async () => {
  api.post.mockResolvedValue({ liked: true, likeCount: 4 });
  api.del.mockResolvedValue({ liked: false, likeCount: 3 });
  await expect(setCommunityPostLiked('p1', true)).resolves.toEqual({ liked: true, likeCount: 4 });
  await expect(setCommunityPostLiked('p1', false)).resolves.toEqual({ liked: false, likeCount: 3 });
  expect(api.post).toHaveBeenCalledWith('/community/posts/p1/likes');
  expect(api.del).toHaveBeenCalledWith('/community/posts/p1/likes');
});

it('uses encoded bodyless bookmark routes and requires the requested authoritative Boolean', async () => {
  api.post.mockResolvedValue({ bookmarked: true });
  api.del.mockResolvedValue({ bookmarked: false });
  await expect(setCommunityPostBookmarked('post/id', true)).resolves.toEqual({ bookmarked: true });
  await expect(setCommunityPostBookmarked('post/id', false)).resolves.toEqual({ bookmarked: false });
  expect(api.post).toHaveBeenCalledWith('/community/posts/post%2Fid/bookmarks');
  expect(api.del).toHaveBeenCalledWith('/community/posts/post%2Fid/bookmarks');
});

it.each([
  null,
  {},
  { bookmarked: 'yes' },
  { bookmarked: false },
  { bookmarked: true, userId: 'u1' },
  { bookmarked: true, bookmarkCount: 1 },
])('rejects malformed or contradictory successful bookmark responses', async (response) => {
  api.post.mockResolvedValue(response);
  await expect(setCommunityPostBookmarked('p1', true))
    .rejects.toThrow('Invalid Community bookmark response.');
});

it('propagates create, like, and delete failures without fabricating success', async () => {
  const failure = new Error('offline');
  api.post.mockRejectedValue(failure);
  api.del.mockRejectedValue(failure);
  await expect(createCommunityPost({ caption: 'Draft' })).rejects.toBe(failure);
  await expect(setCommunityPostLiked('p1', true)).rejects.toBe(failure);
  await expect(deleteCommunityPost('p1')).rejects.toBe(failure);
});

it('lists comments with encoded post id, page/limit only, and server envelope', async () => {
  api.get.mockResolvedValue({
    comments: [publicComment()],
    commentCount: 8,
    pagination: { page: 2, limit: 3, total: 8, totalPages: 3 },
  });
  await expect(listCommunityComments('post/id', {
    page: 2,
    limit: 20,
    authorId: 'never-send',
    sort: 'oldest',
  })).resolves.toEqual({
    comments: [publicComment()],
    commentCount: 8,
    pagination: { page: 2, limit: 3, total: 8, totalPages: 3 },
  });
  expect(api.get).toHaveBeenCalledWith('/community/posts/post%2Fid/comments', {
    query: { page: 2, limit: 20 },
  });
});

it('creates a comment with body only and preserves authoritative result', async () => {
  api.post.mockResolvedValue({ comment: publicComment(), commentCount: 4 });
  await expect(createCommunityComment('post/id', 'Hello', {
    authorId: 'never-send',
  })).resolves.toEqual({ comment: publicComment(), commentCount: 4 });
  expect(api.post).toHaveBeenCalledWith('/community/posts/post%2Fid/comments', {
    body: { body: 'Hello' },
  });
});

it('deletes an encoded comment id and returns confirmed state/count', async () => {
  api.del.mockResolvedValue({ deleted: true, commentCount: 2 });
  await expect(deleteCommunityComment('comment/id')).resolves.toEqual({
    deleted: true,
    commentCount: 2,
  });
  expect(api.del).toHaveBeenCalledWith('/community/comments/comment%2Fid');
});

it('propagates comment list/create/delete failures', async () => {
  const failure = new Error('offline');
  api.get.mockRejectedValue(failure);
  api.post.mockRejectedValue(failure);
  api.del.mockRejectedValue(failure);
  await expect(listCommunityComments('p1')).rejects.toBe(failure);
  await expect(createCommunityComment('p1', 'Draft')).rejects.toBe(failure);
  await expect(deleteCommunityComment('c1')).rejects.toBe(failure);
});

it.each([
  ['missing comments', { commentCount: 0, pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }],
  ['malformed comment', { comments: [{ id: 'c1' }], commentCount: 1, pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }],
  ['malformed author', { comments: [publicComment({ author: { id: 'u1' } })], commentCount: 1, pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }],
  ['malformed pagination', { comments: [], commentCount: 0, pagination: { page: 1 } }],
  ['pagination with an extra key', { comments: [], commentCount: 0, pagination: { page: 1, limit: 20, total: 0, totalPages: 0, cursor: null } }],
  ['inconsistent total', { comments: [], commentCount: 2, pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }],
  ['inconsistent pages', { comments: [], commentCount: 21, pagination: { page: 1, limit: 20, total: 21, totalPages: 1 } }],
])('rejects a malformed successful comment list: %s', async (_name, response) => {
  api.get.mockResolvedValue(response);
  await expect(listCommunityComments('p1')).rejects.toThrow('Invalid Community comment response.');
});

it.each([
  null,
  {},
  'comment',
  publicComment({ body: '' }),
  publicComment({ body: ' '.repeat(2) }),
  publicComment({ body: 'x'.repeat(1001) }),
  publicComment({ createdAt: null }),
  publicComment({ createdAt: 'not-a-date' }),
  publicComment({ isOwner: 'yes' }),
])('rejects a malformed successful create comment shape', async (comment) => {
  api.post.mockResolvedValue({ comment, commentCount: 1 });
  await expect(createCommunityComment('p1', 'Draft')).rejects.toThrow('Invalid Community comment response.');
});

it('rejects malformed authoritative create/delete counts and delete confirmation', async () => {
  api.post.mockResolvedValue({ comment: publicComment(), commentCount: -1 });
  api.del
    .mockResolvedValueOnce({ deleted: false, commentCount: 0 })
    .mockResolvedValueOnce({ deleted: true, commentCount: 1.5 });
  await expect(createCommunityComment('p1', 'Draft')).rejects.toThrow('Invalid Community comment response.');
  await expect(deleteCommunityComment('c1')).rejects.toThrow('Invalid Community comment response.');
  await expect(deleteCommunityComment('c1')).rejects.toThrow('Invalid Community comment response.');
});

it('reports an encoded post or comment id with only the chosen reason', async () => {
  const { reportCommunityPost, reportCommunityComment } = require('../src/api/communityService');
  api.post.mockResolvedValue({ reported: true });
  await expect(reportCommunityPost('post/id', 'spam')).resolves.toBe(true);
  expect(api.post).toHaveBeenCalledWith('/community/posts/post%2Fid/report', { body: { reason: 'spam' } });
  await expect(reportCommunityComment('c1', 'harassment')).resolves.toBe(true);
  expect(api.post).toHaveBeenLastCalledWith('/community/comments/c1/report', { body: { reason: 'harassment' } });
});

it('rejects a malformed report response and propagates failures', async () => {
  const { reportCommunityPost } = require('../src/api/communityService');
  api.post.mockResolvedValue({ reported: false });
  await expect(reportCommunityPost('p1', 'spam')).rejects.toThrow();
  const failure = new Error('offline');
  api.post.mockRejectedValue(failure);
  await expect(reportCommunityPost('p1', 'spam')).rejects.toBe(failure);
});
