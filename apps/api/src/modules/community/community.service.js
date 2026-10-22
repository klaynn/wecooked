const mongoose = require('mongoose');
const communityRepository = require('./community.repository');
const communityLikeRepository = require('./community-like.repository');
const communityCommentRepository = require('./community-comment.repository');
const communityFollowRepository = require('./community-follow.repository');
const communityBookmarkRepository = require('./community-bookmark.repository');
const communityReportRepository = require('./community-report.repository');
const staffNotifications = require('../notifications/staff-notification.service');
const communityFeedSnapshotRepository = require('./community-feed-snapshot.repository');
const User = require('../users/user.model');
const notificationRepository = require('../notifications/notification.repository');
const deliveryRepository = require('../notifications/notification-delivery.repository');
const deliveryService = require('../notifications/notification-delivery.service');
const { markFollowCommitted } = require('../notifications/notification-delivery.pump');
const notificationProducers = require('../notifications/notification-producer.service');
const recipeService = require('../recipes/recipe.service');
const userService = require('../users/user.service');
const auditService = require('../audit/audit.service');
const { AppError } = require('../../shared/errors/app-error');

const DUPLICATE_KEY_ERROR_CODE = 11000;
const RANKED_FEED_SNAPSHOT_TTL_MS = 15 * 60 * 1000;
const RANKED_FEED_MAX_POSTS = 500;

function postNotFoundError() {
  return new AppError('Community post not found.', {
    statusCode: 404,
    code: 'COMMUNITY_POST_NOT_FOUND',
  });
}

function recipeNotFoundError() {
  return new AppError('Recipe not found.', { statusCode: 404, code: 'RECIPE_NOT_FOUND' });
}

function commentNotFoundError() {
  return new AppError('Community comment not found.', {
    statusCode: 404,
    code: 'COMMUNITY_COMMENT_NOT_FOUND',
  });
}

function followTargetNotFoundError() {
  return new AppError('Community follow target not found.', {
    statusCode: 404,
    code: 'COMMUNITY_FOLLOW_TARGET_NOT_FOUND',
  });
}

function selfFollowError() {
  return new AppError('You cannot follow yourself.', {
    statusCode: 400,
    code: 'COMMUNITY_SELF_FOLLOW_NOT_ALLOWED',
  });
}

function canonicalId(value) {
  return new mongoose.Types.ObjectId(value).toString();
}

async function resolvePage(posts, viewerId, { activeAuthorsOnly = false } = {}) {
  const authorIds = [...new Set(posts.map((post) => String(post.authorId)))];
  const recipeIds = [
    ...new Set(posts.filter((post) => post.recipeId).map((post) => String(post.recipeId))),
  ];

  const postIds = posts.map((post) => post._id);
  const [authors, recipes, likeMetadata, commentCounts, followedAuthorIds, bookmarkedPostIds] = await Promise.all([
    activeAuthorsOnly
      ? userService.getActivePublicUsersByIds(authorIds)
      : userService.getPublicUsersByIds(authorIds),
    Promise.all(
      recipeIds.map(async (recipeId) => ({
        recipeId,
        recipe: await recipeService.findUsableRecipeById(recipeId),
      }))
    ),
    communityLikeRepository.getMetadataForPosts(
      postIds,
      viewerId
    ),
    communityCommentRepository.getCountsForPosts(postIds),
    communityFollowRepository.findFollowedUserIdsAmong(viewerId, authorIds),
    communityBookmarkRepository.findBookmarkedPostIdsAmong(viewerId, postIds),
  ]);

  const authorsById = new Map(authors.map((author) => [author.id, author]));
  const recipesById = new Map(recipes.map((entry) => [entry.recipeId, entry.recipe]));
  const likesByPostId = new Map(
    likeMetadata.map((entry) => [
      String(entry._id),
      {
        likeCount: entry.likeCount,
        likedByCurrentUser: entry.likedByCurrentUser === true,
      },
    ])
  );
  const commentsByPostId = new Map(
    commentCounts.map((entry) => [String(entry._id), entry.commentCount])
  );
  const followedAuthorIdSet = new Set(followedAuthorIds.map(String));
  const bookmarkedPostIdSet = new Set(bookmarkedPostIds.map(String));

  return posts.map((post) => {
    const recipeId = post.recipeId ? String(post.recipeId) : null;
    const recipe = recipeId ? recipesById.get(recipeId) || null : null;
    const likes = likesByPostId.get(String(post._id)) || {
      likeCount: 0,
      likedByCurrentUser: false,
    };

    return {
      post,
      author: authorsById.get(String(post.authorId)) || null,
      recipeAttachment:
        recipeId === null ? null : { isAvailable: recipe !== null, recipe },
      ...likes,
      commentCount: commentsByPostId.get(String(post._id)) || 0,
      isOwner: String(post.authorId) === String(viewerId),
      isFollowingAuthor: String(post.authorId) !== String(viewerId)
        && followedAuthorIdSet.has(String(post.authorId)),
      bookmarkedByCurrentUser: bookmarkedPostIdSet.has(String(post._id)),
    };
  });
}

