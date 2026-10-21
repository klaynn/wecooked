const repository = require('./catalog-insights.repository');
const { manilaDay, DAY_MS } = require('./lookup-miss.service');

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

module.exports = { buildGapList, getSubstitutionGaps, LIMIT, MIN_MISSES };
