const mongoose = require('mongoose');
const { createHash } = require('node:crypto');

const POLICY_KINDS = Object.freeze(['terms', 'privacy']);
const DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function digestBody(body) {
  if (typeof body !== 'string') throw new TypeError('Policy body must be a string.');
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

function policyId(kind, version) {
  if (!POLICY_KINDS.includes(kind) || typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    throw new TypeError('Valid policy kind and version are required.');
  }
  return createHash('sha256').update(`legal-policy-v1\0${kind}\0${version}`, 'utf8').digest('hex');
}

const policySchema = new mongoose.Schema({
  _id: { type: String, required: true, match: DIGEST_PATTERN, immutable: true },
  kind: { type: String, enum: POLICY_KINDS, required: true, immutable: true },
  version: { type: String, required: true, match: VERSION_PATTERN, immutable: true },
  body: { type: String, required: true, minlength: 1, maxlength: 200000, immutable: true },
  digest: { type: String, required: true, match: DIGEST_PATTERN, immutable: true },
  effectiveAt: { type: Date, required: true, immutable: true },
}, { strict: 'throw', autoIndex: false, autoCreate: false, versionKey: false });

policySchema.pre('validate', function validateDigest() {
  if (POLICY_KINDS.includes(this.kind) && typeof this.version === 'string' && VERSION_PATTERN.test(this.version)) {
    const expectedId = policyId(this.kind, this.version);
    if (!this._id) this._id = expectedId;
    if (this._id !== expectedId) this.invalidate('_id', 'Policy identity does not match kind and version.');
  }
  if (typeof this.body !== 'string' || !this.body.trim() || this.digest !== digestBody(this.body)) {
    this.invalidate('digest', 'Policy digest must match the exact nonempty UTF-8 body.');
  }
});

// Publication is a separate, approved rollout. This model has no public route or
// application write repository; historical documents must never be overwritten.
policySchema.pre('save', function rejectRevision() {
  if (!this.isNew) throw new Error('Legal policy documents are append-only.');
});
policySchema.pre([
  'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace',
  'deleteOne', 'deleteMany', 'findOneAndDelete', 'bulkWrite',
], function rejectMutation() {
  throw new Error('Legal policy documents are append-only.');
});
policySchema.pre('deleteOne', { document: true, query: false }, function rejectDocumentDelete() {
  throw new Error('Legal policy documents are append-only.');
});

const LegalPolicy = mongoose.model('LegalPolicy', policySchema);
module.exports = LegalPolicy;
module.exports.POLICY_KINDS = POLICY_KINDS;
module.exports.DIGEST_PATTERN = DIGEST_PATTERN;
module.exports.VERSION_PATTERN = VERSION_PATTERN;
module.exports.digestBody = digestBody;
module.exports.policyId = policyId;
