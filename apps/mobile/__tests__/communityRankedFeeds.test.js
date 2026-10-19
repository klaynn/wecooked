jest.mock('../src/api/client', () => ({ api: { get: jest.fn() } }));

const { api } = require('../src/api/client');
const {
  listForYouCommunityPosts,
  listTrendingCommunityPosts,
} = require('../src/api/communityService');

const rankedPost = {
  id: 'post-1',
  caption: 'A good dinner',
  createdAt: '2026-10-18T12:00:00.000Z',
  author: { id: 'author-1', name: 'Cook One', avatarUrl: null },
  recipeAttachment: null,
  likeCount: 3,
  likedByCurrentUser: false,
  commentCount: 2,
  isOwner: false,
  isFollowingAuthor: true,
  bookmarkedByCurrentUser: false,
};

beforeEach(() => jest.clearAllMocks());

it('requests Trending with only limit and opaque cursor and preserves server order', async () => {
  const response = {
    posts: [rankedPost, { ...rankedPost, id: 'post-2' }],
    pagination: { page: 2, limit: 20, total: 21, totalPages: 2 },
    nextCursor: null,
  };
  api.get.mockResolvedValue(response);

  await expect(listTrendingCommunityPosts({
    limit: 20,
    cursor: 'opaque-cursor',
    page: 99,
    viewerId: 'never-send',
    sort: 'client-controlled',
  })).resolves.toEqual(response);

  expect(api.get).toHaveBeenCalledWith('/community/posts/trending', {
    query: { limit: 20, cursor: 'opaque-cursor' },
  });
});

it('requests For You without a cursor for the first page', async () => {
  const response = {
    posts: [rankedPost],
    pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    nextCursor: null,
  };
  api.get.mockResolvedValue(response);

  await expect(listForYouCommunityPosts({ limit: 20 })).resolves.toEqual(response);

  expect(api.get).toHaveBeenCalledWith('/community/posts/for-you', { query: { limit: 20 } });
});

it.each([
  { posts: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } },
  { posts: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 }, nextCursor: 4 },
  {
    posts: [{ ...rankedPost, score: 5 }],
    pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    nextCursor: null,
  },
  {
    posts: [rankedPost],
    pagination: { page: 1, limit: 20, total: 1, totalPages: 1, cursor: 'leak' },
    nextCursor: null,
  },
])('rejects malformed ranked-feed payloads', async (payload) => {
  api.get.mockResolvedValue(payload);
  await expect(listTrendingCommunityPosts()).rejects.toThrow('Invalid Community feed response.');
});
