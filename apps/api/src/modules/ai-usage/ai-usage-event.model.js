const mongoose = require('mongoose');

// One row per OpenAI request. Holds no user id, prompt or reply: this is an
// operational spend counter, not a transcript. `credits` is cost in units of
// $0.0001 (see CREDITS_PER_USD), computed from the tokens OpenAI reported.
const count = { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true };
const schema = new mongoose.Schema({
  feature: { type: String, required: true, trim: true, maxlength: 80, immutable: true },
  credits: count,
  inputTokens: { ...count, default: 0 },
  outputTokens: { ...count, default: 0 },
  createdAt: { type: Date, required: true, default: Date.now, immutable: true },
}, { strict: 'throw', versionKey: false });
schema.index({ createdAt: -1 });

module.exports = mongoose.model('AiUsageEvent', schema);
