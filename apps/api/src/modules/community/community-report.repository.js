const mongoose = require('mongoose');
const CommunityReport = require('./community-report.model');

// Idempotent per reporter and item without relying on the unique index being built yet:
// returns true when this call created the report, false when it already existed.
async function createReport(data) {
  const { targetType, targetId, reporterId, ...rest } = data;
  const result = await CommunityReport.updateOne(
    { targetType, targetId, reporterId },
    { $setOnInsert: { ...rest, status: 'open', createdAt: new Date() } },
    { upsert: true }
  );
  return result.upsertedCount === 1;
}

function objectIds(ids) {
  return ids.map((id) => (id instanceof mongoose.Types.ObjectId ? id : new mongoose.Types.ObjectId(id)));
}

// Open-report totals per post (comment reports count toward their post), most reported first.
async function summarizeOpenByPost({ skip, limit } = {}) {
  const pipeline = [
    { $match: { status: 'open' } },
    { $group: { _id: '$postId', openReportCount: { $sum: 1 }, latestReportAt: { $max: '$createdAt' } } },
    { $sort: { openReportCount: -1, latestReportAt: -1, _id: -1 } },
  ];
  if (skip !== undefined) {
    const [result = { items: [], metadata: [] }] = await CommunityReport.aggregate([
      ...pipeline,
      { $facet: { items: [{ $skip: skip }, { $limit: limit }], metadata: [{ $count: 'total' }] } },
    ]);
    return { items: result.items, total: result.metadata[0]?.total || 0 };
  }
  return { items: await CommunityReport.aggregate(pipeline), total: null };
}

async function countOpenForPosts(postIds) {
  if (postIds.length === 0) return [];
  return CommunityReport.aggregate([
    { $match: { status: 'open', postId: { $in: objectIds(postIds) } } },
    { $group: { _id: '$postId', openReportCount: { $sum: 1 } } },
  ]);
}

async function countOpenForComments(commentIds) {
  if (commentIds.length === 0) return [];
  return CommunityReport.aggregate([
    { $match: { status: 'open', targetType: 'comment', targetId: { $in: objectIds(commentIds) } } },
    { $group: { _id: '$targetId', openReportCount: { $sum: 1 } } },
  ]);
}

function findByPostId(postId) {
  return CommunityReport.find({ postId }).sort({ createdAt: -1, _id: -1 }).limit(200);
}

function resolveOpen(filter, { status, resolvedBy, resolvedAt }) {
  return CommunityReport.updateMany(
    { ...filter, status: 'open' },
    { $set: { status, resolvedBy, resolvedAt } }
  );
}

module.exports = {
  createReport,
  summarizeOpenByPost,
  countOpenForPosts,
  countOpenForComments,
  findByPostId,
  resolveOpen,
};
