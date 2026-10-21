const recipeService = require('./recipe.service');
const spiceAutomationService = require('./recipe-spice-automation.service');
const spiceDraftService = require('./recipe-spice-draft.service');
const recipeUrlImportService = require('./recipe-url-import.service');
const { toPublicRecipe, toStaffRecipe, toReviewQueueItem, toServingTimeEstimate } = require('./recipe.serializer');
const userService = require('../users/user.service');
const staffNotifications = require('../notifications/staff-notification.service');
const { sendSuccess } = require('../../shared/http/response');
const { asyncHandler } = require('../../shared/http/async-handler');
const { CAPABILITIES, hasCapability } = require('../../shared/security/capabilities');

// Staff see who created, last edited and published a recipe, by name. Names are looked up
// together for the whole response; if the lookup fails the ids are still returned.
async function attachStaffAttribution(dtos) {
  const list = Array.isArray(dtos) ? dtos : [dtos];
  const ids = [...new Set(list.flatMap((dto) => [dto.createdBy, dto.updatedBy, dto.publishedBy]).filter(Boolean))];
  let names = new Map();
  if (ids.length > 0) {
    try {
      names = new Map((await userService.getPublicUsersByIds(ids)).map((user) => [user.id, user.name]));
    } catch { /* names are a convenience; ids remain */ }
  }
  for (const dto of list) {
    dto.createdByName = names.get(dto.createdBy) ?? null;
    dto.updatedByName = names.get(dto.updatedBy) ?? null;
    dto.publishedByName = names.get(dto.publishedBy) ?? null;
  }
  return dtos;
}

// Tell the person who created a recipe when somebody else changed or published it.
function notifyCreatorOfOtherEdit(recipe, req, verb) {
  const creator = recipe?.createdBy ? String(recipe.createdBy._id || recipe.createdBy) : null;
  if (!creator || creator === String(req.auth.userId)) return;
  staffNotifications.notifyUser(creator, async () => {
    const [actor] = await userService.getPublicUsersByIds([req.auth.userId]);
    return {
      type: 'recipeEditedByOther',
      eventKey: 'recipeEditedByOther:' + String(recipe._id) + ':' + String(req.auth.userId) + ':' + verb,
      title: verb === 'published' ? 'Your recipe was published by someone else' : 'Someone edited your recipe',
      body: (actor?.name || 'Another moderator') + ' ' + verb + ' ' + recipe.title + '.',
      action: { kind: 'recipe', recipeId: recipe._id },
    };
  });
}

async function staffRecipe(recipe, options) {
  return attachStaffAttribution(toStaffRecipe(recipe, options));
}

function toPagination({ page, limit, total }) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

const listRecipes = asyncHandler(async (req, res) => {
  const {
    search,
    publicationStatus,
    region,
    category,
    difficulty,
    dietaryTag,
    dietaryTags,
    ingredientId,
    excludeRecipeId,
    maxPrepTimeMinutes,
    totalTimeBucket,
    status,
    page,
    limit,
    sort,
  } = req.validated.query;
  const canReadAll = hasCapability(req.auth.role, CAPABILITIES.CATALOG_READ_ALL);

  const { items, total } = await recipeService.listRecipes({
    search,
    publicationStatus,
    region,
    category,
    difficulty,
    dietaryTag,
    dietaryTags,
    ingredientId,
    excludeRecipeId,
    maxPrepTimeMinutes,
    totalTimeBucket,
    status,
    page,
    limit,
    sort,
    isAdmin: canReadAll,
  });

  const serialized = items.map((recipe) => (
    canReadAll
      ? toStaffRecipe(recipe, { includeRatingSummary: sort === 'topRated' })
      : toPublicRecipe(recipe, { includeRatingSummary: sort === 'topRated' })
  ));
  sendSuccess(res, {
    recipes: canReadAll ? await attachStaffAttribution(serialized) : serialized,
    pagination: toPagination({ page, limit, total }),
  });
});

