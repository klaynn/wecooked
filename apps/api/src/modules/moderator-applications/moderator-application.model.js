const mongoose = require('mongoose');
const { MODERATOR_STATEMENT_MAX_CHARS } = require('@wecooked/contracts');

const APPLICATION_STATUSES = Object.freeze(['pending', 'approved', 'rejected']);
const REJECTION_REASON_MAX_LENGTH = 500;

const moderatorApplicationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    status: {
      type: String,
      enum: APPLICATION_STATUSES,
      default: 'pending',
      required: true,
    },
    // Applicant's plain-text answer. Validated against @wecooked/contracts
    // before it is stored (the cap here is code units, so it allows for
    // surrogate pairs). Absent on applications made before this field existed.
    statement: { type: String, maxlength: MODERATOR_STATEMENT_MAX_CHARS * 2 },
    // Set when the answer is erased after the retention period; the answer itself is then gone.
    statementErasedAt: { type: Date },
    guidelinesAcceptedAt: { type: Date },
    guidelinesVersion: { type: String, trim: true, maxlength: 32 },
    reviewedAt: { type: Date, default: null },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: REJECTION_REASON_MAX_LENGTH,
      default: null,
    },
  },
  { timestamps: true }
);

// At most one live application per user. Terminal history remains unlimited.
moderatorApplicationSchema.index(
  { userId: 1 },
  {
    name: 'uniq_pending_moderator_application_per_user',
    unique: true,
    partialFilterExpression: { status: 'pending' },
  }
);
moderatorApplicationSchema.index(
  { status: 1, createdAt: -1, _id: -1 },
  { name: 'moderator_application_queue' }
);

const ModeratorApplication = mongoose.model(
  'ModeratorApplication',
  moderatorApplicationSchema
);

module.exports = ModeratorApplication;
module.exports.APPLICATION_STATUSES = APPLICATION_STATUSES;
module.exports.REJECTION_REASON_MAX_LENGTH = REJECTION_REASON_MAX_LENGTH;
