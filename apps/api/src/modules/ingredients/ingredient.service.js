const ingredientRepository = require('./ingredient.repository');
const mongoose = require('mongoose');
const userService = require('../users/user.service');
const auditService = require('../audit/audit.service');
const { assertIngredientCanDeactivate } = require('./ingredient-dependency.guard');
const { AppError } = require('../../shared/errors/app-error');
const { resolveIngredientLines } = require('./ingredient-resolution');
const { classifyProposedIngredientAliasWarnings } = require('./ingredient-alias-collisions');

const DUPLICATE_KEY_ERROR_CODE = 11000;
const MAX_DEACTIVATION_WRITE_ATTEMPTS = 2;

function runIngredientAuditMutation({ actorId, actorSessionId, eventType, ingredientId, mutate }) {
  return userService.runPrivilegedAuditTransaction({
    actorUserId: actorId, actorSessionId, capability: 'catalog.write',
    operation: 'CATALOG_INGREDIENT_WRITE',
    event: { eventType, actorKind: 'verified_user', actorUserId: actorId,
      actorRole: 'moderator', actorSessionId, targetType: 'ingredient',
      targetId: ingredientId, outcome: 'success', reasonCode: null, metadata: {} },
    mutate,
  });
}

const SORT_MAP = {
  nameAsc: { name: 1 },
  nameDesc: { name: -1 },
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
};

function normalizeName(name) {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

// Trims/collapses whitespace and drops case-insensitive duplicates within
// the same ingredient, preserving the first-seen casing of each alias.
function normalizeAliases(aliases = []) {
  const seen = new Set();
  const result = [];
  for (const raw of aliases) {
    const trimmed = raw.trim().replace(/\s+/g, ' ');
    const key = trimmed.toLowerCase();
    if (trimmed && !seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

function normalizeAllergenTags(allergenTags = []) {
  return [...new Set(allergenTags)];
}

function duplicateNameError() {
  return new AppError('An ingredient with this name already exists.', {
    statusCode: 409,
    code: 'INGREDIENT_ALREADY_EXISTS',
  });
}

function notFoundError() {
  return new AppError('Ingredient not found.', { statusCode: 404, code: 'INGREDIENT_NOT_FOUND' });
}

function editConflictError() {
  return new AppError('Ingredient changed while it was being updated. Refresh and try again.', {
    statusCode: 409,
    code: 'INGREDIENT_EDIT_CONFLICT',
  });
}

function forbiddenStatusError() {
  return new AppError('You do not have permission to view archived ingredients.', {
    statusCode: 403,
    code: 'FORBIDDEN',
  });
}

// Escapes regex metacharacters so free-text search input is always treated
// as a literal substring match, never as attacker-controlled regex syntax.
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function createIngredient({ name, aliases = [], category, allergenTags = [] }, { actorId, actorSessionId } = {}) {
  const trimmedName = name.trim();

  try {
    const ingredientId = new mongoose.Types.ObjectId();
    const data = {
      _id: ingredientId,
      name: trimmedName,
      normalizedName: normalizeName(trimmedName),
      aliases: normalizeAliases(aliases),
      category,
      allergenTags: normalizeAllergenTags(allergenTags),
    };
    const outcome = await runIngredientAuditMutation({
      actorId, actorSessionId, eventType: 'catalog.ingredient.created', ingredientId,
      mutate: async (session) => ({ winner: true, ingredient: await ingredientRepository.createIngredient(data, { session }) }),
    });
    return outcome.ingredient;
  } catch (err) {
    if (err && err.code === DUPLICATE_KEY_ERROR_CODE) {
      throw duplicateNameError();
    }
    throw err;
  }
}

// Raw lookup with no visibility filtering, for trusted cross-module use
// (e.g. SubstitutionService validating a referenced ingredient) rather than
// direct HTTP responses. Returns null when not found; never throws.
function findIngredientById(id) {
  return ingredientRepository.findById(id);
}

// HTTP-facing lookup: a non-admin caller gets a 404 for an archived
// ingredient exactly as if it didn't exist, rather than a distinguishing
// error that would reveal it once existed.
async function getIngredientById(id, { isAdmin } = {}) {
  const ingredient = await ingredientRepository.findById(id);
  if (!ingredient || (!ingredient.isActive && !isAdmin)) {
    throw notFoundError();
  }
  return ingredient;
}

async function listIngredients({ search, category, allergen, status, page, limit, sort, isAdmin }) {
  if ((status === 'inactive' || status === 'all') && !isAdmin) {
    throw forbiddenStatusError();
  }

  const filter = {};
  if (status === 'active') {
    filter.isActive = true;
  } else if (status === 'inactive') {
    filter.isActive = false;
  }
  if (category) {
    filter.category = category;
  }
  if (allergen) {
    filter.allergenTags = allergen;
  }
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: pattern }, { aliases: pattern }];
  }

  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    ingredientRepository.findMany({ filter, sort: SORT_MAP[sort], skip, limit }),
    ingredientRepository.countByFilter(filter),
  ]);

  return { items, total, page, limit };
}

