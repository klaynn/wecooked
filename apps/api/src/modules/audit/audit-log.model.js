const mongoose = require('mongoose');
const { ROLES, STATUSES } = require('../users/user.model');

const EVENT_TYPES = Object.freeze([
  'admin.user.status_changed', 'admin.staff.moderator_approved',
  'admin.staff.application_rejected', 'admin.staff.moderator_demoted',
  'auth.login.succeeded', 'auth.social_login.succeeded', 'auth.login.failed',
  'auth.social_login.failed', 'account.registered', 'account.reactivated',
  'session.created', 'session.rotated', 'session.revoked', 'session.refresh_rejected',
  'session.all_revoked', 'session.cleanup_failed', 'account.password_changed',
  'account.password_reset', 'account.email_change_requested',
  'account.email_change_cancelled', 'account.email_change_completed',
  'account.deactivated', 'account.password_reset_requested',
  'community.post.created', 'community.post.deleted',
  'community.comment.created', 'community.comment.deleted',
  'community.post.removed', 'community.post.restored', 'community.reports.dismissed',
  'community.comment.removed', 'community.comment.restored',
  'catalog.recipe.created', 'catalog.recipe.draft_created', 'catalog.recipe.updated',
  'catalog.recipe.published', 'catalog.recipe.archived', 'catalog.recipe.restored',
  'catalog.recipe_image.uploaded',
  'catalog.recipe.submitted_for_review', 'catalog.recipe.review_approved',
  'catalog.recipe.review_rejected',
  'catalog.ingredient.created', 'catalog.ingredient.updated',
  'catalog.ingredient.archived', 'catalog.ingredient.restored',
  'catalog.substitution.created', 'catalog.substitution.updated',
  'catalog.substitution.archived', 'catalog.substitution.restored',
  'staff.application.submitted', 'staff.application.submission_backfilled', 'security.authorization.denied',
  'security.audit_log.read',
  'admin.staff.application_approval_refused', 'catalog.ingredient.archive_refused',
]);
const TARGET_TYPES = Object.freeze([
  'user', 'session', 'community_post', 'community_comment', 'recipe',
  'ingredient', 'substitution', 'moderator_application',
]);
const OUTCOMES = Object.freeze(['success', 'denied', 'failure', 'partial_failure']);
const REASON_CODES = Object.freeze([
  'SESSION_REVOCATION_FAILED', 'AUTH_REJECTED', 'TOKEN_REJECTED',
  'CAPABILITY_DENIED', 'AUTH_UNVERIFIED', 'APPLICANT_EMAIL_UNVERIFIED',
  'APPLICANT_NOT_ELIGIBLE', 'APPLICANT_PASSWORD_REQUIRED', 'HAS_ACTIVE_DEPENDENCIES',
]);
const LEGACY_EVENT_TYPES = Object.freeze([
  'admin.user.status_changed', 'admin.staff.moderator_approved',
  'admin.staff.application_rejected', 'admin.staff.moderator_demoted',
]);

const auditMetadataSchema = new mongoose.Schema({
  applicationId: mongoose.Schema.Types.ObjectId,
  fromStatus: { type: String, enum: STATUSES },
  toStatus: { type: String, enum: STATUSES },
  fromRole: { type: String, enum: ROLES },
  toRole: { type: String, enum: ROLES },
  postId: mongoose.Schema.Types.ObjectId,
  securityGeneration: { type: Number, min: 0, validate: Number.isInteger },
  operationCode: String,
  capability: String,
  // catalog.recipe_image.uploaded
  assetId: String,
  sizeBytes: { type: Number, min: 1, validate: Number.isInteger },
  // staff.application.submission_backfilled: ISO time of the original submission
  submittedAt: String,
}, { _id: false, strict: 'throw', minimize: false });
const integritySchema = new mongoose.Schema({
  version: { type: Number, enum: [1], required: true },
  keyId: { type: String, required: true, match: /^[A-Za-z0-9_-]{1,32}$/ },
  digest: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
}, { _id: false, strict: 'throw' });

const auditLogSchema = new mongoose.Schema({
  schemaVersion: { type: Number, enum: [2] },
  createdAt: { type: Date, required: true, default: Date.now, immutable: true },
  eventType: { type: String, enum: EVENT_TYPES, required: true },
  actorKind: { type: String, enum: ['verified_user', 'anonymous'],
    required() { return this.schemaVersion === 2; } },
  actorUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actorRole: { type: String, enum: ROLES, default: null },
  actorSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Session', default: null },
  targetType: { type: String, enum: TARGET_TYPES, default: null },
  targetId: { type: mongoose.Schema.Types.ObjectId, default: null },
  outcome: { type: String, enum: OUTCOMES, required: true },
  reasonCode: { type: String, enum: REASON_CODES, default: null },
  metadata: { type: auditMetadataSchema, default: () => ({}) },
  integrity: { type: integritySchema, required() { return this.schemaVersion === 2; } },
}, { strict: 'throw', autoIndex: false, autoCreate: false, minimize: false,
  versionKey: false, collection: 'auditlogs' });
auditLogSchema.pre('validate', function () {
  if (!LEGACY_EVENT_TYPES.includes(this.eventType)
    && (this.schemaVersion !== 2 || !this.integrity)) {
    throw new Error('New audit events require a signed v2 row.');
  }
});
auditLogSchema.index({ createdAt: -1, _id: -1 }, { name: 'audit_log_newest_first' });

const AuditLog = mongoose.model('AuditLog', auditLogSchema);
module.exports = AuditLog;
module.exports.EVENT_TYPES = EVENT_TYPES;
module.exports.TARGET_TYPES = TARGET_TYPES;
module.exports.OUTCOMES = OUTCOMES;
module.exports.REASON_CODES = REASON_CODES;
module.exports.LEGACY_EVENT_TYPES = LEGACY_EVENT_TYPES;
