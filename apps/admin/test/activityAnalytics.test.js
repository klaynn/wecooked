import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root: adminRoot, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
});
const api = await server.ssrLoadModule('/src/activityApi.js');
const { default: RecipeFavoritesForecast, rankRecipeEstimates } = await server.ssrLoadModule('/src/RecipeFavoritesForecast.jsx');
test.after(async () => { await server.close(); });

const dates = Array.from({ length: 90 }, (_, index) => {
  const day = new Date(Date.UTC(2026, 9, 21 - (89 - index)));
  return day.toISOString().slice(0, 10);
});
const iso = (date) => `${date}T00:00:00.000Z`;
const activity = () => ({
  periodEndUtc: '2026-10-21T07:00:00.000Z', generatedAtUtc: '2026-10-21T07:00:01.000Z', timeZone: 'Asia/Manila',
  daily: { buckets: dates.map((localDate) => ({
    localDate, fromUtc: iso(localDate), toUtc: iso(localDate), firstPublications: 1, favoriteAdds: 2, cookFinishAccountDays: 3,
  })) },
});
const favorites = (recipes) => ({
  periodEndUtc: '2026-10-21T07:00:00.000Z', generatedAtUtc: '2026-10-21T07:00:01.000Z', timeZone: 'Asia/Manila',
  localDates: dates, recipes,
});
const recipe = (id, title, perDay) => {
  const daily = dates.map((_, index) => perDay(index));
  return { recipeId: id, title, total: daily.reduce((a, b) => a + b, 0), daily };
};

test('activity payload validation', async () => {
  assert.equal(api.validActivity(activity()), true);
  assert.deepEqual((await api.loadActivity(async () => activity())).status, 'ready');
  const mutate = (fn) => { const a = activity(); fn(a); return a; };
  for (const bad of [
    mutate((a) => { a.extra = 1; }),
    mutate((a) => { a.daily.buckets.pop(); }),
    mutate((a) => { a.daily.buckets[3].favoriteAdds = -1; }),
    mutate((a) => { a.daily.buckets[3].userId = 'x'; }),
    mutate((a) => { delete a.daily.buckets[3].cookFinishAccountDays; }),
    mutate((a) => { a.daily.buckets[5].localDate = a.daily.buckets[2].localDate; }),
    null,
  ]) assert.equal(api.validActivity(bad), false);
  assert.equal((await api.loadActivity(async () => { throw Object.assign(new Error('x'), { status: 403 }); })).status, 'denied');
  assert.equal((await api.loadActivity(async () => { throw new Error('boom'); })).status, 'error');
});

test('recipe favorites payload validation requires daily series that add up to the total', async () => {
  const good = favorites([recipe('r1', 'Adobo', (i) => (i % 3 === 0 ? 1 : 0))]);
  assert.equal(api.validRecipeFavorites(good), true);
  const wrongTotal = favorites([{ ...recipe('r1', 'Adobo', () => 1), total: 5 }]);
  const tooMany = favorites(Array.from({ length: 21 }, (_, i) => recipe(`r${i}`, `R${i}`, () => 1)));
  const extra = favorites([{ ...recipe('r1', 'Adobo', () => 1), userId: 'u' }]);
  for (const bad of [wrongTotal, tooMany, extra, { ...good, localDates: dates.slice(1) }, null]) {
    assert.equal(api.validRecipeFavorites(bad), false);
  }
});

test('per-recipe estimates rank by expected favorites and skip recipes without reliable history', () => {
  const steady = recipe('a', 'Adobo', (i) => [1, 3, 3, 3, 3, 3, 1][new Date(dates[i] + 'T00:00:00Z').getUTCDay()]);
  const quieter = recipe('b', 'Sinigang', (i) => [0, 1, 1, 1, 1, 1, 0][new Date(dates[i] + 'T00:00:00Z').getUTCDay()]);
  const recent = recipe('c', 'New dish', (i) => (i > 80 ? 4 : 0)); // only ~9 days of history
  const { ranked, skipped } = rankRecipeEstimates(favorites([quieter, steady, recent]));
  assert.deepEqual(ranked.map((row) => row.title), ['Adobo', 'Sinigang']);
  assert.equal(skipped, 1);
  assert.ok(ranked[0].expected > ranked[1].expected);
  assert.ok(ranked.every((row) => row.low <= row.expected && row.expected <= row.high));
});

test('RecipeFavoritesForecast shows honest states and the ranked list', () => {
  const html = (state) => renderToStaticMarkup(React.createElement(RecipeFavoritesForecast, { state }));
  assert.match(html({ status: 'loading', data: null }), /Loading recipe favorites/);
  assert.match(html({ status: 'error', data: null }), /unavailable/);
  assert.match(html({ status: 'ready', data: favorites([]) }), /No recipe has 20 or more favorites/);
  const steady = recipe('a', 'Adobo', (i) => [1, 3, 3, 3, 3, 3, 1][new Date(dates[i] + 'T00:00:00Z').getUTCDay()]);
  const ready = html({ status: 'ready', data: favorites([steady]) });
  assert.match(ready, /Adobo/);
  assert.match(ready, /favorites in 90 days/);
  const onlyNew = html({ status: 'ready', data: favorites([recipe('c', 'New dish', (i) => (i > 80 ? 4 : 0))]) });
  assert.match(onlyNew, /Not enough history yet to estimate favorites per recipe/);
});
