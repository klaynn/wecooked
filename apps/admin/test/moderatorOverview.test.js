import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root: adminRoot, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
const mod = await server.ssrLoadModule('/src/ModeratorOverview.jsx');
test.after(async () => { await server.close(); });

const health = { status: 'ready', data: {
  generatedAtUtc: '2026-10-21T00:00:00.000Z',
  recipes: { published: 10, draft: 3, pendingReview: 2, sentBack: 1, archived: 4 },
  reviewQueue: { waiting: 2, oldestSubmittedAt: '2026-10-18T00:00:00.000Z' },
  ingredients: { active: 50, inactive: 5, activeWithoutAliases: 7 },
  substitutions: { active: 20, inactive: 2, activeIngredients: 50, ingredientsWithSubstitute: 12 },
  recent: { days7: { recipes: 1, ingredients: 2, substitutions: 3 }, days30: { recipes: 4, ingredients: 5, substitutions: 6 } },
} };
const render = (type, props) => renderToStaticMarkup(React.createElement(mod[type], props));

test('KPI tiles show real numbers, queue age, and honest loading/error states', () => {
  const html = render('ModeratorKpis', { health, activity: { status: 'loading' }, onNavigate() {}, now: new Date('2026-10-21T00:00:00.000Z') });
  assert.match(html, /Published recipes/);
  assert.match(html, /<strong>10<\/strong>/);
  assert.match(html, /oldest 3 days old/);
  assert.match(html, /<strong>24%<\/strong>/);
  assert.match(render('ModeratorKpis', { health: { status: 'error' }, activity: { status: 'error' }, onNavigate() {} }), /Unavailable/);
});

test('charts expose text equivalents and states', () => {
  const pipeline = render('RecipePipelineChart', { health });
  assert.match(pipeline, /Published 10, Waiting for review 2, Sent back 1, In progress 3, Archived 4/);
  assert.match(render('RecipePipelineChart', { health: { status: 'error' } }), /unavailable/);
  assert.match(render('CatalogCoverageChart', { health }), /Recipes published 63 percent, Ingredients with aliases 86 percent, Ingredients with a substitute 24 percent/);
  assert.match(render('RecentAdditionsChart', { health }), /Recipes: 1 in 7 days, 4 in 30 days/);
  assert.match(render('SubstitutionGapChart', { state: { status: 'ready', data: { items: [], totalGaps: 0, limit: 100 } } }), /Every active ingredient has a substitution/);
  const gaps = render('SubstitutionGapChart', { state: { status: 'ready', data: { totalGaps: 3, limit: 100, items: [
    { ingredientId: 'a', name: 'Item 1', category: 'x', publishedRecipeCount: 4, missesLast30Days: 12 }] } } });
  assert.match(gaps, /3 active ingredients have no substitution/);
  assert.match(gaps, /Item 1 used in 4/);
});

test('own workload renders only when there is work', () => {
  assert.equal(render('OwnWorkload', { summary: { drafts: 0, pending: 0, changesRequested: 0, attention: [] } }), '');
  assert.match(render('OwnWorkload', { summary: { drafts: 2, pending: 1, changesRequested: 1, attention: [] } }), /Need changes 1, Waiting for review 1, In progress 2/);
});