function compareRankedCandidates(left, right) {
  return right.score - left.score
    || right.createdAt.getTime() - left.createdAt.getTime()
    || String(right._id).localeCompare(String(left._id));
}

function encodeRankedCursor(snapshotId, offset) {
  return Buffer.from(JSON.stringify({ snapshotId: String(snapshotId), offset })).toString('base64url');
}

function decodeRankedCursor(cursor) {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!value || Object.keys(value).sort().join('|') !== 'offset|snapshotId'
      || !mongoose.isValidObjectId(value.snapshotId)
      || !Number.isInteger(value.offset) || value.offset < 0 || value.offset > RANKED_FEED_MAX_POSTS) {
      throw new Error('invalid');
    }
    return value;
  } catch {
    throw new AppError('Community feed cursor is invalid. Refresh the feed.', {
      statusCode: 400, code: 'COMMUNITY_FEED_CURSOR_INVALID',
    });
  }
}

function expiredRankedSnapshotError() {
  return new AppError('This Community feed has expired. Refresh to continue.', {
    statusCode: 410, code: 'COMMUNITY_FEED_SNAPSHOT_EXPIRED',
  });
}

async function listRankedPosts({ viewerId, feedType, limit, cursor }) {
  const viewer = canonicalId(viewerId);
  let snapshot;
  let offset = 0;

  if (cursor) {
    const decoded = decodeRankedCursor(cursor);
    offset = decoded.offset;
    snapshot = await communityFeedSnapshotRepository.findByIdForViewer(
      decoded.snapshotId, viewer, feedType
    );
    if (!snapshot || snapshot.expiresAt.getTime() <= Date.now()) throw expiredRankedSnapshotError();
  } else {
    const snapshotAt = new Date();
    const since = new Date(snapshotAt.getTime() - 7 * 24 * 60 * 60 * 1000);
    const [candidates, followedIds] = await Promise.all([
      communityRepository.findRankedCandidates({ since, until: snapshotAt }),
      feedType === 'for-you'
        ? communityFollowRepository.findFollowedUserIds(viewer)
        : Promise.resolve([]),
    ]);
    candidates.sort(compareRankedCandidates);
    if (feedType === 'for-you' && followedIds.length > 0) {
      const followed = new Set(followedIds.map(String));
      candidates.sort((left, right) => Number(followed.has(String(right.authorId)))
        - Number(followed.has(String(left.authorId))) || compareRankedCandidates(left, right));
    }
    await communityFeedSnapshotRepository.deleteForViewerFeed(viewer, feedType);
    snapshot = await communityFeedSnapshotRepository.create({
      viewerId: viewer,
      feedType,
      postIds: candidates.slice(0, RANKED_FEED_MAX_POSTS).map((post) => post._id),
      expiresAt: new Date(snapshotAt.getTime() + RANKED_FEED_SNAPSHOT_TTL_MS),
    });
  }

  const ids = snapshot.postIds.slice(offset, offset + limit);
  const postsFound = await communityRepository.findByIds(ids);
  const postsById = new Map(postsFound.map((post) => [String(post._id), post]));
  const orderedPosts = ids.map((id) => postsById.get(String(id))).filter(Boolean);
  const resolved = await resolvePage(orderedPosts, viewer, { activeAuthorsOnly: true });
  const items = resolved.filter((item) => item.author !== null);
  const nextOffset = offset + ids.length;
  const nextCursor = nextOffset < snapshot.postIds.length
    ? encodeRankedCursor(snapshot._id, nextOffset)
    : null;
  const total = snapshot.postIds.length;
  const page = Math.floor(offset / limit) + 1;
  return {
    items,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    nextCursor,
  };
}

