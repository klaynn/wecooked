import { listIngredients } from './ingredientApi.js';
import { listSubstitutions } from './substitutionApi.js';
import { listUsers } from './userApi.js';

function authoritativeTotal(result) {
  const total = result?.pagination?.total;
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

// Read-only totals for the Overview stat tiles. Each one comes from the
// server's pagination total (never the page length) and fails independently to
// null so a single unavailable list never shows a fabricated zero.
export async function loadOverviewCounts({
  ingredients = listIngredients,
  substitutions = listSubstitutions,
  users = listUsers,
} = {}) {
  const [ingredientResult, substitutionResult, userResult] = await Promise.allSettled([
    ingredients({ limit: 1 }),
    substitutions({ status: 'active', limit: 1 }),
    users({ limit: 1 }),
  ]);
  const total = (settled) => (settled.status === 'fulfilled' ? authoritativeTotal(settled.value) : null);
  return {
    ingredients: total(ingredientResult),
    substitutions: total(substitutionResult),
    users: total(userResult),
  };
}

export async function loadLatestSubstitutions(request = listSubstitutions) {
  try {
    const { substitutions } = await request({ status: 'active', sort: 'newest', page: 1, limit: 5 });
    return { status: 'ready', items: Array.isArray(substitutions) ? substitutions : [] };
  } catch {
    return { status: 'error', items: [] };
  }
}
