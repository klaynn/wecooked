const CommunityPost = require('./community-post.model');
const CommunityPostLike = require('./community-post-like.model');
const CommunityComment = require('./community-comment.model');
const User = require('../users/user.model');

function createPost(data) {
  return CommunityPost.create(data);
}

function findById(id) {
  return CommunityPost.findById(id);
}

function findMany({ skip, limit }) {
  return CommunityPost.find({}).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit);
}

function countPosts() {
  return CommunityPost.countDocuments({});
}

function findManyByAuthorIds(authorIds, { skip, limit }) {
  return CommunityPost.find({ authorId: { $in: authorIds } })
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit);
}

function countPostsByAuthorIds(authorIds) {
  return CommunityPost.countDocuments({ authorId: { $in: authorIds } });
}

async function findRankedCandidates({ since, until }) {
  return CommunityPost.aggregate([
    { $match: { createdAt: { $gte: since, $lte: until } } },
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
        { $match: { $expr: { $eq: ['$postId', '$$postId'] } } },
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
  return CommunityPost.find({ _id: { $in: ids } });
}

// Ownership and lookup are one atomic database predicate. A post owned by a
// different user is indistinguishable from a missing post.
function deleteOwnedById(postId, authorId) {
  return CommunityPost.findOneAndDelete({ _id: postId, authorId });
}

module.exports = {
  createPost,
  findById,
  findMany,
  countPosts,
  findManyByAuthorIds,
  countPostsByAuthorIds,
  findRankedCandidates,
  findByIds,
  deleteOwnedById,
};
