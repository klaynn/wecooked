const ModeratorApplication = require('./moderator-application.model');

function createPending(userId, details = {}) {
  return ModeratorApplication.create({ userId, ...details });
}

function findPendingByUserId(userId) {
  return ModeratorApplication.findOne({ userId, status: 'pending' });
}

function findLatestByUserId(userId) {
  return ModeratorApplication.findOne({ userId }).sort({ createdAt: -1, _id: -1 });
}

function findById(id, session) {
  const query = ModeratorApplication.findById(id);
  return session ? query.session(session) : query;
}

function findManyForAdmin({ status, skip, limit }) {
  return ModeratorApplication.find({ status })
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit)
    .populate({ path: 'userId', select: '_id name email emailVerified role status createdAt moderatorProbation' });
}

// Decided applications for the given applicants, newest first, so the reviewer
// can see an applicant's earlier outcomes. Excludes the application under review.
function findDecidedHistoryForUsers(userIds, excludeIds = []) {
  if (!userIds.length) return Promise.resolve([]);
  return ModeratorApplication.find({
    userId: { $in: userIds },
    status: { $in: ['approved', 'rejected'] },
    _id: { $nin: excludeIds },
  })
    .sort({ createdAt: -1, _id: -1 })
    .select('_id userId status createdAt reviewedAt rejectionReason')
    .lean();
}

// Erases the free-text answer of decided applications past the retention cutoff. Pending
// applications are never matched. Idempotent: an erased answer no longer matches.
function eraseDecidedStatements({ decidedBefore, erasedAt }) {
  return ModeratorApplication.updateMany(
    {
      status: { $in: ['approved', 'rejected'] },
      reviewedAt: { $lt: decidedBefore },
      statement: { $exists: true },
    },
    { $unset: { statement: 1 }, $set: { statementErasedAt: erasedAt } }
  );
}

function countByStatus(status) {
  return ModeratorApplication.countDocuments({ status });
}

function approvePending(id, { reviewedAt, reviewedBy }, session) {
  return ModeratorApplication.findOneAndUpdate(
    { _id: id, status: 'pending' },
    {
      $set: {
        status: 'approved',
        reviewedAt,
        reviewedBy,
        rejectionReason: null,
      },
    },
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
  );
}

function rejectPending(id, { reviewedAt, reviewedBy, rejectionReason }, session) {
  return ModeratorApplication.findOneAndUpdate(
    { _id: id, status: 'pending' },
    { $set: { status: 'rejected', reviewedAt, reviewedBy, rejectionReason } },
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
  );
}

module.exports = {
  createPending,
  findPendingByUserId,
  findLatestByUserId,
  findById,
  findManyForAdmin,
  findDecidedHistoryForUsers,
  eraseDecidedStatements,
  countByStatus,
  approvePending,
  rejectPending,
};
