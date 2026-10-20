const mongoose = require('mongoose');
const { UNITS, validateQuantityForUnit } = require('../../shared/constants/measurement-units');
const { SLUG_MAX_LENGTH, SLUG_PATTERN } = require('../../shared/validation/slug');
const { isPublicHttpsUrl } = require('../../shared/validation/public-https-url');
const { RECIPE_REGIONS, RECIPE_CATEGORIES, RECIPE_DIETARY_TAGS } = require('@wecooked/contracts');

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const PUBLICATION_STATUSES = ['draft', 'published'];

const DIETARY_TAGS = RECIPE_DIETARY_TAGS;

const MAX_TITLE_LENGTH = 150;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_PREP_TIME_MINUTES = 1440;
const MAX_COOK_TIME_MINUTES = 1440;
// MAX_SERVINGS stays the legacy read ceiling (public listing filter) so older
// recipes stay visible; new and edited recipes are limited to the authored max.
const MAX_SERVINGS = 100;
const MAX_AUTHORED_SERVINGS = 30;
const MAX_INGREDIENTS = 50;
const MAX_INSTRUCTIONS = 50;
const MAX_INSTRUCTION_LENGTH = 1000;
const MAX_INGREDIENT_NOTE_LENGTH = 200;
const MAX_IMAGE_URL_LENGTH = 2000;
const MAX_IMAGE_ASSET_ID_LENGTH = 255;
const MAX_NUTRITION_SOURCE_LABEL_LENGTH = 500;
const SPICE_LEVELS = ['none', 'mild', 'medium', 'hot', 'extra_hot'];

function validServingTimePolicy(value) {
  if (value == null) return true;
  if (typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== 1) return false;
  const batch = value.mode === 'reviewed_batch';
  const keys = batch ? ['schemaVersion', 'mode', 'servingsPerBatch', 'minutesPerBatch'] : ['schemaVersion', 'mode'];
  return ['heuristic', 'authored_only', 'prep_only', 'reviewed_batch'].includes(value.mode)
    && Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key))
    && (!batch || (Number.isInteger(value.servingsPerBatch) && value.servingsPerBatch >= 1 && value.servingsPerBatch <= 100
      && Number.isInteger(value.minutesPerBatch) && value.minutesPerBatch >= 1 && value.minutesPerBatch <= 1440));
}

function collapseWhitespace(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : value;
}

function hasUnicodeLetter(value) {
  return typeof value === 'string' && /\p{L}/u.test(value);
}

// One entry per (ingredientId, use) pair — the same canonical Ingredient may
// legitimately appear twice in the same recipe (e.g. garlic for a marinade
// and again for garnish), so entries are never deduplicated.
const recipeIngredientSchema = new mongoose.Schema(
  {
    ingredientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Ingredient',
      required: true,
    },
    quantity: {
      type: Number,
    },
    unit: {
      type: String,
      required: true,
      enum: UNITS,
    },
    note: {
      type: String,
      trim: true,
      maxlength: MAX_INGREDIENT_NOTE_LENGTH,
    },
    optional: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false }
);

// Cross-field rule that a plain per-path validator can't express: quantity
// is required and must be a finite number > 0 for every measurable unit,
// and must be absent for unit "toTaste" (e.g. "salt to taste"). A
// pre('validate') hook on the subdocument schema runs for every array
// element, unlike a per-path custom validator which Mongoose may skip when
// the value itself is undefined. Shared with ShoppingList.items, which
// pairs the same quantity/unit semantics — see
// shared/constants/measurement-units.js.
recipeIngredientSchema.pre('validate', validateQuantityForUnit);

const spiceAlternativeSchema = new mongoose.Schema({
  spiceLevel: { type: String, required: true, enum: SPICE_LEVELS },
  ingredients: {
    type: [recipeIngredientSchema], required: true,
    validate: (entries) => Array.isArray(entries) && entries.length >= 1 && entries.length <= MAX_INGREDIENTS,
  },
}, { _id: false, strict: 'throw' });

const stepTimerSchema = new mongoose.Schema({
  stepOrder: { type: Number, required: true, min: 1, max: MAX_INSTRUCTIONS, validate: Number.isInteger },
  servings: { type: Number, required: true, min: 1, max: MAX_AUTHORED_SERVINGS, validate: Number.isInteger },
  spiceLevel: { type: String, enum: SPICE_LEVELS, default: null },
  durationSeconds: { type: Number, required: true, min: 1, max: 10800, validate: Number.isInteger },
}, { _id: false, strict: 'throw' });

