const ModeratorApplication = require('./moderator-application.model');

function createPending(userId) {
  return ModeratorApplication.create({ userId });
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
    .populate({ path: 'userId', select: '_id name email emailVerified role status' });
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
  countByStatus,
  approvePending,
  rejectPending,
};