async function listPosts({ viewerId, page, limit }) {
  const skip = (page - 1) * limit;
  const [posts, total] = await Promise.all([
    communityRepository.findMany({ skip, limit }),
    communityRepository.countPosts(),
  ]);
  return { items: await resolvePage(posts, viewerId), total, page, limit };
}

// One visible post in the same shape as a feed item. Notification taps resolve their target through this.
async function getPost({ viewerId, postId }) {
  const post = await assertPostExists(postId);
  const [item] = await resolvePage([post], viewerId);
  return item;
}

async function listFollowingPosts({ viewerId, page, limit }) {
  const followedIds = await communityFollowRepository.findFollowedUserIds(viewerId);
  const existingAuthors = await userService.getPublicUsersByIds(followedIds);
  const authorIds = existingAuthors.map((author) => author.id);
  if (authorIds.length === 0) return { items: [], total: 0, page, limit };
  const skip = (page - 1) * limit;
  const [posts, total] = await Promise.all([
    communityRepository.findManyByAuthorIds(authorIds, { skip, limit }),
    communityRepository.countPostsByAuthorIds(authorIds),
  ]);
  return { items: await resolvePage(posts, viewerId), total, page, limit };
}

async function listSavedPosts({ viewerId, page, limit }) {
  const skip = (page - 1) * limit;
  const { posts, total } = await communityBookmarkRepository.findSavedPosts(viewerId, { skip, limit });
  return { items: await resolvePage(posts, viewerId), total, page, limit };
}

async function createPost(authorId, { caption, recipeId }, actor = {}) {
  let recipe = null;
  if (recipeId) {
    recipe = await recipeService.findUsableRecipeById(recipeId);
    if (!recipe) throw recipeNotFoundError();
  }

  const post = await communityRepository.createPost({
    authorId,
    caption,
    ...(recipeId ? { recipeId } : {}),
  });
  await auditService.insertV2({
    eventType: 'community.post.created', actorKind: 'verified_user',
    actorUserId: authorId, actorRole: actor.role, actorSessionId: actor.sessionId,
    targetType: 'community_post', targetId: post._id, outcome: 'success',
    reasonCode: null, metadata: {},
  });
  const [author] = await userService.getPublicUsersByIds([authorId]);

  return {
    post,
    author: author || null,
    recipeAttachment: recipeId ? { isAvailable: true, recipe } : null,
    likeCount: 0,
    likedByCurrentUser: false,
    commentCount: 0,
    isOwner: true,
    isFollowingAuthor: false,
    bookmarkedByCurrentUser: false,
  };
}