// Private staff authoring metadata. Usage identity is the current complete-list
// index plus canonical Ingredient ID; ingredient-list writes invalidate it.
const heatAdjustableUsageSchema = new mongoose.Schema({
  usageIndex: { type: Number, required: true, min: 0, max: MAX_INGREDIENTS - 1, validate: Number.isInteger },
  ingredientId: { type: mongoose.Schema.Types.ObjectId, required: true },
}, { _id: false, strict: 'throw' });
const spiceAutomationSchema = new mongoose.Schema({
  schemaVersion: { type: Number, required: true, enum: [1] },
  heatUsages: { type: [heatAdjustableUsageSchema], required: true, validate: (entries) => Array.isArray(entries) && entries.length <= MAX_INGREDIENTS },
}, { _id: false, strict: 'throw' });

const cookingSchema = new mongoose.Schema({
  schemaVersion: { type: Number, required: true, enum: [1] },
  defaultSpiceLevel: { type: String, enum: SPICE_LEVELS, default: null },
  spiceAlternatives: { type: [spiceAlternativeSchema], required: true },
  stepTimers: { type: [stepTimerSchema], required: true },
}, { _id: false, strict: 'throw' });

const nonnegativeFiniteNumber = {
  validator: (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0,
  message: 'Nutrition values must be finite nonnegative numbers.',
};

const NUTRITION_NUMBER_KEYS = [
  'caloriesKcal',
  'proteinGrams',
  'carbohydrateGrams',
  'fatGrams',
  'sugarGrams',
  'fiberGrams',
];
const NUTRITION_KEYS = ['schemaVersion', 'basis', ...NUTRITION_NUMBER_KEYS].sort();

function isExactNutrition(value) {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  if (keys.length !== NUTRITION_KEYS.length || keys.some((key, index) => key !== NUTRITION_KEYS[index])) {
    return false;
  }
  return value.schemaVersion === 1
    && value.basis === 'perServing'
    && NUTRITION_NUMBER_KEYS.every((key) => nonnegativeFiniteNumber.validator(value[key]));
}

// The public nutrition payload is intentionally stored separately from its
// internal provenance so a field-by-field serializer can expose the exact v1
// object without leaking staff identity or audit metadata. Mixed prevents both
// numeric-string coercion and silent removal of unknown keys before the exact
// object validator runs.

const nutritionProvenanceSchema = new mongoose.Schema(
  {
    sourceKind: { type: String, required: true, enum: ['manual', 'jsonLd'] },
    sourceLabel: { type: String, required: true, trim: true, maxlength: MAX_NUTRITION_SOURCE_LABEL_LENGTH },
    sourceUrl: {
      type: String,
      trim: true,
      maxlength: MAX_IMAGE_URL_LENGTH,
      validate: {
        validator: (value) => value == null || isPublicHttpsUrl(value),
        message: 'nutrition source URL must be a public HTTPS URL without credentials.',
      },
    },
    acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    acceptedAt: { type: Date, required: true },
  },
  { _id: false, strict: 'throw' }
);

function isStructurallyValidStepArray(arr) {
  return (
    Array.isArray(arr) &&
    arr.length <= MAX_INSTRUCTIONS &&
    arr.every((step) => typeof step === 'string' && step.length >= 3 && hasUnicodeLetter(step))
  );
}

const recipeSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      set: collapseWhitespace,
      minlength: 2,
      maxlength: MAX_TITLE_LENGTH,
      validate: {
        validator: (value) => typeof value === 'string' && (value.match(/\p{L}/gu) || []).length >= 2,
        message: 'Title must contain at least 2 letters.',
      },
    },
    description: {
      type: String,
      trim: true,
      maxlength: MAX_DESCRIPTION_LENGTH,
    },
    // Optional canonical metadata. Missing remains meaningful for Drafts and
    // Published recipes; populated values must come from the shared contract.
    region: {
      type: String,
      enum: RECIPE_REGIONS,
    },
    category: {
      type: String,
      enum: RECIPE_CATEGORIES,
    },
    difficulty: {
      type: String,
      enum: DIFFICULTIES,
    },
    prepTimeMinutes: {
      type: Number,
      min: 1,
      max: MAX_PREP_TIME_MINUTES,
      validate: {
        validator: Number.isInteger,
        message: 'prepTimeMinutes must be an integer.',
      },
    },
    cookTimeMinutes: {
      type: Number,
      required() { return this.publicationStatus === 'published'; },
      min: 3,
      max: MAX_COOK_TIME_MINUTES,
      validate: {
        validator: Number.isInteger,
        message: 'cookTimeMinutes must be an integer.',
      },
    },
    servings: {
      type: Number,
      min: 1,
      max: MAX_AUTHORED_SERVINGS,
      validate: {
        validator: Number.isInteger,
        message: 'servings must be an integer.',
      },
    },
    nutrition: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
      validate: {
        validator: (value) => value == null || isExactNutrition(value),
        message: 'Nutrition must be a complete exact v1 per-serving object.',
      },
    },
    // Internal only. recipe.serializer.js never exposes acceptedBy or
    // acceptedAt, and the consumer representation exposes none of this object.
    nutritionProvenance: {
      type: nutritionProvenanceSchema,
      default: undefined,
    },
    ingredients: {
      type: [recipeIngredientSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length <= MAX_INGREDIENTS,
        message: `ingredients must contain no more than ${MAX_INGREDIENTS} entries.`,
      },
    },
    cooking: { type: cookingSchema, default: undefined },
    // Private authoring metadata; opt-in selected only for staff detail reads.
    spiceAutomation: { type: spiceAutomationSchema, default: undefined, select: false },
    servingTimePolicy: { type: mongoose.Schema.Types.Mixed, default: undefined, validate: { validator: validServingTimePolicy, message: 'Invalid serving-time policy.' } },
    servingTimePolicyProvenance: {
      type: new mongoose.Schema({
        acceptedBy: { type: mongoose.Schema.Types.ObjectId, required: true },
        acceptedAt: { type: Date, required: true },
        policyVersion: { type: String, enum: ['serving-time-v1'], required: true },
        contextHash: { type: String, match: /^[a-f0-9]{64}$/, required: true },
      }, { _id: false, strict: 'throw' }),
      default: undefined,
    },
    instructions: {
      type: [{ type: String, trim: true, maxlength: MAX_INSTRUCTION_LENGTH }],
      validate: {
        validator: isStructurallyValidStepArray,
        message: `instructions must contain no more than ${MAX_INSTRUCTIONS} non-empty steps, in order.`,
      },
    },
    dietaryTags: {
      type: [{ type: String, enum: DIETARY_TAGS }],
      default: [],
    },
    imageUrl: {
      type: String,
      trim: true,
      maxlength: MAX_IMAGE_URL_LENGTH,
      validate: {
        validator: (value) => value == null || isPublicHttpsUrl(value),
        message: 'imageUrl must be a public HTTPS URL without credentials.',
      },
    },
    // Internal database-query fact derived only by the server from imageUrl
    // via isPublicHttpsUrl. It is deliberately not defaulted: legacy rows must
    // fail closed until the explicit RANK1 backfill has classified them.
    imageUrlIsPublicHttps: {
      type: Boolean,
      select: false,
    },
    // Kept separate from image eligibility; absent optional source URLs do not
    // require a true value, while present URLs must be classified by the server.
    nutritionSourceUrlIsPublicHttps: {
      type: Boolean,
      select: false,
    },
    // Internal Cloudinary management metadata. It is intentionally absent
    // from recipe.serializer.js and requires no migration for legacy records.
    imageAssetId: {
      type: String,
      trim: true,
      maxlength: MAX_IMAGE_ASSET_ID_LENGTH,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    // Intentionally has no default. During the M20 transition, a missing
    // value identifies a legacy complete recipe and is treated as published
    // by explicit service/query compatibility logic. New authoring writes
    // always set this field.
    publicationStatus: {
      type: String,
      enum: PUBLICATION_STATUSES,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    publishedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    // Admin review of a probation moderator's recipe. The recipe stays a `draft` while
    // `status` is 'pending' or 'rejected', so no consumer query can ever surface it.
    // Absent for every recipe that was never submitted for review.
    review: {
      type: new mongoose.Schema({
        status: { type: String, enum: ['pending', 'rejected', 'approved'], required: true },
        submittedAt: { type: Date },
        submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        reviewedAt: { type: Date },
        reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        rejectionReason: { type: String, trim: true, maxlength: 500 },
      }, { _id: false }),
      default: undefined,
    },
    publishedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    // Recipe indexes are release-managed. In particular, the weighted text
    // index must pass the RANK1 catalogue preflight and may be created only by
    // the explicit migration command, never as a side effect of API startup.
    autoIndex: false,
  }
);

