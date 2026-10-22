import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root: adminRoot,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});

let validateAiUsageResponse;
let insights;
let AiUsageView;
let featureStyle;
let niceTicks;
try {
  ({ validateAiUsageResponse } = await server.ssrLoadModule('/src/aiUsageApi.js'));
  insights = await server.ssrLoadModule('/src/aiUsageInsights.js');
  ({ AiUsageView, featureStyle, niceTicks } = await server.ssrLoadModule('/src/AiUsageTab.jsx'));
} finally {
  await server.close();
}

// Oct 21 2026, midday UTC: day 21 of a 31-day October period, 11 days until reset.
const NOW = Date.parse('2026-10-21T12:00:00.000Z');
const entry = (id, feature, credits, createdAt) => ({ id, feature, credits, createdAt });
const build = (overrides = {}) => validateAiUsageResponse({
  usage: {
    creditsTotal: 500,
    creditsUsed: 120,
    periodStart: '2026-10-01T00:00:00.000Z',
    periodEnd: '2026-11-01T00:00:00.000Z',
    recent: [entry('a', 'Recipe URL import', 10, '2026-10-20T05:24:00.000Z')],
    ...overrides,
  },
});
const featureMix = [
  { feature: 'Recipe URL import', credits: 100, requests: 10 },
  { feature: 'Time estimate', credits: 20, requests: 10 },
];

test('period helpers count the current partial day and days until reset', () => {
  const usage = build();
  assert.equal(insights.periodLengthDays(usage), 31);
  assert.equal(insights.elapsedDays(usage, NOW), 21);
  assert.equal(insights.daysUntilReset(usage, NOW), 11);
  assert.equal(insights.elapsedDays(usage, Date.parse('2026-09-30T00:00:00.000Z')), 1, 'never below one day');
  assert.equal(insights.elapsedDays(usage, Date.parse('2027-01-01T00:00:00.000Z')), 31, 'never beyond the period');
  assert.equal(insights.daysUntilReset(usage, Date.parse('2027-01-01T00:00:00.000Z')), 0);
});

test('pace derives burn rate, projection and status from real usage', () => {
  const healthy = insights.pace(build(), NOW);
  assert.equal(healthy.days, 21);
  assert.ok(Math.abs(healthy.perDay - 120 / 21) < 1e-9);
  assert.equal(healthy.projected, Math.round((120 / 21) * 31));
  assert.equal(healthy.status, 'healthy');
  assert.equal(insights.pace(build({ creditsUsed: 350 }), NOW).status, 'at-risk', 'projection beyond the allowance');
  assert.equal(insights.pace(build({ creditsUsed: 400 }), NOW).status, 'low', '20% left counts as low');
  assert.equal(insights.pace(build({ creditsUsed: 500 }), NOW).status, 'empty');
  assert.equal(insights.pace(build({ creditsUsed: 0, recent: [] }), NOW).projected, 0);
});

test('daily series follows the backend series and projects forward from today', () => {
  const usage = build({ daily: [{ date: '2026-10-18', credits: 30 }, { date: '2026-10-20', credits: 90 }] });
  const rows = insights.dailySeries(usage, NOW);
  assert.equal(rows.length, 31);
  assert.equal(rows[0].date, '2026-10-01');
  assert.equal(rows[17].cumulative, 30);
  assert.equal(rows[19].cumulative, 120);
  assert.equal(rows[20].cumulative, 120, 'today carries the running total');
  assert.equal(rows[20].credits, 0);
  assert.equal(rows[20].projected, 120, 'projection starts at today');
  assert.equal(rows[21].cumulative, undefined);
  assert.equal(rows[21].projected, Math.round(120 + (120 / 21)));
  assert.equal(rows.at(-1).projected, Math.round(120 + (120 / 21) * 10));
});

test('without a daily series the chart derives days from recent and still ends at the real total', () => {
  const rows = insights.dailySeries(build(), NOW);
  assert.equal(rows[0].cumulative, 110, 'credits spent before the oldest recent entry are carried as a starting offset');
  assert.equal(rows[19].credits, 10);
  assert.equal(rows[19].cumulative, 120);
  assert.equal(rows[20].cumulative, 120);
});

test('feature totals fall back to grouping recent activity', () => {
  const usage = build({ recent: [
    entry('1', 'Time estimate', 2, '2026-10-20T01:00:00.000Z'),
    entry('2', 'Recipe URL import', 10, '2026-10-20T02:00:00.000Z'),
    entry('3', 'Time estimate', 2, '2026-10-20T03:00:00.000Z'),
  ] });
  assert.deepEqual(insights.featureTotals(usage), [
    { feature: 'Recipe URL import', credits: 10, requests: 1 },
    { feature: 'Time estimate', credits: 4, requests: 2 },
  ]);
  assert.equal(insights.requestCount(usage), 3);
  assert.deepEqual(insights.featureTotals(build({ byFeature: featureMix })).map((row) => row.feature), ['Recipe URL import', 'Time estimate']);
});

