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
const { loadCatalogOverview, validCatalogOverview } = await server.ssrLoadModule('/src/catalogInsightsApi.js');
const { default: CatalogHealth } = await server.ssrLoadModule('/src/CatalogHealth.jsx');
test.after(async () => { await server.close(); });

const overview = () => ({
  generatedAtUtc: '2026-10-21T00:00:00.000Z',
  recipes: { published: 10, draft: 3, pendingReview: 2, sentBack: 1, archived: 4 },
  reviewQueue: { waiting: 2, oldestSubmittedAt: '2026-10-18T00:00:00.000Z' },
  ingredients: { active: 50, inactive: 5, activeWithoutAliases: 7 },
  substitutions: { active: 20, inactive: 2, activeIngredients: 50, ingredientsWithSubstitute: 12 },
  recent: { days7: { recipes: 1, ingredients: 2, substitutions: 3 }, days30: { recipes: 4, ingredients: 5, substitutions: 6 } },
});
const mutate = (fn) => { const o = overview(); fn(o); return o; };

test('catalog overview payload validation rejects inconsistent or extra data', async () => {
  assert.equal(validCatalogOverview(overview()), true);
  // A pending recipe with no submittedAt date is real data: accepted, shown without a bogus age.
  assert.equal(validCatalogOverview(mutate((o) => { o.reviewQueue.oldestSubmittedAt = null; })), true);
  assert.deepEqual(await loadCatalogOverview(async () => overview()), { status: 'ready', data: overview() });
  for (const bad of [
    mutate((o) => { o.extra = 1; }),
    mutate((o) => { o.recipes._id = null; }),
    mutate((o) => { o.recipes.published = -1; }),
    mutate((o) => { o.reviewQueue.waiting = 5; }),
    mutate((o) => { o.recipes.pendingReview = 0; o.reviewQueue.waiting = 0; }),
    mutate((o) => { o.ingredients.activeWithoutAliases = 99; }),
    mutate((o) => { o.substitutions.ingredientsWithSubstitute = 51; }),
    mutate((o) => { o.substitutions.activeIngredients = 49; }),
    mutate((o) => { o.recent.days7.recipes = 9; }),
    null,
  ]) assert.equal(validCatalogOverview(bad), false);
  const denied = await loadCatalogOverview(async () => { throw Object.assign(new Error('x'), { status: 401 }); });
  assert.equal(denied.status, 'denied');
  assert.equal((await loadCatalogOverview(async () => { throw new Error('boom'); })).status, 'error');
});

test('CatalogHealth shows states and the numbers, with the oldest queue age', () => {
  const html = (state) => renderToStaticMarkup(React.createElement(CatalogHealth, { state, now: new Date('2026-10-21T00:00:00.000Z') }));
  assert.match(html({ status: 'loading', data: null }), /Loading catalog health/);
  assert.match(html({ status: 'error', data: null }), /unavailable/);
  const ready = html({ status: 'ready', data: overview() });
  assert.match(ready, /10 published · 3 in progress · 2 waiting for review · 1 sent back · 4 archived/);
  assert.match(ready, /2 waiting · oldest submitted 3 days ago/);
  assert.match(ready, /12 of 50 active ingredients have a substitute \(24%\)/);
  assert.match(ready, /Last 7 days: 1 recipe, 2 ingredients, 3 substitutions/);
  const noDate = overview();
  noDate.reviewQueue.oldestSubmittedAt = null;
  const noDateHtml = html({ status: 'ready', data: noDate });
  assert.match(noDateHtml, /2 waiting · oldest submitted at an unknown time/);
  assert.doesNotMatch(noDateHtml, /20000 days/);
  const one = overview();
  one.recent.days7 = { recipes: 1, ingredients: 1, substitutions: 1 };
  one.ingredients.active = 1;
  one.ingredients.activeWithoutAliases = 0;
  one.substitutions.activeIngredients = 1;
  one.substitutions.ingredientsWithSubstitute = 1;
  const oneHtml = html({ status: 'ready', data: one });
  assert.match(oneHtml, /Last 7 days: 1 recipe, 1 ingredient, 1 substitution /);
  assert.match(oneHtml, /1 of 1 active ingredient have a substitute/);
  const empty = overview();
  empty.recipes.pendingReview = 0;
  empty.reviewQueue = { waiting: 0, oldestSubmittedAt: null };
  assert.match(html({ status: 'ready', data: empty }), /Nothing is waiting/);
});
