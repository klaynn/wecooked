'use strict';

const mongoose = require('mongoose');
const EVENT_TYPES = Object.freeze([
  'enrollment_started', 'enrollment_confirmed', 'enrollment_failed',
  'replacement_started', 'replacement_confirmed', 'replacement_failed',
  'factor_disabled', 'recovery_regenerated', 'recovery_consumed',
  'login_challenge_issued', 'login_succeeded', 'login_failed', 'challenge_expired',
  'rate_limited', 'key_decryption_failed', 'state_changed', 'account_reactivated',
]);
const schema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  eventType: { type: String, enum: EVENT_TYPES, required: true, immutable: true },
  createdAt: { type: Date, required: true, immutable: true },
  outcome: { type: String, enum: ['success', 'failure', 'denied', 'unavailable'], required: true, immutable: true },
  factorVersion: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true },
  requestId: { type: String, required: true, match: /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/, immutable: true },
  clientBucketId: { type: String, match: /^[a-f0-9]{64}$/, immutable: true },
}, { strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false });

schema.index({ userId: 1, createdAt: -1, _id: -1 }, { name: 'mfa_security_event_user_time' });
// Retention is owner-approved, but an operational deletion mechanism and its
// physical verification remain separate. No automatic TTL/index provisioning.
module.exports = mongoose.model('MfaSecurityEvent', schema);
module.exports.EVENT_TYPES = EVENT_TYPES;
