const mongoose = require('mongoose');
const { EMAIL_MAX_CHARS } = require('@wecooked/contracts');

const SOCIAL_AUTH_PROVIDERS = ['google', 'apple', 'facebook'];
const ROLES = Object.freeze(['user', 'moderator', 'admin']);
const STATUSES = ['active', 'suspended'];
const COOKING_LEVELS = ['beginner', 'intermediate', 'advanced'];

// Optional account-level state, never a separate TTL document. Encryption and
// recovery fields are internal; normal queries and JSON serialization omit them.
const versionedKeyId = { type: String, required: true, match: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/ };
function encodedBytes(bytes) {
  return { type: String, required: true, validate: { validator(value) {
    if (typeof value !== 'string') return false;
    const decoded = Buffer.from(value, 'base64');
    return decoded.length === bytes && decoded.toString('base64') === value;
  }, message: 'Invalid encrypted MFA field.' } };
}
const encryptedFactorFields = {
  formatVersion: { type: Number, required: true, enum: [1] },
  keyId: versionedKeyId, ciphertext: encodedBytes(20), nonce: encodedBytes(12), authTag: encodedBytes(16),
};
const acceptedStep = { type: Number, min: 0, validate: Number.isSafeInteger };
const activeFactorSchema = new mongoose.Schema({ ...encryptedFactorFields,
  lastAcceptedTotpStep: { ...acceptedStep, required: true } }, { _id: false, strict: 'throw' });
const recoveryVerifierSchema = new mongoose.Schema({
  verifier: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  salt: { type: String, required: true, match: /^[a-f0-9]{32}$/ },
  algorithmVersion: { type: String, required: true, enum: ['hmac-sha256-v1'] },
  keyVersion: versionedKeyId, createdAt: { type: Date, required: true },
}, { _id: false, strict: 'throw' });
const pendingFactorSchema = new mongoose.Schema({ ...encryptedFactorFields,
  purpose: { type: String, required: true, enum: ['totp-enroll', 'totp-replace'] },
  tokenDigest: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  createdAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, validate: { validator(value) {
    return this.createdAt instanceof Date && value.getTime() - this.createdAt.getTime() === 300000;
  }, message: 'Pending MFA lifetime must be five minutes.' } },
  attempts: { type: Number, required: true, min: 0, max: 5, validate: Number.isSafeInteger },
  expectedGeneration: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  expectedFactorVersion: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  lastAcceptedTotpStep: { ...acceptedStep, default: null, validate: (value) => value === null || Number.isSafeInteger(value) },
}, { _id: false, strict: 'throw' });
const mfaSchema = new mongoose.Schema({
  factorVersion: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  state: { type: String, enum: ['enabled'] },
  totp: { type: activeFactorSchema, default: undefined },
  recoveryCodes: { type: [recoveryVerifierSchema], default: undefined,
    validate: (records) => records === undefined || records.length <= 10 &&
      new Set(records.map((record) => record.verifier)).size === records.length },
  pending: { type: pendingFactorSchema, default: undefined },
}, { _id: false, strict: 'throw' });
mfaSchema.pre('validate', function () {
  if (this.state === 'enabled') {
    if (this.factorVersion < 1 || !this.totp || !Array.isArray(this.recoveryCodes)) {
      this.invalidate('state', 'Enabled MFA requires an active versioned factor and recovery verifier array.');
    }
  } else if (this.totp || this.recoveryCodes !== undefined) {
    this.invalidate('state', 'Inactive MFA must not retain active factor material.');
  }
  if (this.pending && (this.pending.expectedFactorVersion !== this.factorVersion ||
      (this.pending.purpose === 'totp-replace') !== (this.state === 'enabled'))) {
    this.invalidate('pending', 'Pending MFA purpose and version must match the current factor.');
  }
});

const avatarSchema = new mongoose.Schema(
  {
    url: {
      type: String,
      required: true,
      validate: {
        validator(value) {
          try {
            return new URL(value).protocol === 'https:';
          } catch {
            return false;
          }
        },
        message: 'Avatar URL must use HTTPS.',
      },
    },
    assetId: { type: String, required: true, trim: true, minlength: 1 },
  },
  { _id: false }
);

const authIdentitySchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      enum: SOCIAL_AUTH_PROVIDERS,
      required: true,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    linkedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  { _id: false }
);

