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
  plugins: [{
    name: 'recharts-test-double', enforce: 'pre',
    resolveId(source) { return source === 'virtual:recharts-test' ? '\0recharts-test' : null; },
    load(id) {
      if (id !== '\0recharts-test') return null;
      return `import React from 'react';
        const box = (kind) => ({ data, children }) => React.createElement('div', { 'data-kind': kind, 'data-points': JSON.stringify(data) }, children);
        const leaf = () => () => null;
        export const ResponsiveContainer = ({ children }) => React.createElement('div', null, children);
        export const ComposedChart = box('composed');
        export const Bar = ({ dataKey }) => React.createElement('span', { 'data-bar': dataKey });
        export const Line = leaf(); export const CartesianGrid = leaf(); export const Cell = leaf();
        export const Tooltip = leaf(); export const XAxis = leaf(); export const YAxis = leaf();`;
    },
  }],
  resolve: { alias: { recharts: 'virtual:recharts-test' } },
});
const api = await server.ssrLoadModule('/src/catalogInsightsApi.js');
const { default: CatalogActivityChart } = await server.ssrLoadModule('/src/CatalogActivityChart.jsx');
test.after(async () => { await server.close(); });

const activity = () => ({
  periodEndUtc: '2026-10-21T07:00:00.000Z', generatedAtUtc: '2026-10-21T07:00:01.000Z', timeZone: 'Asia/Manila',
  daily: { buckets: Array.from({ length: 30 }, (_, index) => {
    const localDate = new Date(Date.UTC(2026, 9, 21 - (29 - index))).toISOString().slice(0, 10);
    return { localDate, fromUtc: `${localDate}T00:00:00.000Z`, toUtc: `${localDate}T00:00:00.000Z`, recipes: index === 29 ? 2 : 1, ingredients: 0, substitutions: 3 };
  }) },
});
const render = (state) => renderToStaticMarkup(React.createElement(CatalogActivityChart, { state }));

test('catalog activity payload validation', async () => {
  assert.equal(api.validCatalogActivity(activity()), true);
  assert.equal((await api.loadCatalogActivity(async () => activity())).status, 'ready');
  const mutate = (fn) => { const a = activity(); fn(a); return a; };
  for (const bad of [
    mutate((a) => { a.extra = 1; }),
    mutate((a) => { a.daily.buckets.pop(); }),
    mutate((a) => { a.daily.buckets[2].recipes = -1; }),
    mutate((a) => { a.daily.buckets[2].userId = 'u'; }),
    mutate((a) => { a.daily.buckets[4].localDate = a.daily.buckets[1].localDate; }),
    null,
  ]) assert.equal(api.validCatalogActivity(bad), false);
  assert.equal((await api.loadCatalogActivity(async () => { throw Object.assign(new Error('x'), { status: 403 }); })).status, 'denied');
  assert.equal((await api.loadCatalogActivity(async () => { throw new Error('boom'); })).status, 'error');
});

test('chart shows states, the three series, the total and a data table', () => {
  assert.match(render({ status: 'loading', data: null }), /Loading catalog activity/);
  assert.match(render({ status: 'error', data: null }), /unavailable/);
  const html = render({ status: 'ready', data: activity() });
  for (const label of ['Recipes', 'Ingredients', 'Substitutions']) assert.ok(html.includes(label), label);
  assert.match(html, /<strong>31<\/strong><span>recipes added in the last 30 days/);
  assert.match(html, /data-bar="recipes"/);
  assert.match(html, /View data table \(30 days\)/);
  assert.equal((html.match(/<tr[ >]/g) || []).length, 31);
});