recipeSchema.pre('validate', function validateManagedImageConsistency() {
  if (this.imageAssetId != null && !this.imageUrl) {
    this.invalidate('imageAssetId', 'imageAssetId requires imageUrl.');
  }
});

recipeSchema.pre('validate', function validateNutritionProvenanceConsistency() {
  if (this.nutrition != null && this.nutritionProvenance == null) {
    this.invalidate('nutritionProvenance', 'nutrition requires server-owned provenance.');
  }
  if (this.nutrition == null && this.nutritionProvenance != null) {
    this.invalidate('nutritionProvenance', 'nutrition provenance requires nutrition.');
  }
});

// Primary list-filtering shapes; ingredients.ingredientId backs the
// "recipes using this ingredient" lookup (also useful for later
// recommendation logic); title backs titleAsc/titleDesc sort and search.
recipeSchema.index({ isActive: 1, region: 1 });
recipeSchema.index({ isActive: 1, category: 1 });
recipeSchema.index({ isActive: 1, difficulty: 1 });
recipeSchema.index({ isActive: 1, publicationStatus: 1, createdAt: -1 });
recipeSchema.index({ publicationStatus: 1, isActive: 1, updatedAt: -1 });
recipeSchema.index({ 'ingredients.ingredientId': 1 });
recipeSchema.index({ title: 1 });
recipeSchema.index(
  { title: 'text', description: 'text' },
  {
    name: 'recipe_title_description_text_v1',
    weights: { title: 10, description: 1 },
    default_language: 'english',
    language_override: 'language',
  }
);

