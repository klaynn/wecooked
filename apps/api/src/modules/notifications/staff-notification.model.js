const mongoose = require('mongoose');

// Notifications for admins and moderators. Kept apart from the app-user notifications so the
// mobile app, which parses those strictly, never sees staff-only types.
const STAFF_NOTIFICATION_TYPES = Object.freeze([
  'recipeSubmitted',       // admin: a probation moderator's recipe is waiting for review
  'postReported',          // admin: a community post or comment was reported
  'applicationSubmitted',  // admin: someone applied to become a moderator
  'recipeApproved',        // moderator: an admin approved and published their recipe
  'recipeChangesRequested',// moderator: an admin sent their recipe back with feedback
  'recipeEditedByOther',   // moderator: someone else edited or published a recipe they created
  'probationProgress',     // moderator: another recipe counted toward probation
  'probationComplete',     // moderator: probation finished
]);
const ACTION_KINDS = Object.freeze(['none', 'recipe', 'communityPost', 'tab']);
const TABS = Object.freeze(['recipes', 'community', 'staff']);
const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const actionSchema = new mongoose.Schema(
  {
    kind: { type: String, required: true, enum: ACTION_KINDS },
    recipeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Recipe' },
    postId: { type: mongoose.Schema.Types.ObjectId, ref: 'CommunityPost' },
    tab: { type: String, enum: TABS },
  },
  { _id: false, strict: 'throw' }
);

const staffNotificationSchema = new mongoose.Schema(
  {
    recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, required: true, enum: STAFF_NOTIFICATION_TYPES },
    // One row per recipient per eventKey. Repeats of the same event (a second report on the same
    // post, another edit by the same person) update that row and raise `count` instead of piling up.
    eventKey: { type: String, required: true, trim: true, minlength: 1, maxlength: 200 },
    title: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    body: { type: String, required: true, trim: true, minlength: 1, maxlength: 500 },
    action: { type: actionSchema, required: true },
    count: { type: Number, default: 1, min: 1 },
    readAt: { type: Date, default: null },
    createdAt: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { strict: 'throw', versionKey: false }
);

staffNotificationSchema.index({ recipientId: 1, eventKey: 1 }, { unique: true });
staffNotificationSchema.index({ recipientId: 1, createdAt: -1, _id: -1 });
staffNotificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const StaffNotification = mongoose.model('StaffNotification', staffNotificationSchema);

module.exports = StaffNotification;
module.exports.STAFF_NOTIFICATION_TYPES = STAFF_NOTIFICATION_TYPES;
module.exports.ACTION_KINDS = ACTION_KINDS;
module.exports.TABS = TABS;
module.exports.RETENTION_MS = RETENTION_MS;
