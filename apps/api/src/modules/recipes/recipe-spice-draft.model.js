const mongoose = require('mongoose');

// Private sidecar. Never populate this from Recipe or any consumer reader.
// Collection/index provisioning requires separate isolated-environment approval.
const schema = new mongoose.Schema({
  recipeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Recipe', required: true, immutable: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  baseRecipeUpdatedAt: { type: Date, required: true },
  baseRecipeVersion: { type: Number, default: null },
  version: { type: Number, required: true, min: 0, default: 0 },
  status: { type: String, enum: ['needs_review', 'approved', 'published'], required: true },
  previewInput: { type: mongoose.Schema.Types.Mixed, required: true },
  preview: { type: mongoose.Schema.Types.Mixed, required: true },
  overrides: { type: [mongoose.Schema.Types.Mixed], required: true },
  alternatives: { type: [mongoose.Schema.Types.Mixed], required: true },
  reviewDigest: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  approval: { type: mongoose.Schema.Types.Mixed, default: null },
  publication: { type: mongoose.Schema.Types.Mixed, default: null },
}, { collection: 'recipe_spice_drafts', strict: 'throw', timestamps: true,
  autoIndex: false, autoCreate: false, versionKey: false });
schema.index({ recipeId: 1, createdBy: 1, updatedAt: -1, _id: -1 });
module.exports = mongoose.model('RecipeSpiceDraft', schema);
