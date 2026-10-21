import { api } from './apiClient.js';

// Admin-only daily activity (first publications, favorite adds, Cook Finish account-days)
// and per-recipe favorite series. Both use the overview's 90-day Manila spine.
export const ACTIVITY_KEYS = ['firstPublications', 'favoriteAdds', 'cookFinishAccountDays'];
const BUCKET_KEYS = ['localDate', 'fromUtc', 'toUtc', ...ACTIVITY_KEYS];
const RECIPE_KEYS = ['recipeId', 'title', 'total', 'daily'];

export function getActivity() {
  return api.get('/admin/analytics/activity');
}

export function getRecipeFavorites() {
  return api.get('/admin/analytics/recipe-favorites');
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const hasKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const isIso = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

export function validActivity(data) {
  if (!hasKeys(data, ['periodEndUtc', 'generatedAtUtc', 'timeZone', 'daily']) || data.timeZone !== 'Asia/Manila'
    || !isIso(data.periodEndUtc) || !isIso(data.generatedAtUtc) || !hasKeys(data.daily, ['buckets'])) return false;
  const buckets = data.daily.buckets;
  return Array.isArray(buckets) && buckets.length === 90 && buckets.every((bucket, index) => hasKeys(bucket, BUCKET_KEYS)
    && isDate(bucket.localDate) && isIso(bucket.fromUtc) && isIso(bucket.toUtc)
    && ACTIVITY_KEYS.every((key) => isCount(bucket[key]))
    && (index === 0 || buckets[index - 1].localDate < bucket.localDate));
}

export function validRecipeFavorites(data) {
  if (!hasKeys(data, ['periodEndUtc', 'generatedAtUtc', 'timeZone', 'localDates', 'recipes'])
    || data.timeZone !== 'Asia/Manila' || !isIso(data.periodEndUtc) || !isIso(data.generatedAtUtc)) return false;
  if (!Array.isArray(data.localDates) || data.localDates.length !== 90 || !data.localDates.every(isDate)
    || !Array.isArray(data.recipes) || data.recipes.length > 20) return false;
  return data.recipes.every((recipe) => hasKeys(recipe, RECIPE_KEYS)
    && typeof recipe.recipeId === 'string' && recipe.recipeId !== '' && typeof recipe.title === 'string'
    && isCount(recipe.total) && Array.isArray(recipe.daily) && recipe.daily.length === 90 && recipe.daily.every(isCount)
    && recipe.daily.reduce((sum, value) => sum + value, 0) === recipe.total);
}

async function load(request, valid) {
  try {
    const data = await request();
    return valid(data) ? { status: 'ready', data } : { status: 'error', data: null };
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) return { status: 'denied', data: null };
    return { status: 'error', data: null };
  }
}

export const loadActivity = (request = getActivity) => load(request, validActivity);
export const loadRecipeFavorites = (request = getRecipeFavorites) => load(request, validRecipeFavorites);