test('relative time is coarse and never negative', () => {
  const at = (ms) => new Date(NOW - ms).toISOString();
  assert.equal(insights.relativeTime(at(20 * 1000), NOW), 'just now');
  assert.equal(insights.relativeTime(at(5 * 60000), NOW), '5m ago');
  assert.equal(insights.relativeTime(at(19 * 3600000), NOW), '19h ago');
  assert.equal(insights.relativeTime(at(2 * 86400000 + 3600000), NOW), '2d ago');
  assert.equal(insights.relativeTime(new Date(NOW + 60000).toISOString(), NOW), 'just now');
});

test('CSV export quotes values and neutralises spreadsheet formulas', () => {
  const usage = build({ recent: [
    entry('1', '=HYPERLINK("http://evil")', 5, '2026-10-20T01:00:00.000Z'),
    entry('2', 'Spice, automation', 5, '2026-10-20T02:00:00.000Z'),
    entry('3', 'Time estimate', 2, '2026-10-20T03:00:00.000Z'),
  ] });
  const lines = insights.usageToCsv(usage).split('\n');
  assert.equal(lines[0], 'when_utc,feature,cost_usd');
  assert.equal(lines[1], '2026-10-20T01:00:00.000Z,"\'=HYPERLINK(""http://evil"")",0.0005');
  assert.equal(lines[2], '2026-10-20T02:00:00.000Z,"Spice, automation",0.0005');
  assert.equal(lines[3], '2026-10-20T03:00:00.000Z,Time estimate,0.0002');
});

test('daily series from the backend is validated', () => {
  assert.equal(build().daily, null);
  assert.equal(build({ daily: [] }).daily.length, 0);
  for (const bad of [[{ date: '2026-10-1', credits: 1 }], [{ date: '2026-10-01', credits: -1 }], 'x', [null]]) {
    assert.throws(() => build({ daily: bad }), /Invalid AI usage response/);
  }
});

test('known features keep a stable icon and colour, unknown ones get a fallback', () => {
  assert.equal(featureStyle('Recipe URL import').color, 'var(--aiu-green)');
  assert.equal(featureStyle('Time estimate').color, 'var(--aiu-gold)');
  assert.ok(featureStyle('Brand new feature', 0).icon);
  assert.match(featureStyle('Brand new feature', 4).color, /^var\(--aiu-/);
});

const render = (usage, extra = {}) => renderToStaticMarkup(React.createElement(AiUsageView, { usage, now: NOW, ...extra }));

test('the page shows every section from the design with real numbers', () => {
  const markup = render(build({ byFeature: featureMix, daily: [{ date: '2026-10-20', credits: 120 }] }));
  for (const text of [
    'AI usage <em>this period</em>', 'Oct 1 – Oct 31', 'Export CSV', 'Refresh',
    'Budget remaining', '$0.0380', 'of $0.0500', 'Healthy · on track', 'Resets <b>Nov 1</b> · in 11 days', '24%',
    'Spent this month', '20 requests', 'avg <b>$0.0006</b> per request',
    'Daily burn rate', '$0.0006</strong> <span>/ day', 'Projected ≈ <b>$0.0177</b> by Nov 1',
    'Top feature', 'Recipe URL import', '<b>83%</b> of spend',
    'Daily spend', 'Cumulative', 'Projected', 'Per day', 'View data table',
    'Recent activity',
  ]) assert.ok(markup.includes(text), `missing: ${text}`);
});

test('the filter chips and feature rows expose their pressed state', () => {
  const markup = render(build({ byFeature: featureMix }));
  assert.match(markup, /role="group" aria-label="Filter activity by feature"/);
  assert.match(markup, /aria-pressed="true">All</);
  assert.match(markup, />Recipe import</);
  assert.match(markup, />Time</);
  assert.equal((markup.match(/aria-pressed="false"/g) || []).length >= 2, true);
  assert.match(markup, /role="img" aria-label="24% of budget used"/);
});

test('an empty period and an exhausted allowance render honestly', () => {
  const empty = render(build({ creditsUsed: 0, recent: [], byFeature: [] }));
  assert.match(empty, /No recent activity/);
  assert.match(empty, /No recent activity/);
  assert.match(empty, /No usage yet/);
  // Nothing to export yet, so the button is disabled.
  assert.match(empty, /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Export CSV/);
  assert.doesNotMatch(render(build()), /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Export CSV/);

  const out = render(build({ creditsUsed: 500 }));
  assert.match(out, /Over budget/);
  assert.match(out, /role="alert"/);
  assert.ok(out.includes('$0.00</strong> <span>of $0.0500'));
});

test('chart axis uses three round steps that cover the data', () => {
  assert.deepEqual(niceTicks(87), [0, 30, 60, 90]);
  assert.deepEqual(niceTicks(58), [0, 20, 40, 60]);
  assert.deepEqual(niceTicks(10), [0, 5, 10, 15]);
  assert.deepEqual(niceTicks(0), [0, 1, 2, 3], 'an empty period still gets a usable axis');
  assert.deepEqual(niceTicks(500), [0, 200, 400, 600]);
});
