'use strict';

const mongoose = require('mongoose');
const safeInteger = (min) => ({ type: Number, min, required: true, validate: Number.isSafeInteger });
const schema = new mongoose.Schema({
  _id: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  purpose: { type: String, required: true, enum: ['login'], immutable: true },
  factorVersion: { ...safeInteger(1), immutable: true },
  expectedGeneration: { ...safeInteger(0), immutable: true },
  primaryAuthMethod: { type: String, required: true, enum: ['password', 'google'], immutable: true },
  roleSnapshot: { type: String, required: true, enum: ['user', 'moderator', 'admin'], immutable: true },
  statusSnapshot: { type: String, required: true, enum: ['active'], immutable: true },
  deactivatedAtSnapshot: { type: Date, default: null, immutable: true },
  clientFamily: { type: String, required: true, enum: ['mobile', 'admin'], immutable: true },
  createdAt: { type: Date, required: true, immutable: true },
  expiresAt: { type: Date, required: true, immutable: true },
  attempts: { ...safeInteger(0), max: 5, default: 0 },
  state: { type: String, required: true, enum: ['pending', 'consumed', 'failed', 'invalidated'], default: 'pending' },
  consumedAt: { type: Date, default: null },
}, { strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false });

schema.pre('validate', function validateLifetime() {
  if (this.createdAt && this.expiresAt && +this.expiresAt !== +this.createdAt + 300_000) {
    this.invalidate('expiresAt', 'MFA challenge lifetime must be five minutes.');
  }
});
schema.index({ expiresAt: 1 }, { name: 'mfa_challenge_expiry_ttl', expireAfterSeconds: 0 });

module.exports = mongoose.model('MfaChallenge', schema);
