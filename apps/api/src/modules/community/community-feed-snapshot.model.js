const mongoose = require('mongoose');

const communityFeedSnapshotSchema = new mongoose.Schema({
  viewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  feedType: { type: String, enum: ['trending', 'for-you'], required: true },
  postIds: { type: [mongoose.Schema.Types.ObjectId], required: true, default: [] },
  expiresAt: { type: Date, required: true },
}, {
  timestamps: { createdAt: true, updatedAt: false },
  strict: 'throw',
  autoCreate: false,
  autoIndex: false,
  versionKey: false,
});

communityFeedSnapshotSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
communityFeedSnapshotSchema.index({ viewerId: 1, feedType: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model('CommunityFeedSnapshot', communityFeedSnapshotSchema);
