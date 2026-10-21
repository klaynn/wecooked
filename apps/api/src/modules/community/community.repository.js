const CommunityPost = require('./community-post.model');
const CommunityPostLike = require('./community-post-like.model');
const CommunityComment = require('./community-comment.model');
const User = require('../users/user.model');

function createPost(data) {
  return CommunityPost.create(data);
}

// User-facing lookups only ever see posts a moderator has not removed.
const VISIBLE = Object.freeze({ removedAt: null });

function findById(id) {
  return CommunityPost.findOne({ _id: id, ...VISIBLE });
}

// Moderation lookups see removed posts too.
function findAnyById(id) {
  return CommunityPost.findById(id);
}

function findMany({ skip, limit }) {
  return CommunityPost.find(VISIBLE).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit);
}

function countPosts() {
  return CommunityPost.countDocuments(VISIBLE);
}

function findManyByAuthorIds(authorIds, { skip, limit }) {
  return CommunityPost.find({ authorId: { $in: authorIds }, ...VISIBLE })
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit);
}

function countPostsByAuthorIds(authorIds) {
  return CommunityPost.countDocuments({ authorId: { $in: authorIds }, ...VISIBLE });
}

async function findRankedCandidates({ since, until }) {
  return CommunityPost.aggregate([
    { $match: { createdAt: { $gte: since, $lte: until }, ...VISIBLE } },
    { $lookup: {
      from: CommunityPostLike.collection.name,
      let: { postId: '$_id' },
      pipeline: [
        { $match: { $expr: { $eq: ['$postId', '$$postId'] } } },
        { $count: 'count' },
      ],
      as: 'likeRows',
    } },
    { $lookup: {
      from: CommunityComment.collection.name,
      let: { postId: '$_id' },
      pipeline: [
        { $match: { $expr: { $eq: ['$postId', '$$postId'] }, removedAt: null } },
        { $count: 'count' },
      ],
      as: 'commentRows',
    } },
    { $lookup: {
      from: User.collection.name,
      let: { authorId: '$authorId' },
      pipeline: [
        { $match: { $expr: { $eq: ['$_id', '$$authorId'] }, status: 'active', deactivatedAt: null } },
        { $project: { _id: 1 } },
      ],
      as: 'eligibleAuthor',
    } },
    { $match: { 'eligibleAuthor.0': { $exists: true } } },
    { $project: {
      _id: 1,
      authorId: 1,
      createdAt: 1,
      score: {
        $add: [
          { $ifNull: [{ $arrayElemAt: ['$likeRows.count', 0] }, 0] },
          { $ifNull: [{ $arrayElemAt: ['$commentRows.count', 0] }, 0] },
        ],
      },
    } },
  ]);
}

function findByIds(ids) {
  return CommunityPost.find({ _id: { $in: ids }, ...VISIBLE });
}

function markRemoved(postId, { removedBy, removalReason, now }) {
  return CommunityPost.findOneAndUpdate(
    { _id: postId, ...VISIBLE },
    { $set: { removedAt: now, removedBy, removalReason } },
    { new: true }
  );
}

function markRestored(postId) {
  return CommunityPost.findOneAndUpdate(
    { _id: postId, removedAt: { $ne: null } },
    { $set: { removedAt: null, removedBy: null, removalReason: null } },
    { new: true }
  );
}

function findForModeration(filter, { skip, limit }) {
  return CommunityPost.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit);
}

function countForModeration(filter) {
  return CommunityPost.countDocuments(filter);
}

// Ownership and lookup are one atomic database predicate. A post owned by a
// different user is indistinguishable from a missing post.
function deleteOwnedById(postId, authorId) {
  return CommunityPost.findOneAndDelete({ _id: postId, authorId, ...VISIBLE });
}

module.exports = {
  createPost,
  findById,
  findAnyById,
  markRemoved,
  markRestored,
  findForModeration,
  countForModeration,
  findMany,
  countPosts,
  findManyByAuthorIds,
  countPostsByAuthorIds,
  findRankedCandidates,
  findByIds,
  deleteOwnedById,
};