const Recipe = mongoose.model('Recipe', recipeSchema);

module.exports = Recipe;
module.exports.DIFFICULTIES = DIFFICULTIES;
module.exports.PUBLICATION_STATUSES = PUBLICATION_STATUSES;
module.exports.SPICE_LEVELS = SPICE_LEVELS;
module.exports.UNITS = UNITS;
module.exports.DIETARY_TAGS = DIETARY_TAGS;
module.exports.REGIONS = RECIPE_REGIONS;
module.exports.CATEGORIES = RECIPE_CATEGORIES;
module.exports.SLUG_MAX_LENGTH = SLUG_MAX_LENGTH;
module.exports.SLUG_PATTERN = SLUG_PATTERN;
module.exports.MAX_TITLE_LENGTH = MAX_TITLE_LENGTH;
module.exports.MAX_DESCRIPTION_LENGTH = MAX_DESCRIPTION_LENGTH;
module.exports.MAX_PREP_TIME_MINUTES = MAX_PREP_TIME_MINUTES;
module.exports.MAX_COOK_TIME_MINUTES = MAX_COOK_TIME_MINUTES;
module.exports.MAX_SERVINGS = MAX_SERVINGS;
module.exports.MAX_AUTHORED_SERVINGS = MAX_AUTHORED_SERVINGS;
module.exports.MAX_INGREDIENTS = MAX_INGREDIENTS;
module.exports.MAX_INSTRUCTIONS = MAX_INSTRUCTIONS;
module.exports.MAX_INSTRUCTION_LENGTH = MAX_INSTRUCTION_LENGTH;
module.exports.MAX_INGREDIENT_NOTE_LENGTH = MAX_INGREDIENT_NOTE_LENGTH;
module.exports.MAX_IMAGE_URL_LENGTH = MAX_IMAGE_URL_LENGTH;
module.exports.MAX_IMAGE_ASSET_ID_LENGTH = MAX_IMAGE_ASSET_ID_LENGTH;
module.exports.MAX_NUTRITION_SOURCE_LABEL_LENGTH = MAX_NUTRITION_SOURCE_LABEL_LENGTH;
