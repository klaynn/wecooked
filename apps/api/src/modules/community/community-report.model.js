const mongoose = require('mongoose');

const REPORT_REASONS = Object.freeze(['spam', 'harassment', 'inappropriate', 'misinformation', 'other']);
const REPORT_TARGET_TYPES = Object.freeze(['post', 'comment']);
const REPORT_STATUSES = Object.freeze(['open', 'dismissed', 'actioned']);
const REPORT_NOTE_MAX_LENGTH = 300;

const communityReportSchema = new mongoose.Schema(
  {
    targetType: { type: String, enum: REPORT_TARGET_TYPES, required: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, required: true },
    // The post a comment belongs to, so the admin queue can group by post.
    postId: { type: mongoose.Schema.Types.ObjectId, ref: 'CommunityPost', required: true },
    reporterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    note: { type: String, trim: true, maxlength: REPORT_NOTE_MAX_LENGTH, default: null },
    status: { type: String, enum: REPORT_STATUSES, default: 'open' },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// One report per reporter per item, so a single user cannot inflate the count.
communityReportSchema.index({ targetType: 1, targetId: 1, reporterId: 1 }, { unique: true });
communityReportSchema.index({ status: 1, postId: 1 });

const CommunityReport = mongoose.model('CommunityReport', communityReportSchema);

module.exports = CommunityReport;
module.exports.REPORT_REASONS = REPORT_REASONS;
module.exports.REPORT_TARGET_TYPES = REPORT_TARGET_TYPES;
module.exports.REPORT_STATUSES = REPORT_STATUSES;
module.exports.REPORT_NOTE_MAX_LENGTH = REPORT_NOTE_MAX_LENGTH;