async function followUser(followerId, followedUserId) {
  const follower = canonicalId(followerId);
  const target = canonicalId(followedUserId);
  if (follower === target) throw selfFollowError();
  const deadline = Date.now() + 5000;
  const remainingBudgetMs = () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new AppError('Follow producer timed out.', {
        statusCode: 503, code: 'COMMUNITY_FOLLOW_PRODUCER_TIMEOUT',
      });
    }
    return Math.min(1500, remaining);
  };
  const sourceFollowId = new mongoose.Types.ObjectId();
  const session = await mongoose.startSession({ defaultTimeoutMS: remainingBudgetMs() });
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let commitStarted = false;
      try {
        session.startTransaction({
          readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
          maxCommitTimeMS: Math.min(2000, remainingBudgetMs()),
        });
        const readTime = remainingBudgetMs();
        const recipient = await User.findOne({
          _id: target, status: 'active', deactivatedAt: null,
        }).session(session).setOptions({ maxTimeMS: readTime, timeoutMS: readTime });
        remainingBudgetMs();
        if (!recipient) throw followTargetNotFoundError();

        const existing = await communityFollowRepository.findPair(follower, target, session, remainingBudgetMs);
        remainingBudgetMs();
        if (existing) {
          remainingBudgetMs();
          const commitTime = remainingBudgetMs();
          commitStarted = true;
          await session.commitTransaction({ timeoutMS: commitTime });
          return { following: true };
        }
        const follow = await communityFollowRepository.createFollow({
          _id: sourceFollowId, followerId: follower, followedUserId: target,
        }, session, remainingBudgetMs);
        remainingBudgetMs();
        if (String(follow?._id) !== String(sourceFollowId)
          || String(follow?.followerId) !== follower
          || String(follow?.followedUserId) !== target
          || String(recipient._id) !== String(follow.followedUserId)) {
          throw new AppError('Follow recipient lineage is inconsistent.', {
            statusCode: 503, code: 'COMMUNITY_FOLLOW_LINEAGE_INVALID',
          });
        }
        await deliveryService.createForFollow({
          sourceFollowId: follow._id, followerId: follow.followerId,
          recipientId: follow.followedUserId,
          recipient, session, now: new Date(), deadline, remaining: remainingBudgetMs,
        });
        remainingBudgetMs();
        const commitTime = remainingBudgetMs();
        commitStarted = true;
        await session.commitTransaction({ timeoutMS: commitTime });
        markFollowCommitted();
        return { following: true };
      } catch (error) {
        if (commitStarted || error?.hasErrorLabel?.('UnknownTransactionCommitResult')) {
          try {
            // Reconciliation may outlive the producer budget: a commit that
            // reached Mongo cannot safely be described as rolled back.
            const [follow, inbox] = await Promise.all([
              communityFollowRepository.findById(sourceFollowId, 1000),
              notificationRepository.findByEventKey(target, `communityFollow:${sourceFollowId}`, 1000),
            ]);
            const delivery = inbox ? await deliveryRepository.findByNotificationId(inbox._id, 1000) : null;
            if (follow && inbox && delivery
              && String(follow.followerId) === follower
              && String(follow.followedUserId) === target
              && String(inbox.recipientId) === target
              && String(delivery.recipientId) === target
              && String(delivery.followerId) === follower
              && String(delivery.sourceFollowId) === String(sourceFollowId)) {
              markFollowCommitted();
              return { following: true };
            }
          } catch (_) {
            // A failed read cannot establish a rollback after commit started.
          }
          throw new AppError('Follow outcome could not be confirmed.', {
            statusCode: 503, code: 'COMMUNITY_FOLLOW_COMMIT_UNCONFIRMED',
          });
        }
        if (session.inTransaction()) {
          try {
            await session.abortTransaction({ timeoutMS: Math.max(1, Math.min(1000, deadline - Date.now())) });
          } catch (_) {
            throw new AppError('Follow abort outcome could not be confirmed.', {
              statusCode: 503, code: 'COMMUNITY_FOLLOW_ABORT_UNCONFIRMED',
            });
          }
        }
        if (Date.now() >= deadline) remainingBudgetMs();
        if (isExactFollowDuplicate(error)) {
          const current = await communityFollowRepository.findPair(follower, target, null, remainingBudgetMs);
          if (current) return { following: true };
        }
        if (error?.hasErrorLabel?.('TransientTransactionError') && attempt < 2) continue;
        throw error;
      }
    }
    throw new AppError('Follow could not be completed.', { statusCode: 503, code: 'COMMUNITY_FOLLOW_RETRY_EXHAUSTED' });
  } finally {
    try {
      await session.endSession({ timeoutMS: Math.max(1, Math.min(1000, deadline - Date.now())) });
    } catch (_) {
      // Cleanup timeout cannot change a previously confirmed commit or the
      // explicit unconfirmed outcome reported by the transaction path.
    }
  }
}

