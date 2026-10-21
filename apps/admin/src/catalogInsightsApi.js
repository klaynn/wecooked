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

export async function loadSubstitutionGaps(request = getSubstitutionGaps) {
  try {
    const data = await request();
    return validGapList(data) ? { status: 'ready', data } : { status: 'error', data: null };
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) return { status: 'denied', data: null };
    return { status: 'error', data: null };
  }
}
