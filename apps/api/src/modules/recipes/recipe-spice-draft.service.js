const { createHash } = require('node:crypto');
const drafts = require('./recipe-spice-draft.repository');
const recipes = require('./recipe.repository');
const recipeService = require('./recipe.service');
const userService = require('../users/user.service');
const { buildSpicePreview } = require('./recipe-spice-automation.service');
const { spiceDraftSchemas, cookingSchema, cookingContextIssues, ingredientsArraySchema } = require('./recipe.validation');
const { CAPABILITIES, hasCapability } = require('../../shared/security/capabilities');
const { AppError } = require('../../shared/errors/app-error');

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const plain = (value) => typeof value?.toObject === 'function' ? value.toObject() : value;
const id = (value) => String(value?._id || value).toLowerCase();
const iso = (value) => new Date(value).toISOString();
function fail(code, message, statusCode = 409) { throw new AppError(message, { code, statusCode }); }
function authorize(actor) {
  if (!/^[a-f\d]{24}$/i.test(actor?.actorId || '') || !hasCapability(actor?.role, CAPABILITIES.CATALOG_WRITE)) {
    fail('FORBIDDEN', 'Recipe-authoring access is required.', 403);
  }
}
function parse(action, recipeId, draftId, body) {
  const result = spiceDraftSchemas[action].safeParse({ params: { recipeId, ...(draftId ? { draftId } : {}) }, query: {}, ...(body ? { body } : {}) });
  if (!result.success) fail('VALIDATION_ERROR', 'Invalid spice draft request.', 400);
  return result.data.body;
}
async function source(recipeId, session, { allowInactive = false } = {}) {
  const recipe = plain(await recipes.findByIdWithIngredients(recipeId, ...(session ? [{ session }] : [])));
  if (!recipe || (!allowInactive && recipe.isActive !== true)) fail('RECIPE_NOT_FOUND', 'Active recipe not found.', 404);
  if (!['draft', 'published'].includes(recipe.publicationStatus ?? 'published')) fail('RECIPE_NOT_FOUND', 'Recipe unavailable.', 404);
  if (recipe.__v !== undefined && (!Number.isSafeInteger(recipe.__v) || recipe.__v < 0 || recipe.__v >= Number.MAX_SAFE_INTEGER)) {
    fail('RECIPE_EDIT_CONFLICT', 'Recipe revision is invalid.');
  }
  return recipe;
}
async function owned(recipeId, draftId, actor, session) {
  const draft = await drafts.get(recipeId, draftId, actor.actorId, session);
  if (!draft) fail('SPICE_DRAFT_NOT_FOUND', 'Spice draft not found.', 404);
  return draft;
}
function isStale(draft, recipe) {
  return recipe.isActive !== true || iso(draft.baseRecipeUpdatedAt) !== iso(recipe.updatedAt) || draft.baseRecipeVersion !== (recipe.__v ?? null);
}
function assertCurrent(draft, recipe) {
  if (isStale(draft, recipe)) fail('RECIPE_STALE', 'Source recipe changed. Regenerate a new spice draft against its current revision.');
}
function version(draft, expected) {
  if (draft.status === 'published') fail('SPICE_DRAFT_IMMUTABLE', 'Published spice history cannot be edited.');
  if (draft.version !== expected) fail('SPICE_DRAFT_CONFLICT', 'Spice draft changed. Reload it before continuing.');
}
function usage(entry) {
  const result = { ingredientId: id(entry.ingredientId) };
  for (const field of ['quantity', 'unit', 'note', 'optional']) if (Object.hasOwn(entry, field)) result[field] = entry[field];
  return result;
}
function cookingWith(recipe, preview, alternatives) {
  const original = plain(recipe.cooking);
  return { schemaVersion: 1, defaultSpiceLevel: original?.defaultSpiceLevel ?? preview.baseSpiceLevel,
    spiceAlternatives: [...(original?.spiceAlternatives || []).map((value) => ({ spiceLevel: value.spiceLevel,
      ingredients: value.ingredients.map((entry) => usage(plain(entry))) })), ...alternatives],
    stepTimers: (original?.stepTimers || []).map((timer) => ({ stepOrder: timer.stepOrder,
      servings: timer.servings, spiceLevel: timer.spiceLevel ?? null, durationSeconds: timer.durationSeconds })) };
}
function generate(recipeId, recipe, body) {
  const preview = buildSpicePreview(recipeId, recipe, body.previewInput);
  if (preview.previewDigest !== body.previewDigest) fail('SPICE_PREVIEW_STALE', 'Preview changed. Regenerate and review before saving.');
  if (preview.candidates.some((candidate) => !['suggested', 'requires_moderator_review'].includes(candidate.status))) {
    fail('SPICE_SUGGESTION_UNSUPPORTED', 'Unsupported or protected alternatives cannot be saved.', 422);
  }
  const overrides = [...body.overrides].sort((a, b) => a.spiceLevel.localeCompare(b.spiceLevel) || a.usageIndex - b.usageIndex);
  const seen = new Set();
  for (const override of overrides) {
    const key = `${override.spiceLevel}:${override.usageIndex}`;
    const candidate = preview.candidates.find((entry) => entry.spiceLevel === override.spiceLevel);
    const change = candidate?.changes.find((entry) => entry.usageIndex === override.usageIndex);
    if (seen.has(key) || change?.action !== 'quantity' || change.unit === 'toTaste') {
      fail('VALIDATION_ERROR', 'Only distinct, supported marked numeric usages may be overridden in their original units.', 400);
    }
    seen.add(key);
  }
  const alternatives = preview.candidates.map((candidate) => {
    // None removes rows, so its overrides are prohibited above; positive levels retain indices.
    const ingredients = candidate.ingredients.map((entry, usageIndex) => {
      const override = overrides.find((value) => value.spiceLevel === candidate.spiceLevel && value.usageIndex === usageIndex);
      return { ...entry, ...(override ? { quantity: override.quantity } : {}) };
    });
    if (!ingredientsArraySchema.safeParse(ingredients).success) fail('VALIDATION_ERROR', 'Invalid reviewed quantities.', 400);
    return { spiceLevel: candidate.spiceLevel, ingredients };
  });
  // Recheck every existing and proposed reference, including optional Ingredients.
  const all = [...recipe.ingredients, ...(recipe.cooking?.spiceAlternatives || []).flatMap((entry) => entry.ingredients)];
  if (all.some((entry) => entry.ingredientId?.isActive !== true)) fail('RECIPE_INGREDIENT_INACTIVE', 'Every ingredient must exist and be active.', 422);
  const cooking = cookingWith(recipe, preview, alternatives);
  if (!cookingSchema.safeParse(cooking).success || cookingContextIssues({ ...recipe, cooking }).length) {
    fail('VALIDATION_ERROR', 'Spice alternatives or authored timer references are invalid.', 400);
  }
  const reviewDigest = hash({ previewDigest: preview.previewDigest, overrides, alternatives });
  return { previewInput: body.previewInput, preview, overrides, alternatives, reviewDigest };
}
function regenerate(recipeId, recipe, draft) {
  assertCurrent(draft, recipe);
  const generated = generate(recipeId, recipe, { previewInput: draft.previewInput,
    previewDigest: draft.preview.previewDigest, overrides: draft.overrides });
  if (generated.reviewDigest !== draft.reviewDigest || hash(generated.alternatives) !== hash(draft.alternatives)) {
    fail('SPICE_PREVIEW_STALE', 'Saved review no longer matches the server-generated alternatives.');
  }
  return generated;
}
function dto(draft, recipe) {
  return { id: id(draft._id), recipeId: id(draft.recipeId), version: draft.version, status: draft.status,
    stale: draft.status !== 'published' && isStale(draft, recipe), baseRecipeUpdatedAt: iso(draft.baseRecipeUpdatedAt),
    previewInput: draft.previewInput, preview: draft.preview, overrides: draft.overrides,
    alternatives: draft.alternatives, reviewDigest: draft.reviewDigest, approval: draft.approval ?? null,
    publication: draft.publication ?? null, createdAt: iso(draft.createdAt), updatedAt: iso(draft.updatedAt) };
}
async function list(recipeId, actor) {
  authorize(actor); parse('list', recipeId);
  const recipe = await source(recipeId, undefined, { allowInactive: true });
  return (await drafts.list(recipeId, actor.actorId)).map((draft) => dto(draft, recipe));
}
async function get(recipeId, draftId, actor) {
  authorize(actor); parse('get', recipeId, draftId);
  const draft = await owned(recipeId, draftId, actor);
  return dto(draft, await source(recipeId, undefined, { allowInactive: true }));
}
async function save(recipeId, draftId, body, actor) {
  authorize(actor); body = parse(draftId ? 'update' : 'create', recipeId, draftId, body);
  const previous = draftId ? await owned(recipeId, draftId, actor) : null;
  if (previous) version(previous, body.expectedVersion);
  const recipe = await source(recipeId);
  if (previous) assertCurrent(previous, recipe);
  const generated = generate(recipeId, recipe, body);
  const fields = { ...generated, baseRecipeUpdatedAt: recipe.updatedAt, baseRecipeVersion: recipe.__v ?? null,
    status: 'needs_review', approval: null, publication: null, updatedBy: actor.actorId };
  const saved = previous
    ? await drafts.replace(recipeId, draftId, actor.actorId, body.expectedVersion, fields)
    : await drafts.create({ ...fields, recipeId, createdBy: actor.actorId, version: 0 });
  if (!saved) fail('SPICE_DRAFT_CONFLICT', 'Spice draft changed. Reload before saving.');
  return dto(saved, recipe);
}
async function approve(recipeId, draftId, body, actor) {
  authorize(actor); body = parse('approve', recipeId, draftId, body);
  const draft = await owned(recipeId, draftId, actor); version(draft, body.expectedVersion);
  const recipe = await source(recipeId); const generated = regenerate(recipeId, recipe, draft);
  const levels = generated.alternatives.map((value) => value.spiceLevel).sort();
  if (body.reviewDigest !== draft.reviewDigest || JSON.stringify([...body.reviewedLevels].sort()) !== JSON.stringify(levels)
    || (levels.includes('none') && !body.confirmRemovals)
    || (recipe.cooking?.defaultSpiceLevel == null && !body.confirmBaseline)) {
    fail('SPICE_REVIEW_REQUIRED', 'Review every level, all warnings, removals and any new baseline before approval.', 400);
  }
  const approval = { actorId: actor.actorId, approvedAt: new Date().toISOString(), reviewDigest: draft.reviewDigest,
    reviewedLevels: levels, acknowledgeWarnings: true, confirmRemovals: Boolean(body.confirmRemovals), confirmBaseline: Boolean(body.confirmBaseline) };
  const saved = await drafts.replace(recipeId, draftId, actor.actorId, body.expectedVersion,
    { status: 'approved', approval, updatedBy: actor.actorId });
  if (!saved) fail('SPICE_DRAFT_CONFLICT', 'Spice draft changed during approval.');
  return dto(saved, recipe);
}
async function publish(recipeId, draftId, body, actor) {
  authorize(actor); body = parse('publish', recipeId, draftId, body);
  try {
    const auditRow = userService.buildPrivilegedAuditRow({
      eventType: 'catalog.recipe.updated', actorKind: 'verified_user', actorUserId: actor.actorId,
      actorRole: 'moderator', actorSessionId: actor.actorSessionId, targetType: 'recipe',
      targetId: recipeId, outcome: 'success', reasonCode: null, metadata: {},
    }, 'CATALOG_RECIPE_WRITE');
    return await drafts.transaction(async (session) => {
      const draft = await owned(recipeId, draftId, actor, session);
      // A committed receipt is the idempotency key, even if Recipe later changes.
      if (draft.status === 'published') {
        if (draft.publication?.inputVersion !== body.expectedVersion || draft.reviewDigest !== body.reviewDigest) {
          fail('SPICE_DRAFT_CONFLICT', 'Publication retry does not match the committed operation.');
        }
        const recipe = await source(recipeId, session, { allowInactive: true });
        return { spiceDraft: dto(draft, recipe), recipe };
      }
      version(draft, body.expectedVersion);
      const recipe = await source(recipeId, session);
      const generated = regenerate(recipeId, recipe, draft);
      if (draft.status !== 'approved' || draft.approval?.reviewDigest !== draft.reviewDigest || body.reviewDigest !== draft.reviewDigest) {
        fail('SPICE_APPROVAL_REQUIRED', 'Approve this exact saved revision before publication.');
      }
      // Reuse normal Recipe validation, __v CAS and monotonically increasing updatedAt.
      // Only cooking is patched: publication status and ordinary readiness are untouched.
      const outcome = await userService.runPrivilegedAuditInSession({
        session, actorUserId: actor.actorId, actorSessionId: actor.actorSessionId,
        capability: 'catalog.write', operation: 'CATALOG_RECIPE_WRITE',
        row: auditRow,
        mutate: async (transactionSession) => {
          const updated = await recipeService.updateRecipe(recipeId, {
            expectedUpdatedAt: iso(draft.baseRecipeUpdatedAt), cooking: cookingWith(recipe, generated.preview, generated.alternatives),
          }, { actorId: actor.actorId, session: transactionSession, spiceAlternativeAppendOnly: true });
          const publication = { actorId: actor.actorId, publishedAt: new Date().toISOString(), inputVersion: body.expectedVersion,
            recipeUpdatedAt: iso(updated.updatedAt), recipeVersion: updated.__v, reviewDigest: draft.reviewDigest };
          const saved = await drafts.replace(recipeId, draftId, actor.actorId, body.expectedVersion,
            { status: 'published', publication, updatedBy: actor.actorId }, transactionSession);
          if (!saved) fail('SPICE_DRAFT_CONFLICT', 'Spice draft changed during publication. No changes were committed.');
          return { winner: true, spiceDraft: dto(saved, updated), recipe: updated };
        },
      });
      return { spiceDraft: outcome.spiceDraft, recipe: outcome.recipe };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Never fall back to independent writes. A lost commit acknowledgement is
    // reconciled by GET or an identical publish retry against the stored receipt.
    fail('SPICE_PUBLICATION_UNAVAILABLE', 'Publication could not be confirmed. Reload the spice draft or retry the identical operation; an isolated transaction-capable database is required.', 503);
  }
}
module.exports = { list, get, save, approve, publish };
