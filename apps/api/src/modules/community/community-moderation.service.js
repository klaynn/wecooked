const communityRepository = require('./community.repository');
const communityCommentRepository = require('./community-comment.repository');
const communityReportRepository = require('./community-report.repository');
const userService = require('../users/user.service');
const recipeService = require('../recipes/recipe.service');
const auditService = require('../audit/audit.service');
const { AppError } = require('../../shared/errors/app-error');

function postNotFoundError() {
  return new AppError('Community post not found.', { statusCode: 404, code: 'COMMUNITY_POST_NOT_FOUND' });
}

function commentNotFoundError() {
  return new AppError('Community comment not found.', { statusCode: 404, code: 'COMMUNITY_COMMENT_NOT_FOUND' });
}

function stateConflict(removed) {
  return new AppError(
    removed ? 'This content is already removed.' : 'This content is not removed.',
    { statusCode: 409, code: removed ? 'COMMUNITY_ALREADY_REMOVED' : 'COMMUNITY_NOT_REMOVED' }
  );
}

function auditActor(actor) {
  return {
    actorKind: 'verified_user', actorUserId: actor.userId, actorRole: 'admin', actorSessionId: actor.sessionId,
    outcome: 'success', reasonCode: null,
  };
}

async function publicUsersById(ids) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const users = await userService.getPublicUsersByIds(unique);
  return new Map(users.map((user) => [user.id, user]));
}

// Posts have no photo of their own; the only image a reviewer can see is the attached recipe's photo.
// A recipe that is no longer available simply has no summary.
async function recipeSummariesById(posts) {
  const ids = [...new Set(posts.filter((post) => post.recipeId).map((post) => String(post.recipeId)))];
  const entries = await Promise.all(ids.map(async (id) => {
    try {
      const recipe = await recipeService.findUsableRecipeById(id);
      return [id, recipe ? { id, title: recipe.title, imageUrl: recipe.imageUrl ?? null } : null];
    } catch {
      return [id, null];
    }
  }));
  return new Map(entries);
}

function toModerationPost(post, { author, removedBy, openReportCount, commentCount = null, recipe = null }) {
  return {
    id: String(post._id),
    caption: post.caption,
    createdAt: post.createdAt,
    recipeId: post.recipeId ? String(post.recipeId) : null,
    recipe,
    author: author ? { id: author.id, name: author.name } : { id: String(post.authorId), name: null },
    openReportCount,
    commentCount,
    removed: Boolean(post.removedAt),
    removedAt: post.removedAt ?? null,
    removalReason: post.removalReason ?? null,
    removedBy: post.removedBy ? { id: String(post.removedBy), name: removedBy?.name ?? null } : null,
  };
}

async function listPosts({ status, page, limit }) {
  const skip = (page - 1) * limit;
  let posts;
  let total;
  if (status === 'reported') {
    const summary = await communityReportRepository.summarizeOpenByPost({ skip, limit });
    total = summary.total;
    const found = await communityRepository.findForModeration(
      { _id: { $in: summary.items.map((row) => row._id) } }, { skip: 0, limit: summary.items.length || 1 }
    );
    const byId = new Map(found.map((post) => [String(post._id), post]));
    posts = summary.items.map((row) => byId.get(String(row._id))).filter(Boolean);
  } else {
    const filter = status === 'removed' ? { removedAt: { $ne: null } } : {};
    [posts, total] = await Promise.all([
      communityRepository.findForModeration(filter, { skip, limit }),
      communityRepository.countForModeration(filter),
    ]);
  }
  const ids = posts.map((post) => post._id);
  const [counts, users, recipes] = await Promise.all([
    communityReportRepository.countOpenForPosts(ids),
    publicUsersById(posts.flatMap((post) => [post.authorId, post.removedBy])),
    recipeSummariesById(posts),
  ]);
  const countById = new Map(counts.map((row) => [String(row._id), row.openReportCount]));
  return {
    items: posts.map((post) => toModerationPost(post, {
      author: users.get(String(post.authorId)),
      removedBy: users.get(String(post.removedBy)),
      openReportCount: countById.get(String(post._id)) || 0,
      recipe: post.recipeId ? recipes.get(String(post.recipeId)) ?? null : null,
    })),
    total,
    page,
    limit,
  };
}

