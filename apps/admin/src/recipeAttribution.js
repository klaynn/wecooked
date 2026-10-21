// Who touched a recipe, for staff. Names come from the API (createdByName etc.); ids are
// compared so "edited by someone else" does not depend on a name being available.

function formatWhen(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function label(name, id) {
  if (name) return name;
  return id ? 'a former staff member' : null;
}

// True when the last editor is not the person who created the recipe.
export function editedByAnotherPerson(recipe) {
  return Boolean(recipe?.createdBy && recipe?.updatedBy && recipe.createdBy !== recipe.updatedBy);
}

// [{ key, text }] lines such as "Created by Maria · Oct 1, 2026". Empty for recipes with no record.
export function attributionLines(recipe) {
  if (!recipe) return [];
  const lines = [];
  const created = label(recipe.createdByName, recipe.createdBy);
  if (created) lines.push({ key: 'created', text: `Created by ${created}${formatWhen(recipe.createdAt) ? ` · ${formatWhen(recipe.createdAt)}` : ''}` });
  const edited = label(recipe.updatedByName, recipe.updatedBy);
  if (edited && (editedByAnotherPerson(recipe) || recipe.updatedAt !== recipe.createdAt)) {
    lines.push({
      key: 'edited',
      text: `Last edited by ${edited}${formatWhen(recipe.updatedAt) ? ` · ${formatWhen(recipe.updatedAt)}` : ''}`,
      other: editedByAnotherPerson(recipe),
    });
  }
  const published = label(recipe.publishedByName, recipe.publishedBy);
  if (published && recipe.publicationStatus !== 'draft') {
    lines.push({ key: 'published', text: `Published by ${published}${formatWhen(recipe.publishedAt) ? ` · ${formatWhen(recipe.publishedAt)}` : ''}` });
  }
  return lines;
}

// Short badge for list rows, or null.
export function editedByBadge(recipe) {
  if (!editedByAnotherPerson(recipe)) return null;
  const name = label(recipe.updatedByName, recipe.updatedBy);
  return name ? `Edited by ${name}` : null;
}