const preferencesSchema = new mongoose.Schema(
  {
    dietaryPreferences: { type: [String], default: [] },
    allergies: { type: [String], default: [] },
    notifications: {
      enabled: { type: Boolean, default: true },
      push: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
      suggestions: { type: Boolean, default: true },
      digest: { type: Boolean, default: false },
      reminders: { type: Boolean, default: true },
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: EMAIL_MAX_CHARS,
      unique: true,
    },
    // select: false keeps the hash out of normal queries; auth code must
    // opt in with .select('+passwordHash') via an explicit repository path.
    // A new account must have at least one usable authentication method. This
    // check is new-document-only because hydrated local users normally omit
    // this select:false field and must remain valid on unrelated writes.
    passwordHash: {
      type: String,
      required: [
        function () {
          const hasAuthIdentities =
            Array.isArray(this.authIdentities) && this.authIdentities.length > 0;
          return this.isNew && !hasAuthIdentities;
        },
        'A new user requires a passwordHash or an authIdentity.',
      ],
      validate: {
        validator(value) {
          return value == null || (typeof value === 'string' && value.trim().length > 0);
        },
        message: 'passwordHash must be a nonempty string when provided.',
      },
      select: false,
    },
    // Password-reset credentials are opaque, one-time secrets. Only the
    // SHA-256 digest is persisted, and neither reset field is selected by
    // ordinary user queries. Never add a TTL index here: MongoDB would delete
    // the entire User document when the timestamp expires.
    passwordResetTokenHash: {
      type: String,
      select: false,
    },
    passwordResetExpiresAt: {
      type: Date,
      select: false,
    },
    authIdentities: {
      type: [authIdentitySchema],
      default: [],
      validate: {
        validator(identities) {
          if (!Array.isArray(identities)) {
            return false;
          }
          const providers = identities.map((identity) => identity.provider);
          return new Set(providers).size === providers.length;
        },
        message: 'A user may have at most one identity for each social provider.',
      },
    },
    role: {
      type: String,
      enum: ROLES,
      default: 'user',
    },
    status: {
      type: String,
      enum: STATUSES,
      default: 'active',
    },
    preferences: {
      type: preferencesSchema,
      default: () => ({}),
    },
    bio: { type: String, trim: true, maxlength: 500, default: '' },
    cookingLevel: { type: String, enum: COOKING_LEVELS, default: 'beginner' },
    avatar: { type: avatarSchema, default: null },
    avatarRevision: {
      type: Number,
      min: 0,
      default: 0,
      validate: { validator: Number.isInteger, message: 'Avatar revision must be an integer.' },
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    // Email-verification credentials follow the exact same shape as the
    // password-reset pair above: opaque, one-time, select:false, digest-only,
    // no TTL index (that would delete the whole User document on expiry).
    emailVerificationTokenHash: {
      type: String,
      select: false,
    },
    emailVerificationExpiresAt: {
      type: Date,
      select: false,
    },
    pendingEmail: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: EMAIL_MAX_CHARS,
    },
    pendingEmailChangeTokenHash: {
      type: String,
      select: false,
    },
    pendingEmailChangeExpiresAt: {
      type: Date,
    },
    deactivatedAt: {
      type: Date,
    },
    sessionGeneration: {
      type: Number,
      min: 0,
      default: 0,
      validate: {
        validator: Number.isInteger,
        message: 'Session generation must be an integer.',
      },
    },
    // Set when the user is promoted to Moderator: new moderators' recipes are reviewed by
    // an admin until `approvedRecipes` reaches the required count. Absent for moderators
    // promoted before probation existed, who are not on probation.
    moderatorProbation: {
      type: new mongoose.Schema({
        startedAt: { type: Date, required: true },
        approvedRecipes: {
          type: Number, min: 0, default: 0,
          validate: { validator: Number.isInteger, message: 'Approved recipes must be an integer.' },
        },
      }, { _id: false }),
      default: undefined,
    },
    mfa: { type: mfaSchema, default: undefined, select: false },
  },
  { timestamps: true }
);

userSchema.index({ passwordResetTokenHash: 1 }, { unique: true, sparse: true });
userSchema.index({ emailVerificationTokenHash: 1 }, { unique: true, sparse: true });
userSchema.index({ pendingEmailChangeTokenHash: 1 }, { unique: true, sparse: true });

userSchema.set('toJSON', { transform(_document, result) { delete result.mfa; return result; } });

const User = mongoose.model('User', userSchema);

module.exports = User;
module.exports.SOCIAL_AUTH_PROVIDERS = SOCIAL_AUTH_PROVIDERS;
module.exports.ROLES = ROLES;
module.exports.STATUSES = STATUSES;
module.exports.COOKING_LEVELS = COOKING_LEVELS;