async function resolveIngredients(lines) {
  const catalog = await ingredientRepository.findActiveResolutionCatalog();
  return resolveIngredientLines(lines, catalog);
}

async function findAliasCollisions({ name, aliases, ingredientId }) {
  const catalog = await ingredientRepository.findAliasCollisionCatalog();
  return classifyProposedIngredientAliasWarnings({
    name: name.trim(),
    aliases: normalizeAliases(aliases),
    ingredientId,
  }, catalog);
}

async function applyInactiveUpdate(id, update, { runValidators = true, session, returnOutcome = false } = {}) {
  let existing = await ingredientRepository.findById(id);
  if (!existing) {
    throw notFoundError();
  }

  for (let attempt = 0; attempt < MAX_DEACTIVATION_WRITE_ATTEMPTS; attempt += 1) {
    const expectedIsActive = existing.isActive === true;
    if (expectedIsActive) {
      await assertIngredientCanDeactivate(id);
    }
    const updated = await ingredientRepository.updateByIdIfActiveState(
      id,
      expectedIsActive,
      update,
      { runValidators, session }
    );
    if (updated) {
      return returnOutcome ? { ingredient: updated, changed: expectedIsActive } : updated;
    }

    existing = await ingredientRepository.findById(id);
    if (!existing) {
      throw notFoundError();
    }
  }

  throw editConflictError();
}

async function updateIngredient(id, patch, { actorId, actorSessionId } = {}) {
  const existing = patch.isActive === undefined ? null : await ingredientRepository.findById(id);
  if (patch.isActive !== undefined && !existing) throw notFoundError();
  const update = {};
  if (patch.name !== undefined) {
    const trimmedName = patch.name.trim();
    update.name = trimmedName;
    update.normalizedName = normalizeName(trimmedName);
  }
  if (patch.aliases !== undefined) {
    update.aliases = normalizeAliases(patch.aliases);
  }
  if (patch.category !== undefined) {
    update.category = patch.category;
  }
  if (patch.allergenTags !== undefined) {
    update.allergenTags = normalizeAllergenTags(patch.allergenTags);
  }
  if (patch.isActive !== undefined) {
    update.isActive = patch.isActive;
  }

  try {
    const eventType = patch.isActive === true && !existing?.isActive
      ? 'catalog.ingredient.restored'
      : patch.isActive === false && existing?.isActive
        ? 'catalog.ingredient.archived' : 'catalog.ingredient.updated';
    const outcome = await runIngredientAuditMutation({
      actorId, actorSessionId, eventType, ingredientId: existing?._id || id,
      mutate: async (session) => {
        const updated = patch.isActive === false
          ? await applyInactiveUpdate(id, { $set: update }, { session })
          : await ingredientRepository.updateById(id, { $set: update }, { session });
        if (!updated) throw notFoundError();
        return { winner: true, ingredient: updated };
      },
    });
    return outcome.ingredient;
  } catch (err) {
    if (err && err.code === DUPLICATE_KEY_ERROR_CODE) {
      throw duplicateNameError();
    }
    throw err;
  }
}

async function archiveIngredient(id, { actorId, actorSessionId } = {}) {
  try {
    return await archiveIngredientNow(id, { actorId, actorSessionId });
  } catch (error) {
    if (error?.code === 'INGREDIENT_HAS_ACTIVE_DEPENDENCIES') {
      try {
        await auditService.insertV2({
          eventType: 'catalog.ingredient.archive_refused', actorKind: 'verified_user',
          actorUserId: actorId, actorRole: 'moderator', actorSessionId, targetType: 'ingredient',
          targetId: id, outcome: 'failure', reasonCode: 'HAS_ACTIVE_DEPENDENCIES', metadata: {},
        });
      } catch { /* insertV2 reports its own write drops */ }
    }
    throw error;
  }
}

async function archiveIngredientNow(id, { actorId, actorSessionId }) {
  const outcome = await runIngredientAuditMutation({
    actorId, actorSessionId, eventType: 'catalog.ingredient.archived', ingredientId: id,
    mutate: async (session) => {
      const result = await applyInactiveUpdate(
        id, { $set: { isActive: false } }, { runValidators: false, session, returnOutcome: true }
      );
      return { winner: result.changed, ingredient: result.ingredient };
    },
  });
  return outcome.ingredient;
}

module.exports = {
  createIngredient,
  findIngredientById,
  getIngredientById,
  listIngredients,
  updateIngredient,
  archiveIngredient,
  resolveIngredients,
  findAliasCollisions,
};
