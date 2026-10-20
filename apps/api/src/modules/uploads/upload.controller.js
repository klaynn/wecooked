const recipeImageService = require('./recipe-image.service');
const { sendSuccess } = require('../../shared/http/response');
const { asyncHandler } = require('../../shared/http/async-handler');
const auditService = require('../audit/audit.service');

const uploadRecipeImage = asyncHandler(async (req, res) => {
  const image = await recipeImageService.uploadRecipeImage(req.file);
  // Best effort and after the fact: the image is already stored, and a failed audit
  // write must not turn a successful upload into an error. insertV2 reports its own
  // write drops, so a failure is visible to operators, not silent.
  try {
    await auditService.insertV2({
      eventType: 'catalog.recipe_image.uploaded', actorKind: 'verified_user',
      actorUserId: req.auth.userId, actorRole: req.auth.role, actorSessionId: req.auth.sessionId,
      targetType: null, targetId: null, outcome: 'success', reasonCode: null,
      metadata: { assetId: image.assetId, sizeBytes: req.file.size },
    }, { operation: 'catalog.recipe_image.uploaded' });
  } catch (error) {
    console.error('Recipe image upload audit failed.', { errorName: error?.name || 'Error' });
  }
  sendSuccess(res, { image }, 201);
});

module.exports = { uploadRecipeImage };
