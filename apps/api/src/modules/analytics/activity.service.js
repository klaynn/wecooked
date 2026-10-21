const repository = require('./activity.repository');
const { dailySpine, periodStarts, assertCurrentAdmin } = require('./analytics.service');

const TIME_ZONE = 'Asia/Manila';
const SERIES_KEYS = Object.freeze(['firstPublications', 'favoriteAdds', 'cookFinishAccountDays']);

function safeCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid analytics aggregate count.');
  return value;
}

function byDay(rows, dates) {
  const result = new Map();
  if (rows === null) return result;
  if (!Array.isArray(rows)) throw new Error('Invalid analytics daily rows.');
  for (const row of rows) {
    if (!row || typeof row._id !== 'string' || !dates.has(row._id) || result.has(row._id)) {
      throw new Error('Invalid analytics daily date.');
    }
    result.set(row._id, safeCount(row.count));
  }
  return result;
}

// Daily counts for the three admin-only activity series over the same 90-day Manila spine as the overview.
async function getActivity(auth, periodEndUtc = new Date()) {
  const spine = dailySpine(periodEndUtc);
  const dates = new Set(spine.map((bucket) => bucket.localDate));
  const from = periodStarts(periodEndUtc).days90;
  const rows = await Promise.all(SERIES_KEYS.map((key) => repository.dailyCounts(key, from, periodEndUtc)));
  const counts = Object.fromEntries(SERIES_KEYS.map((key, index) => [key, byDay(rows[index], dates)]));
  const buckets = spine.map(({ localDate, fromUtc, toUtc }) => ({
    localDate, fromUtc, toUtc,
    ...Object.fromEntries(SERIES_KEYS.map((key) => [key, counts[key].get(localDate) ?? 0])),
  }));
  await assertCurrentAdmin(auth);
  return {
    periodEndUtc: periodEndUtc.toISOString(),
    generatedAtUtc: new Date().toISOString(),
    timeZone: TIME_ZONE,
    daily: { buckets },
  };
}

// Per-recipe daily favorite adds (90-day spine) for recipes with enough favorites to estimate from.
async function getRecipeFavorites(auth, periodEndUtc = new Date()) {
  const spine = dailySpine(periodEndUtc);
  const index = new Map(spine.map((bucket, position) => [bucket.localDate, position]));
  const from = periodStarts(periodEndUtc).days90;
  const rows = await repository.favoriteDaily(from, periodEndUtc);
  const titles = await repository.activeRecipeTitles(rows.map((row) => row._id));
  const recipes = [];
  for (const row of rows) {
    const title = titles.get(row._id);
    if (title === undefined) continue;
    const daily = new Array(spine.length).fill(0);
    for (const { d, n } of row.days) {
      if (!index.has(d)) throw new Error('Invalid analytics daily date.');
      daily[index.get(d)] += safeCount(n);
    }
    recipes.push({ recipeId: row._id, title, total: safeCount(row.total), daily });
    if (recipes.length === repository.MAX_RECIPES) break;
  }
  await assertCurrentAdmin(auth);
  return {
    periodEndUtc: periodEndUtc.toISOString(),
    generatedAtUtc: new Date().toISOString(),
    timeZone: TIME_ZONE,
    localDates: spine.map((bucket) => bucket.localDate),
    recipes,
  };
}

module.exports = { getActivity, getRecipeFavorites, SERIES_KEYS };
