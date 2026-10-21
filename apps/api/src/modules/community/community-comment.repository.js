const mongoose = require('mongoose');
const CommunityComment = require('./community-comment.model');

function createComment(data) {
  return CommunityComment.create(data);
}

function findManyByPostId(postId, { skip, limit }) {
  return CommunityComment.find({ postId, removedAt: null })
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit);
}

function countByPostId(postId) {
  return CommunityComment.countDocuments({ postId, removedAt: null });
}

async function getCountsForPosts(postIds) {
  if (postIds.length === 0) return [];
  const ids = postIds.map((id) =>
    id instanceof mongoose.Types.ObjectId ? id : new mongoose.Types.ObjectId(id)
  );
  return CommunityComment.aggregate([
    { $match: { postId: { $in: ids }, removedAt: null } },
    { $group: { _id: '$postId', commentCount: { $sum: 1 } } },
  ]);
}

function deleteOwnedById(commentId, authorId) {
  return CommunityComment.findOneAndDelete({ _id: commentId, authorId, removedAt: null });
}

// Moderation sees removed comments too.
function findAnyById(commentId) {
  return CommunityComment.findById(commentId);
}

function findVisibleById(commentId) {
  return CommunityComment.findOne({ _id: commentId, removedAt: null });
}

function findAllByPostId(postId, { limit = 200 } = {}) {
  return CommunityComment.find({ postId }).sort({ createdAt: -1, _id: -1 }).limit(limit);
}

// Atomic: only a currently visible comment can be removed, and only a removed one restored.
function markRemoved(commentId, { removedBy, removalReason, now }) {
  return CommunityComment.findOneAndUpdate(
    { _id: commentId, removedAt: null },
    { $set: { removedAt: now, removedBy, removalReason } },
    { new: true }
  );
}

function markRestored(commentId) {
  return CommunityComment.findOneAndUpdate(
    { _id: commentId, removedAt: { $ne: null } },
    { $set: { removedAt: null, removedBy: null, removalReason: null } },
    { new: true }
  );
}

function deleteById(commentId) {
  return CommunityComment.findOneAndDelete({ _id: commentId });
}

function deleteByPostId(postId) {
  return CommunityComment.deleteMany({ postId });
}

module.exports = {
  createComment,
  findManyByPostId,
  countByPostId,
  getCountsForPosts,
  deleteOwnedById,
  findAnyById,
  findVisibleById,
  findAllByPostId,
  markRemoved,
  markRestored,
  deleteById,
  deleteByPostId,
};