function isExactFollowDuplicate(error) {
  return error?.code === DUPLICATE_KEY_ERROR_CODE
    && Object.keys(error.keyPattern || {}).join(',') === 'followerId,followedUserId'
    && error.keyPattern.followerId === 1
    && error.keyPattern.followedUserId === 1;
}

async function unfollowUser(followerId, followedUserId) {
  const follower = canonicalId(followerId);
  const target = canonicalId(followedUserId);
  if (follower === target) throw selfFollowError();
  await communityFollowRepository.deleteFollow(follower, target);
  return { following: false };
}

async function deletePost(authorId, postId, actor = {}) {
  const deleted = await communityRepository.deleteOwnedById(postId, authorId);
  if (!deleted) throw postNotFoundError();
  await auditService.insertV2({
    eventType: 'community.post.deleted', actorKind: 'verified_user',
    actorUserId: authorId, actorRole: actor.role, actorSessionId: actor.sessionId,
    targetType: 'community_post', targetId: deleted._id, outcome: 'success',
    reasonCode: null, metadata: {},
  });
  await Promise.all([
    communityLikeRepository.deleteByPostId(deleted._id),
    communityCommentRepository.deleteByPostId(deleted._id),
    communityBookmarkRepository.deleteByPostId(deleted._id),
  ]);
  return deleted;
}

async function assertPostExists(postId) {
  const post = await communityRepository.findById(postId);
  if (!post) throw postNotFoundError();
  return post;
}

async function likePost(userId, postId) {
  const post = await assertPostExists(postId);
  try {
    await communityLikeRepository.createLike({ postId, userId });
  } catch (error) {
    // POST expresses the desired state, so both an existing row and a
    // concurrent unique-index race are deterministic success.
    if (!error || error.code !== DUPLICATE_KEY_ERROR_CODE) throw error;
  }
  // Close the create-vs-delete race: if deletion landed after the first
  // existence check, remove this viewer's relation so no orphan survives.
  const stillExists = await communityRepository.findById(postId);
  if (!stillExists) {
    await communityLikeRepository.deleteByPostAndUser(postId, userId);
    throw postNotFoundError();
  }
  // Best effort and idempotent per (post, liker); never delays or fails the like.
  void notificationProducers.notifyCommunityLike({ postId, postAuthorId: post.authorId, likerId: userId });
  return { liked: true, likeCount: await communityLikeRepository.countByPost(postId) };
}

async function unlikePost(userId, postId) {
  await assertPostExists(postId);
  await communityLikeRepository.deleteByPostAndUser(postId, userId);
  return { liked: false, likeCount: await communityLikeRepository.countByPost(postId) };
}

async function bookmarkPost(userId, postId) {
  await assertPostExists(postId);
  try {
    await communityBookmarkRepository.createBookmark({ postId, userId });
  } catch (error) {
    if (!error || error.code !== DUPLICATE_KEY_ERROR_CODE) throw error;
  }
  const stillExists = await communityRepository.findById(postId);
  if (!stillExists) {
    await communityBookmarkRepository.deleteByPostAndUser(postId, userId);
    throw postNotFoundError();
  }
  return { bookmarked: true };
}

async function unbookmarkPost(userId, postId) {
  await communityBookmarkRepository.deleteByPostAndUser(postId, userId);
  return { bookmarked: false };
}


async function resolveComments(comments, viewerId) {
  const authorIds = [...new Set(comments.map((comment) => String(comment.authorId)))];
  const authors = await userService.getPublicUsersByIds(authorIds);
  const authorsById = new Map(authors.map((author) => [author.id, author]));
  return comments.map((comment) => ({
    comment,
    author: authorsById.get(String(comment.authorId)) || null,
    isOwner: String(comment.authorId) === String(viewerId),
  }));
}

