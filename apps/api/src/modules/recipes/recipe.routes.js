const { Router } = require('express');
const recipeController = require('./recipe.controller');
const { validate } = require('../../middleware/validate.middleware');
const { authenticate } = require('../../middleware/authenticate.middleware');
const { requireCapability } = require('../../middleware/require-capability.middleware');
const { probationGuard, blockWhileReviewPending } = require('../../middleware/probation.middleware');
const {
  requireCatalogReadAllForNonActive,
  requireCatalogWriteForDraftList,
} = require('../../middleware/catalog-read.middleware');
const { CAPABILITIES } = require('../../shared/security/capabilities');
const {
  recipeImportIpRateLimiter,
  recipeImportUserRateLimiter,
} = require('../../middleware/rate-limiter');
const {
  recipeParamsSchema,
  listRecipesSchema,
  listSmartCollectionsSchema,
  getSmartCollectionSchema,
  createRecipeSchema,
  createDraftSchema,
  duplicateCheckSchema,
  updateRecipeSchema,
  publishRecipeSchema,
  publishReadinessSchema,
  reviewQueueSchema,
  reviewApproveSchema,
  reviewRejectSchema,
  lifecycleRecipeSchema,
  importRecipeUrlSchema,
  servingTimeEstimateSchema,
  servingTimePreviewSchema,
  spicePreviewSchema,
  spiceDraftSchemas,
  spiceAutomationSchema,
} = require('./recipe.validation');

const router = Router();

for (const [method, suffix, action] of [
  ['get', '', 'list'], ['post', '', 'create'], ['get', '/:draftId', 'get'],
  ['patch', '/:draftId', 'update'], ['post', '/:draftId/approve', 'approve'], ['post', '/:draftId/publish', 'publish'],
]) {
  router[method](`/:recipeId/spice-drafts${suffix}`, authenticate, requireCapability(CAPABILITIES.CATALOG_WRITE),
    ...(method === 'get' ? [] : [probationGuard('own-draft')]),
    validate(spiceDraftSchemas[action]),
    ...(method === 'get' ? [] : [blockWhileReviewPending]),
    recipeController.spiceDraftAction(action));
}

router.post('/:recipeId/spice-automation/preview', authenticate, requireCapability(CAPABILITIES.CATALOG_WRITE),
  validate(spicePreviewSchema), recipeController.previewSpiceSuggestions);
router.patch('/:recipeId/spice-automation', authenticate, requireCapability(CAPABILITIES.CATALOG_WRITE),
  probationGuard('own-draft'), validate(spiceAutomationSchema), blockWhileReviewPending, recipeController.updateRecipeSpiceAutomation);

router.post('/time-estimate/preview', authenticate, requireCapability(CAPABILITIES.CATALOG_WRITE),
  validate(servingTimePreviewSchema), recipeController.previewServingTimeEstimate);
router.get('/:recipeId/time-estimate', authenticate, validate(servingTimeEstimateSchema), recipeController.getServingTimeEstimate);

function preventRecipeListRevalidation(req, res, next) {
  // Lists always return a body. Response cache policy alone does not prevent
  // Express from converting a matching conditional GET into a bodyless 304.
  // Discard validators replayed by a transport cache for this endpoint.
  delete req.headers['if-none-match'];
  delete req.headers['if-modified-since'];
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  next();
}

router.get(
  '/smart-collections',
  authenticate,
  validate(listSmartCollectionsSchema),
  recipeController.listSmartCollections
);

router.get(
  '/smart-collections/:groupKey',
  authenticate,
  validate(getSmartCollectionSchema),
  recipeController.getSmartCollection
);

router.post(
  '/duplicate-check',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  validate(duplicateCheckSchema),
  recipeController.checkRecipeDuplicates
);

router.post(
  '/import-url',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  recipeImportIpRateLimiter,
  recipeImportUserRateLimiter,
  validate(importRecipeUrlSchema),
  recipeController.importRecipeUrl
);

router.get(
  '/',
  preventRecipeListRevalidation,
  authenticate,
  validate(listRecipesSchema),
  requireCatalogWriteForDraftList,
  requireCatalogReadAllForNonActive,
  recipeController.listRecipes
);
router.post(
  '/:recipeId/publish-readiness',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  validate(publishReadinessSchema),
  recipeController.getRecipePublishReadiness
);
// Admin review of probation moderators' recipes (catalog.review: approve/reject only).
router.get('/review-queue', authenticate, requireCapability(CAPABILITIES.CATALOG_REVIEW),
  validate(reviewQueueSchema), recipeController.listReviewQueue);
router.post('/review-queue/:recipeId/approve', authenticate, requireCapability(CAPABILITIES.CATALOG_REVIEW),
  validate(reviewApproveSchema), recipeController.approveReview);
router.post('/review-queue/:recipeId/reject', authenticate, requireCapability(CAPABILITIES.CATALOG_REVIEW),
  validate(reviewRejectSchema), recipeController.rejectReview);
// A probation moderator's replacement for publish.
router.post('/:recipeId/submit-review', authenticate, requireCapability(CAPABILITIES.CATALOG_WRITE),
  validate(publishRecipeSchema), recipeController.submitForReview);

router.get('/:recipeId', authenticate, validate(recipeParamsSchema), recipeController.getRecipe);

router.post(
  '/drafts',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  validate(createDraftSchema),
  recipeController.createDraft
);
router.post(
  '/',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  // POST / creates a recipe already published, which review would be bypassed by.
  probationGuard('forbid'),
  validate(createRecipeSchema),
  recipeController.createRecipe
);
router.post(
  '/:recipeId/publish',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  validate(publishRecipeSchema),
  recipeController.publishRecipe
);
router.post(
  '/:recipeId/archive',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  probationGuard('own'),
  validate(lifecycleRecipeSchema),
  recipeController.archiveRecipe
);
router.post(
  '/:recipeId/restore',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  probationGuard('own'),
  validate(lifecycleRecipeSchema),
  recipeController.restoreRecipe
);
router.patch(
  '/:recipeId',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  probationGuard('own-draft'),
  validate(updateRecipeSchema),
  blockWhileReviewPending,
  recipeController.updateRecipe
);
router.delete(
  '/:recipeId',
  authenticate,
  requireCapability(CAPABILITIES.CATALOG_WRITE),
  probationGuard('own'),
  validate(recipeParamsSchema),
  recipeController.archiveRecipe
);

module.exports = router;