async function getPostDetail(postId) {
  const post = await communityRepository.findAnyById(postId);
  if (!post) throw postNotFoundError();
  const [reports, comments] = await Promise.all([
    communityReportRepository.findByPostId(post._id),
    communityCommentRepository.findAllByPostId(post._id),
  ]);
  const [users, commentReportCounts, recipes] = await Promise.all([
    publicUsersById([
      post.authorId, post.removedBy,
      ...reports.map((report) => report.reporterId),
      ...comments.flatMap((comment) => [comment.authorId, comment.removedBy]),
    ]),
    communityReportRepository.countOpenForComments(comments.map((comment) => comment._id)),
    recipeSummariesById([post]),
  ]);
  const commentCounts = new Map(commentReportCounts.map((row) => [String(row._id), row.openReportCount]));
  const openReportCount = reports.filter((report) => report.status === 'open').length;
  return {
    post: toModerationPost(post, {
      author: users.get(String(post.authorId)),
      removedBy: users.get(String(post.removedBy)),
      openReportCount,
      commentCount: comments.filter((comment) => !comment.removedAt).length,
      recipe: post.recipeId ? recipes.get(String(post.recipeId)) ?? null : null,
    }),
    reports: reports.map((report) => ({
      id: String(report._id),
      targetType: report.targetType,
      targetId: String(report.targetId),
      reason: report.reason,
      note: report.note ?? null,
      status: report.status,
      createdAt: report.createdAt,
      reporter: { id: String(report.reporterId), name: users.get(String(report.reporterId))?.name ?? null },
    })),
    comments: comments.map((comment) => ({
      id: String(comment._id),
      body: comment.body,
      createdAt: comment.createdAt,
      author: { id: String(comment.authorId), name: users.get(String(comment.authorId))?.name ?? null },
      openReportCount: commentCounts.get(String(comment._id)) || 0,
      removed: Boolean(comment.removedAt),
      removedAt: comment.removedAt ?? null,
      removalReason: comment.removalReason ?? null,
      removedBy: comment.removedBy
        ? { id: String(comment.removedBy), name: users.get(String(comment.removedBy))?.name ?? null } : null,
    })),
  };
}

async function removePost(postId, { reason }, actor) {
  const existing = await communityRepository.findAnyById(postId);
  if (!existing) throw postNotFoundError();
  const now = new Date();
  const removed = await communityRepository.markRemoved(postId, {
    removedBy: actor.userId, removalReason: reason, now,
  });
  if (!removed) throw stateConflict(true);
  await communityReportRepository.resolveOpen(
    { postId: removed._id }, { status: 'actioned', resolvedBy: actor.userId, resolvedAt: now }
  );
  await auditService.insertV2({
    eventType: 'community.post.removed', ...auditActor(actor),
    targetType: 'community_post', targetId: removed._id, metadata: {},
  });
  return getPostDetail(postId);
}

async function restorePost(postId, actor) {
  const existing = await communityRepository.findAnyById(postId);
  if (!existing) throw postNotFoundError();
  const restored = await communityRepository.markRestored(postId);
  if (!restored) throw stateConflict(false);
  await auditService.insertV2({
    eventType: 'community.post.restored', ...auditActor(actor),
    targetType: 'community_post', targetId: restored._id, metadata: {},
  });
  return getPostDetail(postId);
}

async function removeComment(commentId, { reason }, actor) {
  const existing = await communityCommentRepository.findAnyById(commentId);
  if (!existing) throw commentNotFoundError();
  const now = new Date();
  const removed = await communityCommentRepository.markRemoved(commentId, {
    removedBy: actor.userId, removalReason: reason, now,
  });
  if (!removed) throw stateConflict(true);
  await communityReportRepository.resolveOpen(
    { targetType: 'comment', targetId: removed._id },
    { status: 'actioned', resolvedBy: actor.userId, resolvedAt: now }
  );
  await auditService.insertV2({
    eventType: 'community.comment.removed', ...auditActor(actor),
    targetType: 'community_comment', targetId: removed._id, metadata: { postId: removed.postId },
  });
  return getPostDetail(removed.postId);
}

async function restoreComment(commentId, actor) {
  const existing = await communityCommentRepository.findAnyById(commentId);
  if (!existing) throw commentNotFoundError();
  const restored = await communityCommentRepository.markRestored(commentId);
  if (!restored) throw stateConflict(false);
  await auditService.insertV2({
    eventType: 'community.comment.restored', ...auditActor(actor),
    targetType: 'community_comment', targetId: restored._id, metadata: { postId: restored.postId },
  });
  return getPostDetail(restored.postId);
}

// The reviewer looked and found nothing wrong: close every open report on the post and its comments.
async function dismissReports(postId, actor) {
  const existing = await communityRepository.findAnyById(postId);
  if (!existing) throw postNotFoundError();
  await communityReportRepository.resolveOpen(
    { postId: existing._id }, { status: 'dismissed', resolvedBy: actor.userId, resolvedAt: new Date() }
  );
  await auditService.insertV2({
    eventType: 'community.reports.dismissed', ...auditActor(actor),
    targetType: 'community_post', targetId: existing._id, metadata: {},
  });
  return getPostDetail(postId);
}

module.exports = {
  listPosts, getPostDetail, removePost, restorePost, removeComment, restoreComment, dismissReports,
};
