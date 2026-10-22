const mongoose = require('mongoose');

// One row per billable AI provider call. Deliberately holds no user id, prompt or
// reply: usage totals are an operational counter, not a transcript.
const schema = new mongoose.Schema({
  feature: { type: String, required: true, trim: true, maxlength: 80, immutable: true },
  credits: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true },
  createdAt: { type: Date, required: true, default: Date.now, immutable: true },
}, { strict: 'throw', versionKey: false });
schema.index({ createdAt: -1 });

module.exports = mongoose.model('AiUsageEvent', schema);