const listSmartCollections = asyncHandler(async (req, res) => {
  const smartCollections = await recipeService.listSmartCollections();
  sendSuccess(res, { smartCollections });
});

const getSmartCollection = asyncHandler(async (req, res) => {
  const { groupKey } = req.validated.params;
  const { page, limit } = req.validated.query;
  const { smartCollection, items, total } = await recipeService.getSmartCollection({
    groupKey,
    page,
    limit,
  });
  sendSuccess(res, {
    smartCollection,
    recipes: items.map(toPublicRecipe),
    pagination: toPagination({ page, limit, total }),
  });
});

const getRecipe = asyncHandler(async (req, res) => {
  const { recipeId } = req.params;
  const canReadAll = hasCapability(req.auth.role, CAPABILITIES.CATALOG_READ_ALL);
  const canWrite = hasCapability(req.auth.role, CAPABILITIES.CATALOG_WRITE);

  const recipe = await recipeService.getRecipeById(recipeId, { isAdmin: canReadAll, includeSpiceAutomation: canWrite });
  sendSuccess(res, { recipe: canReadAll
    ? await staffRecipe(recipe, { includeCooking: true, includeSpiceAutomation: canWrite })
    : toPublicRecipe(recipe, { includeCooking: true }) });
});

const getServingTimeEstimate = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const timeEstimate = await recipeService.getServingTimeEstimate(req.params.recipeId, {
    ...req.validated.query, isAdmin: hasCapability(req.auth.role, CAPABILITIES.CATALOG_READ_ALL),
  });
  delete req.headers['if-none-match'];
  delete req.headers['if-modified-since'];
  sendSuccess(res, { timeEstimate: toServingTimeEstimate(timeEstimate) });
});
const previewServingTimeEstimate = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  sendSuccess(res, { timeEstimate: toServingTimeEstimate(recipeService.estimateServingTime(req.body)) });
});

const createRecipe = asyncHandler(async (req, res) => {
  const recipe = await recipeService.createRecipe(req.body, { actorId: req.auth.userId, actorSessionId: req.auth.sessionId });
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true }) }, 201);
});

const createDraft = asyncHandler(async (req, res) => {
  const recipe = await recipeService.createDraft(req.body, { actorId: req.auth.userId, actorSessionId: req.auth.sessionId });
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true }) }, 201);
});

const checkRecipeDuplicates = asyncHandler(async (req, res) => {
  const duplicateReview = await recipeService.checkRecipeDuplicates(req.body);
  sendSuccess(res, { duplicateReview });
});

const updateRecipe = asyncHandler(async (req, res) => {
  const { recipeId } = req.params;
  const recipe = await recipeService.updateRecipe(recipeId, req.body, { actorId: req.auth.userId, actorSessionId: req.auth.sessionId });
  notifyCreatorOfOtherEdit(recipe, req, 'edited');
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true, includeSpiceAutomation: true }) });
});

const updateRecipeSpiceAutomation = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  delete req.headers['if-none-match']; delete req.headers['if-modified-since'];
  const recipe = await recipeService.updateRecipeSpiceAutomation(req.params.recipeId, req.body, {
    actorId: req.auth.userId, actorSessionId: req.auth.sessionId,
  });
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true, includeSpiceAutomation: true }) });
});

const publishRecipe = asyncHandler(async (req, res) => {
  const { recipeId } = req.params;
  const recipe = await recipeService.publishRecipe(recipeId, req.body, { actorId: req.auth.userId, actorSessionId: req.auth.sessionId });
  notifyCreatorOfOtherEdit(recipe, req, 'published');
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true }) });
});

const submitForReview = asyncHandler(async (req, res) => {
  const recipe = await recipeService.submitRecipeForReview(req.params.recipeId, req.body, {
    actorId: req.auth.userId, actorSessionId: req.auth.sessionId,
  });
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true }) });
});

