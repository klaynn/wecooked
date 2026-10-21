const repository = require('./catalog-insights.repository');
const { manilaDay, DAY_MS } = require('./lookup-miss.service');
const { dailySpine } = require('../analytics/analytics.service');

const LIMIT = 100;
const MISS_WINDOW_DAYS = 30;
// Below this many lookups the count is hidden (null) and the row is not ranked by demand.
const MIN_MISSES = 5;

// Active ingredients that no active substitution names as a source. Ingredients people
// actually asked for (>= MIN_MISSES recent lookups) come first, then by published-recipe use.
function buildGapList({ ingredients, coveredIds, usage, misses = new Map() }) {
  const gaps = ingredients
    .filter((row) => !coveredIds.has(String(row._id)))
    .map((row) => {
      const recent = misses.get(String(row._id)) || 0;
      return {
        ingredientId: String(row._id),
        name: row.name,
        category: row.category,
        publishedRecipeCount: usage.get(String(row._id)) || 0,
        missesLast30Days: recent >= MIN_MISSES ? recent : null,
      };
    })
    .sort((a, b) => (b.missesLast30Days ?? -1) - (a.missesLast30Days ?? -1)
      || b.publishedRecipeCount - a.publishedRecipeCount
      || String(a.name ?? '').localeCompare(String(b.name ?? '')));
  return { items: gaps.slice(0, LIMIT), totalGaps: gaps.length, limit: LIMIT };
}

async function getSubstitutionGaps(now = new Date()) {
  const since = new Date(manilaDay(now).getTime() - (MISS_WINDOW_DAYS - 1) * DAY_MS);
  const [coveredIds, ingredients, usage, misses] = await Promise.all([
    repository.coveredSourceIds(),
    repository.activeIngredients(),
    repository.publishedRecipeUsage(),
    repository.missCounts(since),
  ]);
  return buildGapList({ ingredients, coveredIds, usage, misses });
}

function buildOverview({ recipes, ingredients, substitutions, ingredientsWithSubstitute, recent, now }) {
  const { oldestPendingSubmittedAt, ...recipeCounts } = recipes;
  return {
    generatedAtUtc: now.toISOString(),
    recipes: recipeCounts,
    reviewQueue: {
      waiting: recipeCounts.pendingReview,
      oldestSubmittedAt: oldestPendingSubmittedAt ? new Date(oldestPendingSubmittedAt).toISOString() : null,
    },
    ingredients,
    substitutions: {
      ...substitutions,
      activeIngredients: ingredients.active,
      ingredientsWithSubstitute: Math.min(ingredientsWithSubstitute, ingredients.active),
    },
    recent,
  };
}

// The 7- and 30-day counts are separate reads; keep the shorter window from exceeding the longer.
function clampWindow(shorter, longer) {
  return Object.fromEntries(Object.entries(shorter).map(([key, value]) => [key, Math.min(value, longer[key])]));
}

async function getOverview(now = new Date()) {
  const today = manilaDay(now).getTime();
  const [recipes, ingredients, substitutions, withSubstitute, days7, days30] = await Promise.all([
    repository.recipeCounts(),
    repository.ingredientCounts(),
    repository.substitutionCounts(),
    repository.ingredientsWithSubstitute(),
    repository.createdSince(new Date(today - 6 * DAY_MS)),
    repository.createdSince(new Date(today - 29 * DAY_MS)),
  ]);
  return buildOverview({
    recipes, ingredients, substitutions, ingredientsWithSubstitute: withSubstitute, recent: { days7: clampWindow(days7, days30), days30 }, now,
  });
}

const ACTIVITY_DAYS = 30;
const ACTIVITY_KEYS = Object.freeze(['recipes', 'ingredients', 'substitutions']);

function safeCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid catalog activity count.');
  return value;
}

function countsByDay(rows, dates) {
  const result = new Map();
  if (rows === null) return result;
  if (!Array.isArray(rows)) throw new Error('Invalid catalog activity rows.');
  for (const row of rows) {
    if (!row || typeof row._id !== 'string' || !dates.has(row._id) || result.has(row._id)) {
      throw new Error('Invalid catalog activity date.');
    }
    result.set(row._id, safeCount(row.count));
  }
  return result;
}

// Records created per Manila day over the last 30 days (the last day is partial), for the moderator chart.
async function getActivity(now = new Date()) {
  const spine = dailySpine(now).slice(-ACTIVITY_DAYS);
  const dates = new Set(spine.map((bucket) => bucket.localDate));
  const from = new Date(spine[0].fromUtc);
  const rows = await Promise.all(ACTIVITY_KEYS.map((key) => repository.createdByDay(key, from, now)));
  const counts = Object.fromEntries(ACTIVITY_KEYS.map((key, index) => [key, countsByDay(rows[index], dates)]));
  return {
    periodEndUtc: now.toISOString(),
    generatedAtUtc: new Date().toISOString(),
    timeZone: 'Asia/Manila',
    daily: {
      buckets: spine.map(({ localDate, fromUtc, toUtc }) => ({
        localDate, fromUtc, toUtc,
        ...Object.fromEntries(ACTIVITY_KEYS.map((key) => [key, counts[key].get(localDate) ?? 0])),
      })),
    },
  };
}

module.exports = { buildGapList, getSubstitutionGaps, buildOverview, getOverview, getActivity, LIMIT, MIN_MISSES };
