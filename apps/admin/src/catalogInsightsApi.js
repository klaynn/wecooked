import { api } from './apiClient.js';

const ITEM_KEYS = ['ingredientId', 'name', 'category', 'publishedRecipeCount', 'missesLast30Days'];

export function getSubstitutionGaps() {
  return api.get('/catalog-insights/substitution-gaps');
}

function validItem(item) {
  return item && typeof item === 'object' && !Array.isArray(item)
    && Object.keys(item).length === ITEM_KEYS.length && ITEM_KEYS.every((key) => Object.hasOwn(item, key))
    && typeof item.ingredientId === 'string' && item.ingredientId !== ''
    && typeof item.name === 'string' && typeof item.category === 'string'
    && Number.isSafeInteger(item.publishedRecipeCount) && item.publishedRecipeCount >= 0
    && (item.missesLast30Days === null || (Number.isSafeInteger(item.missesLast30Days) && item.missesLast30Days >= 5));
}

export function validGapList(data) {
  return Boolean(data) && Array.isArray(data.items) && data.items.every(validItem)
    && Number.isSafeInteger(data.totalGaps) && data.totalGaps >= data.items.length
    && Number.isSafeInteger(data.limit) && data.limit > 0;
}

export function getCatalogOverview() {
  return api.get('/catalog-insights/overview');
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const hasKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const allCounts = (value, keys) => hasKeys(value, keys) && keys.every((key) => isCount(value[key]));
const ADDED = ['recipes', 'ingredients', 'substitutions'];

export function validCatalogOverview(data) {
  if (!hasKeys(data, ['generatedAtUtc', 'recipes', 'reviewQueue', 'ingredients', 'substitutions', 'recent'])) return false;
  const queue = data.reviewQueue;
  const queueOk = hasKeys(queue, ['waiting', 'oldestSubmittedAt']) && isCount(queue.waiting)
    && (queue.oldestSubmittedAt === null
      || (typeof queue.oldestSubmittedAt === 'string' && new Date(queue.oldestSubmittedAt).toISOString() === queue.oldestSubmittedAt));
  return Number.isFinite(Date.parse(data.generatedAtUtc))
    && allCounts(data.recipes, ['published', 'draft', 'pendingReview', 'sentBack', 'archived'])
    && queueOk && queue.waiting === data.recipes.pendingReview
    && (queue.waiting > 0 || queue.oldestSubmittedAt === null)
    && allCounts(data.ingredients, ['active', 'inactive', 'activeWithoutAliases'])
    && data.ingredients.activeWithoutAliases <= data.ingredients.active
    && allCounts(data.substitutions, ['active', 'inactive', 'activeIngredients', 'ingredientsWithSubstitute'])
    && data.substitutions.activeIngredients === data.ingredients.active
    && data.substitutions.ingredientsWithSubstitute <= data.substitutions.activeIngredients
    && hasKeys(data.recent, ['days7', 'days30'])
    && allCounts(data.recent.days7, ADDED) && allCounts(data.recent.days30, ADDED)
    && ADDED.every((key) => data.recent.days7[key] <= data.recent.days30[key]);
}

export async function loadCatalogOverview(request = getCatalogOverview) {
  try {
    const data = await request();
    return validCatalogOverview(data) ? { status: 'ready', data } : { status: 'error', data: null };
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) return { status: 'denied', data: null };
    return { status: 'error', data: null };
  }
}

export async function loadSubstitutionGaps(request = getSubstitutionGaps) {
  try {
    const data = await request();
    return validGapList(data) ? { status: 'ready', data } : { status: 'error', data: null };
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) return { status: 'denied', data: null };
    return { status: 'error', data: null };
  }
}

// Moderator chart: records created per Manila day over the last 30 days.
export const CATALOG_ACTIVITY_KEYS = ['recipes', 'ingredients', 'substitutions'];

export function getCatalogActivity() {
  return api.get('/catalog-insights/activity');
}

export function validCatalogActivity(data) {
  const iso = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  if (!hasKeys(data, ['periodEndUtc', 'generatedAtUtc', 'timeZone', 'daily']) || data.timeZone !== 'Asia/Manila'
    || !iso(data.periodEndUtc) || !iso(data.generatedAtUtc) || !hasKeys(data.daily, ['buckets'])) return false;
  const buckets = data.daily.buckets;
  return Array.isArray(buckets) && buckets.length === 30 && buckets.every((bucket, index) => hasKeys(bucket, ['localDate', 'fromUtc', 'toUtc', ...CATALOG_ACTIVITY_KEYS])
    && /^\d{4}-\d{2}-\d{2}$/.test(bucket.localDate) && iso(bucket.fromUtc) && iso(bucket.toUtc)
    && CATALOG_ACTIVITY_KEYS.every((key) => isCount(bucket[key]))
    && (index === 0 || buckets[index - 1].localDate < bucket.localDate));
}

export async function loadCatalogActivity(request = getCatalogActivity) {
  try {
    const data = await request();
    return validCatalogActivity(data) ? { status: 'ready', data } : { status: 'error', data: null };
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) return { status: 'denied', data: null };
    return { status: 'error', data: null };
  }
}
