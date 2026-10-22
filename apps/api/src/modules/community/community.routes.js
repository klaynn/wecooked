const { Router } = require('express');
const communityController = require('./community.controller');
const { validate } = require('../../middleware/validate.middleware');
const { authenticate } = require('../../middleware/authenticate.middleware');
const {
  listCommunityPostsSchema,
  listCommunityRankedPostsSchema,
  createCommunityPostSchema,
  communityPostParamsSchema,
  getCommunityPostSchema,
  listCommunityCommentsSchema,
  createCommunityCommentSchema,
  communityCommentParamsSchema,
  communityFollowSchema,
  communityBookmarkSchema,
  reportPostSchema,
  reportCommentSchema,
} = require('./community.validation');
const { communityReportRateLimiter } = require('../../middleware/rate-limiter');

const router = Router();

router.get('/posts', authenticate, validate(listCommunityPostsSchema), communityController.listPosts);
router.get('/posts/trending', authenticate, validate(listCommunityRankedPostsSchema), communityController.listTrendingPosts);
router.get('/posts/for-you', authenticate, validate(listCommunityRankedPostsSchema), communityController.listForYouPosts);
router.get(
  '/posts/following',
  authenticate,
  validate(listCommunityPostsSchema),
  communityController.listFollowingPosts
);
router.get(
  '/posts/saved',
  authenticate,
  validate(listCommunityPostsSchema),
  communityController.listSavedPosts
);
// Registered after the fixed /posts/* feed routes so ":postId" can never shadow them.
router.get('/posts/:postId', authenticate, validate(getCommunityPostSchema), communityController.getPost);
router.post(
  '/users/:userId/follow',
  authenticate,
  validate(communityFollowSchema),
  communityController.followUser
);
router.delete(
  '/users/:userId/follow',
  authenticate,
  validate(communityFollowSchema),
  communityController.unfollowUser
);
router.post('/posts', authenticate, validate(createCommunityPostSchema), communityController.createPost);
router.delete(
  '/posts/:postId',
  authenticate,
  validate(communityPostParamsSchema),
  communityController.deletePost
);
router.post(
  '/posts/:postId/likes',
  authenticate,
  validate(communityPostParamsSchema),
  communityController.likePost
);
router.delete(
  '/posts/:postId/likes',
  authenticate,
  validate(communityPostParamsSchema),
  communityController.unlikePost
);
router.post(
  '/posts/:postId/bookmarks',
  authenticate,
  validate(communityBookmarkSchema),
  communityController.bookmarkPost
);
router.delete(
  '/posts/:postId/bookmarks',
  authenticate,
  validate(communityBookmarkSchema),
  communityController.unbookmarkPost
);
router.get(
  '/posts/:postId/comments',
  authenticate,
  validate(listCommunityCommentsSchema),
  communityController.listComments
);
router.post(
  '/posts/:postId/comments',
  authenticate,
  validate(createCommunityCommentSchema),
  communityController.createComment
);
router.post(
  '/posts/:postId/report',
  authenticate,
  communityReportRateLimiter,
  validate(reportPostSchema),
  communityController.reportPost
);
router.post(
  '/comments/:commentId/report',
  authenticate,
  communityReportRateLimiter,
  validate(reportCommentSchema),
  communityController.reportComment
);
router.delete(
  '/comments/:commentId',
  authenticate,
  validate(communityCommentParamsSchema),
  communityController.deleteComment
);

module.exports = router;