async function listComments({ viewerId, postId, page, limit }) {
  await assertPostExists(postId);
  const skip = (page - 1) * limit;
  const [comments, total] = await Promise.all([
    communityCommentRepository.findManyByPostId(postId, { skip, limit }),
    communityCommentRepository.countByPostId(postId),
  ]);
  return { items: await resolveComments(comments, viewerId), total, page, limit };
}

async function createComment(authorId, postId, { body }, actor = {}) {
  const post = await assertPostExists(postId);
  const comment = await communityCommentRepository.createComment({ postId, authorId, body });
  const stillExists = await communityRepository.findById(postId);
  if (!stillExists) {
    await communityCommentRepository.deleteById(comment._id);
    throw postNotFoundError();
  }
  await auditService.insertV2({
    eventType: 'community.comment.created', actorKind: 'verified_user',
    actorUserId: authorId, actorRole: actor.role, actorSessionId: actor.sessionId,
    targetType: 'community_comment', targetId: comment._id, outcome: 'success',
    reasonCode: null, metadata: { postId: comment.postId },
  });
  // Best effort and idempotent per comment; never delays or fails the comment.
  void notificationProducers.notifyCommunityComment({
    postId, postAuthorId: post.authorId, commentId: comment._id, commenterId: authorId,
  });
  const [author, commentCount] = await Promise.all([
    userService.getPublicUsersByIds([authorId]).then((authors) => authors[0] || null),
    communityCommentRepository.countByPostId(postId),
  ]);
  return {
    item: { comment, author, isOwner: true },
    commentCount,
  };
}

function selfReportError() {
  return new AppError('You cannot report your own content.', {
    statusCode: 400,
    code: 'COMMUNITY_SELF_REPORT_NOT_ALLOWED',
  });
}

async function createReport({ targetType, targetId, postId, reporterId, reason, note }) {
  // Reporting is idempotent: a repeat from the same user changes nothing and notifies no one.
  const created = await communityReportRepository.createReport({
    targetType, targetId, postId, reporterId, reason, ...(note ? { note } : {}),
  });
  if (!created) return { reported: true };
  // One row per reported post: more reports raise its count and bring it back to the top.
  staffNotifications.notifyAdmins({
    type: 'postReported',
    eventKey: `postReported:${postId}`,
    title: 'Reported community content',
    body: targetType === 'comment' ? 'A comment on a community post was reported.' : 'A community post was reported.',
    action: { kind: 'tab', tab: 'community' },
  });
  return { reported: true };
}

async function reportPost(reporterId, postId, { reason, note }) {
  const post = await assertPostExists(postId);
  if (String(post.authorId) === String(reporterId)) throw selfReportError();
  return createReport({ targetType: 'post', targetId: post._id, postId: post._id, reporterId, reason, note });
}

async function reportComment(reporterId, commentId, { reason, note }) {
  const comment = await communityCommentRepository.findVisibleById(commentId);
  if (!comment) throw commentNotFoundError();
  // A comment on a removed post is not reachable by users either.
  await assertPostExists(comment.postId);
  if (String(comment.authorId) === String(reporterId)) throw selfReportError();
  return createReport({
    targetType: 'comment', targetId: comment._id, postId: comment.postId, reporterId, reason, note,
  });
}

async function deleteComment(authorId, commentId, actor = {}) {
  const deleted = await communityCommentRepository.deleteOwnedById(commentId, authorId);
  if (!deleted) throw commentNotFoundError();
  await auditService.insertV2({
    eventType: 'community.comment.deleted', actorKind: 'verified_user',
    actorUserId: authorId, actorRole: actor.role, actorSessionId: actor.sessionId,
    targetType: 'community_comment', targetId: deleted._id, outcome: 'success',
    reasonCode: null, metadata: { postId: deleted.postId },
  });
  return {
    deleted: true,
    commentCount: await communityCommentRepository.countByPostId(deleted.postId),
  };
}

module.exports = {
  listPosts,
  getPost,
  listFollowingPosts,
  listSavedPosts,
  listRankedPosts,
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
  reportPost,
  reportComment,
  resolvePage,
  resolveComments,
};
