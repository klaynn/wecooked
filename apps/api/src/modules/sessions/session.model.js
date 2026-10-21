const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    // select: false keeps the digest out of normal query results; nothing
    // in the API ever needs to return it to a client.
    refreshTokenHash: {
      type: String,
      required: true,
      unique: true,
      select: false,
    },
    // Absolute refresh-session expiration for Phase 2 — rotating a token
    // does not extend this. expireAfterSeconds: 0 makes MongoDB delete the
    // document once this timestamp passes.
    expiresAt: {
      type: Date,
      required: true,
    },
    securityGeneration: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'Security generation must be an integer.',
      },
    },
    securityIssuedAt: {
      type: Date,
    },
    // Migration-owned unique sparse index: absent for legacy/non-MFA sessions.
    // Declaring that index on the schema would permit automatic provisioning.
    mfaChallengeId: { type: String, validate: (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value),
      immutable: true, select: false },
    // Written only at full primary+required-factor login, never refresh rotation.
    primaryAuthenticatedAt: { type: Date, immutable: true },
    lastUsedAt: {
      type: Date,
      default: null,
    },
    // The digest this session held before its latest rotation. Presenting it
    // again after a short grace period means a stolen/replayed token, and the
    // whole session is revoked. Never returned to a client.
    previousRefreshTokenHash: { type: String, select: false },
    rotatedAt: { type: Date, default: null },
    revokedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const Session = mongoose.model('Session', sessionSchema);

module.exports = Session;
