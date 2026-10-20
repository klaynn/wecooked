const mongoose = require('mongoose');

const KINDS = Object.freeze(['first_publications', 'favorite_adds', 'registrations',
  'cook_finish_account_days', 'recipe_favorite_adds']);

// Append-only sealed daily observations. Read-only in this slice: nothing writes
// here until capture (PRED2 P1/P2) is approved, so every forecast is
// insufficient_history until then.
const schema = new mongoose.Schema({
  kind: { type: String, enum: KINDS, required: true, immutable: true },
  seriesId: { type: String, required: true, match: /^[a-zA-Z0-9_.:-]{1,128}$/, immutable: true },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, immutable: true },
  revision: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  availableAt: { type: Date, required: true, immutable: true },
  coverageVerified: { type: Boolean, required: true, immutable: true },
  count: { type: Number, default: null, immutable: true },
}, { strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false });

schema.index({ kind: 1, seriesId: 1, date: 1, revision: 1 }, { unique: true, name: 'forecast_observation_series_day_revision' });

module.exports = mongoose.model('ForecastObservation', schema);
module.exports.KINDS = KINDS;
