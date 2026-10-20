const mongoose = require('mongoose');
// Registered so name lookups never depend on route load order.
require('../users/user.model');
require('../recipes/recipe.model');
require('../ingredients/ingredient.model');
require('../substitutions/substitution.model');
require('../moderator-applications/moderator-application.model');

// Display names for the audit viewer, looked up at read time so rows stay
// small and signed. Names are only a convenience: a failed, slow or empty
// lookup yields null and the viewer falls back to a plain description.
const MAX_NAME = 120;
const LOOKUP_TIMEOUT_MS = 2000;

function text(value) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, MAX_NAME) : null;
}
function ids(values) {
  return [...new Set(values.filter(Boolean).map(String))].filter((id) => mongoose.isValidObjectId(id));
}
async function nameMap(modelName, field, wanted) {
  if (!wanted.length) return new Map();
  const rows = await mongoose.model(modelName).find({ _id: { $in: wanted } }).select(field).lean();
  return new Map(rows.map((row) => [String(row._id), row]));
}

async function lookupNames(records) {
  const of = (type) => records.filter((record) => record.targetType === type).map((record) => record.targetId);
  const [applications, substitutions] = await Promise.all([
    nameMap('ModeratorApplication', 'userId', ids(of('moderator_application'))),
    nameMap('Substitution', 'sourceIngredientId substituteIngredientId', ids(of('substitution'))),
  ]);
  const applicantIds = [...applications.values()].map((row) => row.userId);
  const ingredientIds = [...substitutions.values()].flatMap((row) => [row.sourceIngredientId, row.substituteIngredientId]);
  const [users, recipes, ingredients] = await Promise.all([
    nameMap('User', 'name', ids([...records.map((record) => record.actorUserId), ...of('user'), ...applicantIds])),
    nameMap('Recipe', 'title', ids(of('recipe'))),
    nameMap('Ingredient', 'name', ids([...of('ingredient'), ...ingredientIds])),
  ]);
  return records.map((record) => {
    const id = String(record.targetId);
    let targetName = null;
    if (record.targetType === 'user') targetName = text(users.get(id)?.name);
    else if (record.targetType === 'recipe') targetName = text(recipes.get(id)?.title);
    else if (record.targetType === 'ingredient') targetName = text(ingredients.get(id)?.name);
    else if (record.targetType === 'moderator_application') {
      targetName = text(users.get(String(applications.get(id)?.userId))?.name);
    } else if (record.targetType === 'substitution') {
      const row = substitutions.get(id);
      const from = text(ingredients.get(String(row?.sourceIngredientId))?.name);
      const to = text(ingredients.get(String(row?.substituteIngredientId))?.name);
      targetName = from && to ? `${from} → ${to}` : null;
    }
    return { ...record, actorName: text(users.get(String(record.actorUserId))?.name), targetName };
  });
}

async function attachNames(records) {
  let timer;
  try {
    return await Promise.race([
      lookupNames(records),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), LOOKUP_TIMEOUT_MS); }),
    ]);
  } catch {
    return records.map((record) => ({ ...record, actorName: null, targetName: null }));
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { attachNames };
