const mongoose = require('mongoose');

const CAPTION_MAX_LENGTH = 2000;

const communityPostSchema = new mongoose.Schema(
  {
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    caption: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: CAPTION_MAX_LENGTH,
    },
    recipeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Recipe' },
    // Moderator removal is soft: the content is hidden from every user-facing read
    // but kept as evidence and can be restored. `removedAt: null` also matches
    // documents written before this field existed.
    removedAt: { type: Date, default: null },
    removedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    removalReason: { type: String, trim: true, maxlength: 500, default: null },
  },
  { timestamps: true }
);

// Global feed order is fixed and deterministic: newest timestamp first, then
// newest ObjectId when two posts share a timestamp.
communityPostSchema.index({ createdAt: -1, _id: -1 });
communityPostSchema.index({ authorId: 1, createdAt: -1, _id: -1 });
communityPostSchema.index({ removedAt: 1, createdAt: -1, _id: -1 });

const CommunityPost = mongoose.model('CommunityPost', communityPostSchema);

module.exports = CommunityPost;
module.exports.CAPTION_MAX_LENGTH = CAPTION_MAX_LENGTH;
