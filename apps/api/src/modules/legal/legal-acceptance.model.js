const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const { DIGEST_PATTERN, VERSION_PATTERN } = require('./legal-policy.model');

const ACQUISITION_METHODS = Object.freeze([
  'password_registration',
  'google_account_creation',
  'authenticated_reacceptance',
]);

function evidenceId(userId, termsVersion, termsDigest, privacyVersion, privacyDigest) {
  return createHash('sha256')
    .update(JSON.stringify(['legal-acceptance-v1', String(userId), termsVersion, termsDigest,
      privacyVersion, privacyDigest]), 'utf8')
    .digest('hex');
}

const acceptanceSchema = new mongoose.Schema({
  _id: { type: String, required: true, match: DIGEST_PATTERN, immutable: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  termsVersion: { type: String, required: true, match: VERSION_PATTERN, immutable: true },
  termsDigest: { type: String, required: true, match: DIGEST_PATTERN, immutable: true },
  privacyVersion: { type: String, required: true, match: VERSION_PATTERN, immutable: true },
  privacyDigest: { type: String, required: true, match: DIGEST_PATTERN, immutable: true },
  acceptedAt: { type: Date, required: true, immutable: true },
  method: { type: String, required: true, enum: ACQUISITION_METHODS, immutable: true },
}, { strict: 'throw', autoIndex: false, autoCreate: false, versionKey: false });

acceptanceSchema.pre('validate', function validateIdentity() {
  if (this.userId && this.termsVersion && this.termsDigest && this.privacyVersion && this.privacyDigest) {
    const expected = evidenceId(this.userId, this.termsVersion, this.termsDigest,
      this.privacyVersion, this.privacyDigest);
    if (this._id !== expected) this.invalidate('_id', 'Acceptance identity does not match user and policy pair.');
  }
});

acceptanceSchema.pre('save', function rejectRevision() {
  if (!this.isNew) throw new Error('Legal acceptance evidence is append-only.');
});
acceptanceSchema.pre([
  'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace',
  'deleteOne', 'deleteMany', 'findOneAndDelete', 'bulkWrite',
], function rejectMutation() {
  throw new Error('Legal acceptance evidence is append-only.');
});
acceptanceSchema.pre('deleteOne', { document: true, query: false }, function rejectDocumentDelete() {
  throw new Error('Legal acceptance evidence is append-only.');
});

const LegalAcceptance = mongoose.model('LegalAcceptance', acceptanceSchema);
module.exports = LegalAcceptance;
module.exports.ACQUISITION_METHODS = ACQUISITION_METHODS;
module.exports.evidenceId = evidenceId;
