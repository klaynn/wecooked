const communityService = require('./community.service');
const { toPublicCommunityPost, toPublicCommunityComment } = require('./community.serializer');
const { sendSuccess } = require('../../shared/http/response');
const { asyncHandler } = require('../../shared/http/async-handler');

function toPagination({ page, limit, total }) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

const listPosts = asyncHandler(async (req, res) => {
  const { page, limit } = req.validated.query;
  const result = await communityService.listPosts({
    viewerId: req.auth.userId,
    page,
    limit,
  });
  sendSuccess(res, {
    posts: result.items.map(toPublicCommunityPost),
    pagination: toPagination({ page, limit, total: result.total }),
  });
});

const getPost = asyncHandler(async (req, res) => {
  const item = await communityService.getPost({ viewerId: req.auth.userId, postId: req.params.postId });
  sendSuccess(res, { post: toPublicCommunityPost(item) });
});

const listFollowingPosts = asyncHandler(async (req, res) => {
  const { page, limit } = req.validated.query;
  const result = await communityService.listFollowingPosts({
    viewerId: req.auth.userId,
    page,
    limit,
  });
  sendSuccess(res, {
    posts: result.items.map(toPublicCommunityPost),
    pagination: toPagination({ page, limit, total: result.total }),
  });
});

const listSavedPosts = asyncHandler(async (req, res) => {
  const { page, limit } = req.validated.query;
  const result = await communityService.listSavedPosts({ viewerId: req.auth.userId, page, limit });
  sendSuccess(res, {
    posts: result.items.map(toPublicCommunityPost),
    pagination: toPagination({ page, limit, total: result.total }),
  });
});

function listRankedPosts(feedType) {
  return asyncHandler(async (req, res) => {
    const { limit, cursor } = req.validated.query;
    const result = await communityService.listRankedPosts({
      viewerId: req.auth.userId,
      feedType,
      limit,
      cursor,
    });
    sendSuccess(res, {
      posts: result.items.map(toPublicCommunityPost),
      pagination: result.pagination,
      nextCursor: result.nextCursor,
    });
  });
}

const listTrendingPosts = listRankedPosts('trending');
const listForYouPosts = listRankedPosts('for-you');

const followUser = asyncHandler(async (req, res) => {
  sendSuccess(res, await communityService.followUser(req.auth.userId, req.params.userId));
});

const unfollowUser = asyncHandler(async (req, res) => {
  sendSuccess(res, await communityService.unfollowUser(req.auth.userId, req.params.userId));
});

const createPost = asyncHandler(async (req, res) => {
  const result = await communityService.createPost(req.auth.userId, req.validated.body, {
    role: req.auth.role, sessionId: req.auth.sessionId,
  });
  sendSuccess(res, { post: toPublicCommunityPost(result) }, 201);
});

const deletePost = asyncHandler(async (req, res) => {
  await communityService.deletePost(req.auth.userId, req.params.postId, {
    role: req.auth.role, sessionId: req.auth.sessionId,
  });
  sendSuccess(res, { deleted: true });
});

const likePost = asyncHandler(async (req, res) => {
  const state = await communityService.likePost(req.auth.userId, req.params.postId);
  sendSuccess(res, state);
});

const unlikePost = asyncHandler(async (req, res) => {
  const state = await communityService.unlikePost(req.auth.userId, req.params.postId);
  sendSuccess(res, state);
});

const bookmarkPost = asyncHandler(async (req, res) => {
  sendSuccess(res, await communityService.bookmarkPost(req.auth.userId, req.params.postId));
});

const unbookmarkPost = asyncHandler(async (req, res) => {
  sendSuccess(res, await communityService.unbookmarkPost(req.auth.userId, req.params.postId));
});

const listComments = asyncHandler(async (req, res) => {
  const { page, limit } = req.validated.query;
  const result = await communityService.listComments({
    viewerId: req.auth.userId,
    postId: req.params.postId,
    page,
    limit,
  });
  sendSuccess(res, {
    comments: result.items.map(toPublicCommunityComment),
    commentCount: result.total,
    pagination: toPagination({ page, limit, total: result.total }),
  });
});

const createComment = asyncHandler(async (req, res) => {
  const result = await communityService.createComment(
    req.auth.userId,
    req.params.postId,
    req.validated.body,
    { role: req.auth.role, sessionId: req.auth.sessionId }
  );
  sendSuccess(res, {
    comment: toPublicCommunityComment(result.item),
    commentCount: result.commentCount,
  }, 201);
});

const deleteComment = asyncHandler(async (req, res) => {
  const result = await communityService.deleteComment(req.auth.userId, req.params.commentId, {
    role: req.auth.role, sessionId: req.auth.sessionId,
  });
  sendSuccess(res, result);
});

const reportPost = asyncHandler(async (req, res) => {
  sendSuccess(res, await communityService.reportPost(req.auth.userId, req.validated.params.postId, req.validated.body), 201);
});

const reportComment = asyncHandler(async (req, res) => {
  sendSuccess(res, await communityService.reportComment(req.auth.userId, req.validated.params.commentId, req.validated.body), 201);
});

module.exports = {
  reportPost,
  reportComment,
  listPosts,
  getPost,
  listFollowingPosts,
  listSavedPosts,
  listTrendingPosts,
  listForYouPosts,
  followUser,
  unfollowUser,
  createPost,
  deletePost,
  likePost,
  unlikePost,
  bookmarkPost,
  unbookmarkPost,
  listComments,
  createComment,
  deleteComment,
};
