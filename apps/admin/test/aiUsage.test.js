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

let getAiUsage;
let validateAiUsageResponse;
let usageFraction;
let usageLevel;
let AiUsageMeter;

let RecentUsage;
let getAllowedNavigation;
let AiUsageAlert;
let AiUsageProvider;

try {
  ({ getAiUsage, validateAiUsageResponse, usageFraction, usageLevel } = await server.ssrLoadModule('/src/aiUsageApi.js'));
  ({ AiUsageMeter, AiUsageAlert } = await server.ssrLoadModule('/src/AiUsageCard.jsx'));
  ({ AiUsageProvider } = await server.ssrLoadModule('/src/useAiUsage.jsx'));
  ({ RecentUsage } = await server.ssrLoadModule('/src/AiUsageTab.jsx'));
  ({ getAllowedNavigation } = await server.ssrLoadModule('/src/portalPolicy.js'));
} finally {
  await server.close();
}

const usage = (overrides = {}) => ({
  usage: {
    creditsTotal: 500,
    creditsUsed: 120,
    periodStart: '2026-10-01T00:00:00.000Z',
    periodEnd: '2026-11-01T00:00:00.000Z',
    recent: [{ id: 'a', feature: 'Recipe URL import', credits: 10, createdAt: '2026-10-18T10:00:00.000Z' }],
    ...overrides,
  },
});

test('derives remaining credits from total and used', () => {
  const parsed = validateAiUsageResponse(usage({ creditsRemaining: 9999 }));
  assert.equal(parsed.creditsRemaining, 380);
  assert.equal(parsed.creditsUsed, 120);
});

test('remaining never goes negative when usage exceeds the allowance', () => {
  assert.equal(validateAiUsageResponse(usage({ creditsUsed: 600 })).creditsRemaining, 0);
});

test('rejects malformed usage payloads', () => {
  assert.throws(() => validateAiUsageResponse({}), /Invalid AI usage response/);
  assert.throws(() => validateAiUsageResponse(usage({ creditsUsed: -1 })), /Invalid AI usage response/);
  assert.throws(() => validateAiUsageResponse(usage({ creditsTotal: '500' })), /Invalid AI usage response/);
  assert.throws(() => validateAiUsageResponse(usage({ periodEnd: 'soon' })), /Invalid AI usage response/);
  assert.throws(() => validateAiUsageResponse(usage({ recent: [{ id: 'a' }] })), /Invalid AI usage response/);
});

test('getAiUsage calls the admin endpoint and validates the response', async () => {
  const calls = [];
  const result = await getAiUsage(async (requestPath) => { calls.push(requestPath); return usage(); });
  assert.deepEqual(calls, ['/admin/ai-usage']);
  assert.equal(result.creditsRemaining, 380);
});

test('usage level and fraction reflect how much is left', () => {
  const parsed = (creditsUsed) => validateAiUsageResponse(usage({ creditsUsed }));
  assert.equal(usageLevel(parsed(100)), 'ok');
  assert.equal(usageLevel(parsed(400)), 'low');
  assert.equal(usageLevel(parsed(500)), 'empty');
  assert.equal(usageFraction(parsed(250)), 0.5);
  assert.equal(usageFraction({ creditsTotal: 0, creditsUsed: 0 }), 0);
});

test('meter shows spent and remaining budget accessibly', () => {
  const html = renderToStaticMarkup(React.createElement(AiUsageMeter, { usage: validateAiUsageResponse(usage()) }));
  assert.match(html, /<b>\$0\.0120<\/b> spent/);
  assert.match(html, /<b>\$0\.0380<\/b> left/);
  assert.match(html, /role="progressbar"/);
  assert.match(html, /aria-valuenow="120"/);
  assert.match(html, /width:24%/);
});

test('meter warns when the budget runs out', () => {
  const html = renderToStaticMarkup(React.createElement(AiUsageMeter, { usage: validateAiUsageResponse(usage({ creditsUsed: 500 })) }));
  assert.match(html, /wc-ai-empty/);
  assert.match(html, /Monthly budget reached/);
});

const withFeatures = () => validateAiUsageResponse(usage({
  byFeature: [{ feature: 'Recipe URL import', credits: 100, requests: 10 }, { feature: 'Time estimate', credits: 20, requests: 10 }],
}));

test('byFeature is optional and validated', () => {
  assert.deepEqual(validateAiUsageResponse(usage()).byFeature, []);
  assert.throws(() => validateAiUsageResponse(usage({ byFeature: [{ feature: 'x', credits: 1 }] })), /Invalid AI usage response/);
});

test('recent usage renders a table of spend', () => {
  const html = renderToStaticMarkup(React.createElement(RecentUsage, { usage: withFeatures(), now: Date.parse('2026-10-21T12:00:00.000Z') }));
  assert.match(html, /<th scope="col">Spend<\/th>/);
  assert.match(html, /−\$0\.0010/);
});

test('AI usage is an admin-only destination', () => {
  assert.ok(getAllowedNavigation('admin').includes('ai-usage'));
  assert.ok(!getAllowedNavigation('moderator').includes('ai-usage'));
});

const alertMarkup = (creditsUsed) => {
  const parsed = validateAiUsageResponse(usage({ creditsUsed }));
  const value = { status: 'ready', usage: parsed, level: usageLevel(parsed), refresh() {} };
  return renderToStaticMarkup(React.createElement(AiUsageProvider, { value }, React.createElement(AiUsageAlert, { onNavigate() {} })));
};

test('overview alert stays hidden while credits are healthy', () => {
  assert.equal(alertMarkup(100), '');
  assert.equal(renderToStaticMarkup(React.createElement(AiUsageAlert, {})), '');
});

test('overview alert warns when low and is an assertive alert when empty', () => {
  const low = alertMarkup(420);
  assert.match(low, /running low/);
  assert.match(low, /\$0\.0080 of \$0\.0500 left/);
  assert.match(low, /role="status"/);
  const empty = alertMarkup(500);
  assert.match(empty, /budget reached/);
  assert.match(empty, /role="alert"/);
  assert.match(empty, /View usage/);
});
