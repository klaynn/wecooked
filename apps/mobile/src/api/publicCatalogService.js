// Guest (signed-out) catalog reads — GET /api/v1/public/*.
//
// Read-only by construction: this module exposes only GET wrappers, and every
// call passes `auth: false`, so the shared client never attaches a bearer token
// and never attempts a refresh+retry for a guest. Nothing here can write, and
// nothing here imports the token store or any signed-in feature service.
//
// Responses are checked for the shape the guest screens render and reduced to
// a plain object, so an unexpected payload fails loudly as a normal ApiError
// instead of crashing a screen mid-render.

import { ApiError, api } from './client';

const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;
export const GUEST_PAGE_SIZE = 20;

function malformed() {
  return new ApiError('The server returned an unexpected response.', {
    kind: 'api',
    code: 'PUBLIC_CATALOG_MALFORMED',
    status: 0,
  });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseRating(value) {
  if (!isRecord(value)) return null;
  if (!Number.isFinite(value.averageRating) || !Number.isFinite(value.ratingCount)) return null;
  return { averageRating: value.averageRating, ratingCount: value.ratingCount };
}

export function parseCard(recipe) {
  if (!isRecord(recipe) || typeof recipe.id !== 'string' || typeof recipe.title !== 'string') {
    throw malformed();
  }
  return {
    id: recipe.id,
    title: recipe.title,
    description: typeof recipe.description === 'string' ? recipe.description : '',
    region: recipe.region ?? null,
    category: recipe.category ?? null,
    difficulty: recipe.difficulty ?? null,
    prepTimeMinutes: Number.isFinite(recipe.prepTimeMinutes) ? recipe.prepTimeMinutes : null,
    cookTimeMinutes: Number.isFinite(recipe.cookTimeMinutes) ? recipe.cookTimeMinutes : null,
    servings: Number.isFinite(recipe.servings) ? recipe.servings : null,
    dietaryTags: Array.isArray(recipe.dietaryTags) ? recipe.dietaryTags : [],
    imageUrl: typeof recipe.imageUrl === 'string' ? recipe.imageUrl : null,
    ratingSummary: parseRating(recipe.ratingSummary),
  };
}

function parseIngredientEntry(entry) {
  if (!isRecord(entry) || !isRecord(entry.ingredient) || typeof entry.ingredient.name !== 'string') {
    throw malformed();
  }
  return {
    ingredient: { id: String(entry.ingredient.id), name: entry.ingredient.name },
    quantity: Number.isFinite(entry.quantity) ? entry.quantity : null,
    unit: typeof entry.unit === 'string' ? entry.unit : '',
    note: typeof entry.note === 'string' ? entry.note : null,
    optional: entry.optional === true,
  };
}

export function parseDetail(recipe) {
  const card = parseCard(recipe);
  if (!Array.isArray(recipe.ingredients) || !Array.isArray(recipe.instructions)) throw malformed();
  return {
    ...card,
    ingredients: recipe.ingredients.map(parseIngredientEntry),
    instructions: recipe.instructions.filter((step) => typeof step === 'string'),
  };
}

export function parseSubstitution(entry) {
  if (
    !isRecord(entry)
    || !isRecord(entry.sourceIngredient)
    || !isRecord(entry.substituteIngredient)
    || typeof entry.sourceIngredient.name !== 'string'
    || typeof entry.substituteIngredient.name !== 'string'
  ) {
    throw malformed();
  }
  return {
    id: String(entry.id),
    source: { id: String(entry.sourceIngredient.id), name: entry.sourceIngredient.name },
    substitute: { id: String(entry.substituteIngredient.id), name: entry.substituteIngredient.name },
    contexts: Array.isArray(entry.contexts) ? entry.contexts.filter((c) => typeof c === 'string') : [],
    notes: typeof entry.notes === 'string' ? entry.notes : null,
  };
}

function parsePagination(value, page) {
  if (!isRecord(value) || !Number.isFinite(value.total) || !Number.isFinite(value.totalPages)) {
    throw malformed();
  }
  return { page, total: value.total, totalPages: value.totalPages };
}

/** Counts plus featured / newest cards for the guest Home. */
export async function getOverview() {
  const data = await api.get('/public/overview', { auth: false });
  const overview = data?.overview;
  if (!isRecord(overview) || !isRecord(overview.counts)) throw malformed();
  return {
    counts: {
      recipes: Number.isFinite(overview.counts.recipes) ? overview.counts.recipes : 0,
      substitutions: Number.isFinite(overview.counts.substitutions) ? overview.counts.substitutions : 0,
    },
    featured: (overview.featured || []).map(parseCard),
    newest: (overview.newest || []).map(parseCard),
  };
}

export async function listRecipes({ search, difficulty, dietaryTag, sort, page = 1 } = {}) {
  const data = await api.get('/public/recipes', {
    auth: false,
    query: { search: search?.trim() || undefined, difficulty, dietaryTag, sort, page, limit: GUEST_PAGE_SIZE },
  });
  if (!Array.isArray(data?.recipes)) throw malformed();
  return { recipes: data.recipes.map(parseCard), pagination: parsePagination(data.pagination, page) };
}

export async function getRecipe(recipeId) {
  const data = await api.get(`/public/recipes/${encodeURIComponent(recipeId)}`, { auth: false });
  if (!isRecord(data?.recipe)) throw malformed();
  return parseDetail(data.recipe);
}

export async function listSubstitutions({ sourceIngredientId, page = 1 } = {}) {
  if (sourceIngredientId !== undefined && !OBJECT_ID_RE.test(String(sourceIngredientId))) {
    // Never forward a non-canonical id to the server.
    return { substitutions: [], pagination: { page, total: 0, totalPages: 0 } };
  }
  const data = await api.get('/public/substitutions', {
    auth: false,
    query: { sourceIngredientId, page, limit: GUEST_PAGE_SIZE },
  });
  if (!Array.isArray(data?.substitutions)) throw malformed();
  return {
    substitutions: data.substitutions.map(parseSubstitution),
    pagination: parsePagination(data.pagination, page),
  };
}