const listReviewQueue = asyncHandler(async (req, res) => {
  const { page, limit } = req.validated.query;
  const { items, total } = await recipeService.listRecipeReviewQueue({ page, limit });
  res.set('Cache-Control', 'no-store');
  sendSuccess(res, { recipes: items.map(toReviewQueueItem), pagination: toPagination({ page, limit, total }) });
});

const approveReview = asyncHandler(async (req, res) => {
  const recipe = await recipeService.approveRecipeReview(req.params.recipeId, req.body, {
    actorId: req.auth.userId, actorSessionId: req.auth.sessionId,
  });
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true }) });
});

const rejectReview = asyncHandler(async (req, res) => {
  const recipe = await recipeService.rejectRecipeReview(req.params.recipeId, req.body, {
    actorId: req.auth.userId, actorSessionId: req.auth.sessionId,
  });
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true }) });
});

const getRecipePublishReadiness = asyncHandler(async (req, res) => {
  const { recipeId } = req.params;
  const publishReadiness = await recipeService.getRecipePublishReadiness(recipeId, req.body);
  sendSuccess(res, { publishReadiness });
});

const archiveRecipe = asyncHandler(async (req, res) => {
  const { recipeId } = req.params;
  const recipe = await recipeService.archiveRecipe(recipeId, req.body || {}, { actorId: req.auth.userId, actorSessionId: req.auth.sessionId });
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true }) });
});

const restoreRecipe = asyncHandler(async (req, res) => {
  const { recipeId } = req.params;
  const recipe = await recipeService.restoreRecipe(recipeId, req.body, { actorId: req.auth.userId, actorSessionId: req.auth.sessionId });
  sendSuccess(res, { recipe: await staffRecipe(recipe, { includeCooking: true }) });
});

const importRecipeUrl = asyncHandler(async (req, res) => {
  const result = await recipeUrlImportService.importRecipeUrl(req.body.url);
  sendSuccess(res, result);
});

const previewSpiceSuggestions = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const spiceSuggestions = await spiceAutomationService.previewSpiceSuggestions(req.params.recipeId, req.body);
  sendSuccess(res, { spiceSuggestions });
});

const spiceDraftAction = (action) => asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  delete req.headers['if-none-match']; delete req.headers['if-modified-since'];
  const actor = { actorId: req.auth.userId, actorSessionId: req.auth.sessionId, role: req.auth.role };
  const { recipeId, draftId } = req.params;
  if (action === 'list') return sendSuccess(res, { spiceDrafts: await spiceDraftService.list(recipeId, actor) });
  if (action === 'get') return sendSuccess(res, { spiceDraft: await spiceDraftService.get(recipeId, draftId, actor) });
  if (action === 'publish') {
    const result = await spiceDraftService.publish(recipeId, draftId, req.body, actor);
    return sendSuccess(res, { spiceDraft: result.spiceDraft, recipe: await staffRecipe(result.recipe, { includeCooking: true }) });
  }
  const result = action === 'approve' ? await spiceDraftService.approve(recipeId, draftId, req.body, actor)
    : await spiceDraftService.save(recipeId, draftId, req.body, actor);
  return sendSuccess(res, { spiceDraft: result }, action === 'create' ? 201 : 200);
});

module.exports = {
  spiceDraftAction,
  previewSpiceSuggestions,
  getServingTimeEstimate,
  previewServingTimeEstimate,
  listRecipes,
  listSmartCollections,
  getSmartCollection,
  getRecipe,
  createRecipe,
  createDraft,
  checkRecipeDuplicates,
  updateRecipe,
  updateRecipeSpiceAutomation,
  getRecipePublishReadiness,
  publishRecipe,
  submitForReview,
  listReviewQueue,
  approveReview,
  rejectReview,
  archiveRecipe,
  restoreRecipe,
  importRecipeUrl,
};
