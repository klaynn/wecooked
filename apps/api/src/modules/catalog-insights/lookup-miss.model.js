const mongoose = require('mongoose');

const RETENTION_SECONDS = 90 * 24 * 60 * 60;

// Anonymous daily tally of consumer substitution lookups that found nothing.
// By design there is no user, session, IP or query-text field. Indexes are
// declared here but not created automatically (autoIndex is off app-wide) and are
// intentionally NOT in required-indexes: the gap list sums by date, so it stays
// correct without the unique/TTL indexes. Creating them is a separate approved step.
const schema = new mongoose.Schema({
  ingredientId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  day: { type: Date, required: true, immutable: true }, // Asia/Manila midnight as a UTC instant
  missCount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
}, { strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false });

schema.index({ ingredientId: 1, day: 1 }, { unique: true, name: 'substitution_lookup_miss_ingredient_day' });
schema.index({ day: 1 }, { expireAfterSeconds: RETENTION_SECONDS, name: 'substitution_lookup_miss_ttl' });

module.exports = mongoose.model('SubstitutionLookupMiss', schema);
module.exports.RETENTION_SECONDS = RETENTION_SECONDS;
