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
const { loadSubstitutionGaps, validGapList } = await server.ssrLoadModule('/src/catalogInsightsApi.js');
const { default: SubstitutionGaps } = await server.ssrLoadModule('/src/SubstitutionGaps.jsx');
test.after(async () => { await server.close(); });

const item = (n, count = 1) => ({ ingredientId: `id${n}`, name: `Item ${n}`, category: 'pantry', publishedRecipeCount: count, missesLast30Days: null });
const good = { items: [{ ...item(1, 4), missesLast30Days: 12 }, item(2, 1)], totalGaps: 7, limit: 100 };
const render = (state) => renderToStaticMarkup(React.createElement(SubstitutionGaps, { state, onOpenSubstitutions() {} }));

test('valid payload loads; extra or missing fields, bad counts and totals are rejected', async () => {
  assert.deepEqual(await loadSubstitutionGaps(async () => good), { status: 'ready', data: good });
  for (const bad of [
    { ...good, items: [{ ...item(1), userId: 'x' }] },
    { ...good, items: [{ ingredientId: 'a', name: 'n', category: 'c' }] },
    { ...good, items: [item(1, -1)] },
    { ...good, totalGaps: 1 },
    { ...good, limit: 0 },
    { ...good, items: [{ ...item(1), missesLast30Days: 3 }] },
    { ...good, items: [{ ...item(1), missesLast30Days: '9' }] },
    null,
  ]) assert.equal(validGapList(bad), false);
  assert.equal((await loadSubstitutionGaps(async () => ({ ...good, totalGaps: 1 }))).status, 'error');
});

test('401/403 map to denied, other failures to error', async () => {
  assert.equal((await loadSubstitutionGaps(async () => { throw Object.assign(new Error('x'), { status: 403 }); })).status, 'denied');
  assert.equal((await loadSubstitutionGaps(async () => { throw new Error('boom'); })).status, 'error');
});

test('component shows loading, error, empty and ready states honestly', () => {
  assert.match(render({ status: 'loading', data: null }), /Loading ingredient gaps/);
  assert.match(render({ status: 'error', data: null }), /unavailable/);
  assert.match(render({ status: 'denied', data: null }), /unavailable/);
  assert.match(render({ status: 'ready', data: { items: [], totalGaps: 0, limit: 100 } }), /Every active ingredient has a substitution/);
  const html = render({ status: 'ready', data: good });
  assert.match(html, /7 active ingredients have no substitution/);
  assert.match(html, /Showing the top 2: most-requested first/);
  assert.match(html, /Item 1/);
  assert.match(html, /12 lookups found no substitute in 30 days/);
  assert.equal((html.match(/lookups found no substitute/g) || []).length, 1);
  assert.match(html, /used in 4 published recipes/);
  assert.match(html, /used in 1 published recipe</);
});
