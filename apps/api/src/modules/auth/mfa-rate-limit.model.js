'use strict';

const mongoose = require('mongoose');
const LIMITS = Object.freeze({ 'challenge-account': 10, 'challenge-ip': 30, 'verification-account': 20, 'verification-ip': 60 });
const WINDOW_MS = 900_000;
const integer = { type: Number, required: true, min: 0, validate: Number.isSafeInteger };
const schema = new mongoose.Schema({
  _id: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  scope: { type: String, enum: Object.keys(LIMITS), required: true, immutable: true },
  windowStart: { type: Date, required: true, immutable: true },
  windowEnd: { type: Date, required: true, immutable: true },
  expiresAt: { type: Date, required: true, immutable: true },
  count: { ...integer, default: 0 },
  revision: { ...integer, default: 0 },
  blockedUntil: { type: Date, default: null },
}, { strict: 'throw', versionKey: false, autoIndex: false, autoCreate: false });

schema.pre('validate', function validateWindow() {
  if (!this.windowStart || !this.windowEnd || !this.expiresAt) return;
  if (+this.windowStart % WINDOW_MS !== 0 || +this.windowEnd !== +this.windowStart + WINDOW_MS
    || +this.expiresAt !== +this.windowStart + 2 * WINDOW_MS) {
    this.invalidate('windowStart', 'MFA rate windows must use fixed UTC boundaries and retained cooldown.');
  }
  if (LIMITS[this.scope] !== undefined && this.count > LIMITS[this.scope]) {
    this.invalidate('count', 'MFA rate counter exceeds its fixed policy.');
  }
  if (this.blockedUntil && (+this.blockedUntil < +this.windowStart || +this.blockedUntil > +this.expiresAt)) {
    this.invalidate('blockedUntil', 'MFA cooldown exceeds bucket retention.');
  }
});
schema.index({ expiresAt: 1 }, { name: 'mfa_rate_limit_expiry_ttl', expireAfterSeconds: 0 });

module.exports = mongoose.model('MfaRateLimitBucket', schema);
module.exports.LIMITS = LIMITS;
module.exports.WINDOW_MS = WINDOW_MS;
