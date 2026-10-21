const moderationService = require('./community-moderation.service');
const { sendSuccess } = require('../../shared/http/response');
const { asyncHandler } = require('../../shared/http/async-handler');

function actorOf(req) {
  return { userId: req.auth.userId, sessionId: req.auth.sessionId };
}

const listPosts = asyncHandler(async (req, res) => {
  const { status, page, limit } = req.validated.query;
  const result = await moderationService.listPosts({ status, page, limit });
  sendSuccess(res, {
    posts: result.items,
    pagination: { page, limit, total: result.total, totalPages: Math.ceil(result.total / limit) },
  });
});

const getPost = asyncHandler(async (req, res) => {
  sendSuccess(res, await moderationService.getPostDetail(req.validated.params.postId));
});

const removePost = asyncHandler(async (req, res) => {
  sendSuccess(res, await moderationService.removePost(
    req.validated.params.postId, { reason: req.validated.body.reason }, actorOf(req)
  ));
});

const restorePost = asyncHandler(async (req, res) => {
  sendSuccess(res, await moderationService.restorePost(req.validated.params.postId, actorOf(req)));
});

const dismissReports = asyncHandler(async (req, res) => {
  sendSuccess(res, await moderationService.dismissReports(req.validated.params.postId, actorOf(req)));
});

const removeComment = asyncHandler(async (req, res) => {
  sendSuccess(res, await moderationService.removeComment(
    req.validated.params.commentId, { reason: req.validated.body.reason }, actorOf(req)
  ));
});

const restoreComment = asyncHandler(async (req, res) => {
  sendSuccess(res, await moderationService.restoreComment(req.validated.params.commentId, actorOf(req)));
});

module.exports = { listPosts, getPost, removePost, restorePost, dismissReports, removeComment, restoreComment };
