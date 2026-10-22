import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Table rows read like "Thu, Sep 24" (a Manila calendar day, no timezone shift).
const tableDay = (localDate) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
  .format(new Date(`${localDate}T00:00:00.000Z`));
const rechartsMock = {
  name: 'analytics-recharts-interaction-test',
  enforce: 'pre',
  resolveId(source) {
    return source === 'virtual:analytics-recharts-test' ? '\0analytics-recharts-test' : null;
  },
  load(id) {
    if (id !== '\0analytics-recharts-test') return null;
    return `
      import React from 'react';
      const chart = (kind) => ({ data, children }) => React.createElement('div', {
        'data-chart-kind': kind, 'data-points': JSON.stringify(data),
      }, children);
      const series = (kind) => ({ dataKey }) => React.createElement('span', {
        'data-series-kind': kind, 'data-series-key': dataKey,
      });
      export const ResponsiveContainer = ({ children }) => React.createElement('div', null, children);
      export const ComposedChart = chart('composed');
      export const LineChart = chart('line');
      export const BarChart = chart('bar');
      export const PieChart = chart('pie');
      export const Line = series('line');
      export const Area = series('area');
      export const Bar = series('bar');
      export const Pie = ({ data, dataKey, nameKey }) => React.createElement('span', {
        'data-series-kind': 'pie', 'data-points': JSON.stringify(data),
        'data-series-key': dataKey, 'data-name-key': nameKey,
      });
      export const ReferenceLine = ({ x }) => React.createElement('span', { 'data-reference-x': x });
      export const CartesianGrid = () => null;
      export const Cell = () => null;
      export const Tooltip = () => null;
      export const XAxis = () => null;
      export const YAxis = ({ dataKey }) => React.createElement('span', {
        'data-axis-kind': 'y', 'data-axis-key': dataKey ?? '',
      });
    `;
  },
};
const server = await createServer({
  root: adminRoot, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
  plugins: [rechartsMock],
  resolve: { alias: { recharts: 'virtual:analytics-recharts-test' } },
});
const { loadAnalyticsOverview, validOverview, selectedDailyBuckets } =
  await server.ssrLoadModule('/src/AnalyticsOverview.jsx');
const { default: AnalyticsOverview } = await server.ssrLoadModule('/src/OverviewAnalytics.jsx');
test.after(async () => { await server.close(); });

const END = '2026-10-12T04:00:00.000Z';
function data() {
  const lastDate = new Date('2026-10-12T00:00:00.000Z');
  const buckets = Array.from({ length: 90 }, (_, index) => {
    const date = new Date(lastDate);
    date.setUTCDate(date.getUTCDate() - (89 - index));
    const next = new Date(date);
    next.setUTCDate(next.getUTCDate() + 1);
    return {
      localDate: date.toISOString().slice(0, 10),
      fromUtc: new Date(date.getTime() - 8 * 60 * 60 * 1000).toISOString(),
      toUtc: index === 89 ? END
        : new Date(next.getTime() - 8 * 60 * 60 * 1000).toISOString(),
      accountsRegistered: index === 5 || index === 88 ? 1 : 0,
      postsCreated: index === 70 || index === 88 ? 2 : 0,
    };
  });
  return {
    periodEndUtc: END,
    generatedAtUtc: '2026-10-12T04:00:01.000Z',
    timeZone: 'Asia/Manila',
    accounts: {
      total: 4, byRole: { user: 2, moderator: 1, admin: 1 },
      byStatus: { active: 3, suspended: 1 }, eligibleActive: 2,
    },
    communityPosts: { retainedTotal: 3 },
    periods: Object.fromEntries([7, 30, 90].map((days) => {
      const selected = buckets.slice(-days);
      return ['days' + days, {
        fromUtc: selected[0].fromUtc, toUtc: END,
        accountsRegistered: selected.reduce((total, bucket) => total + bucket.accountsRegistered, 0),
        postsCreated: selected.reduce((total, bucket) => total + bucket.postsCreated, 0),
      }];
    })),
    daily: { buckets },
  };
}

function markup(state) {
  return renderToStaticMarkup(React.createElement(AnalyticsOverview, { state }));
}

// Match the existing Admin component-test pattern: mount real React state in a
// small DOM, while the Recharts test double exposes the exact rendered props.
class TestNode {
  constructor(nodeType, nodeName, ownerDocument, nodeValue = '') {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.tagName = nodeType === 1 ? nodeName : undefined;
    this.ownerDocument = ownerDocument;
    this.nodeValue = nodeValue;
    this.parentNode = null;
    this.childNodes = [];
    this.attributes = new Map();
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.listeners = new Map();
  }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get textContent() {
    return this.nodeType === 3 ? this.nodeValue
      : this.childNodes.map((child) => child.textContent).join('');
  }
  set textContent(value) {
    if (this.nodeType === 3) this.nodeValue = String(value);
    else {
      this.childNodes = [];
      if (value !== '') this.appendChild(this.ownerDocument.createTextNode(String(value)));
    }
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    this.childNodes.push(child);
    child.parentNode = this;
    return child;
  }
  insertBefore(child, before) {
    if (child.parentNode) child.parentNode.removeChild(child);
    const index = this.childNodes.indexOf(before);
    if (index === -1) throw new Error('insertBefore target is not a child');
    this.childNodes.splice(index, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    const index = this.childNodes.indexOf(child);
    if (index === -1) throw new Error('removeChild target is not a child');
    this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  setAttribute(name, value) { this.attributes.set(String(name).toLowerCase(), String(value)); }
  removeAttribute(name) { this.attributes.delete(String(name).toLowerCase()); }
  getAttribute(name) { return this.attributes.get(String(name).toLowerCase()) ?? null; }
}

class TestDocument extends TestNode {
  constructor() {
    super(9, '#document', null);
    this.ownerDocument = this;
    this.activeElement = null;
    this.documentElement = this.createElement('html');
    this.body = this.createElement('body');
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
  }
  createElement(name) { return new TestNode(1, String(name).toUpperCase(), this); }
  createElementNS(_namespace, name) { return this.createElement(name); }
  createTextNode(value) { return new TestNode(3, '#text', this, String(value)); }
  createComment(value) { return new TestNode(8, '#comment', this, String(value)); }
}

function descendants(root, predicate) {
  const matches = [];
  for (const child of root.childNodes || []) {
    if (predicate(child)) matches.push(child);
    matches.push(...descendants(child, predicate));
  }
  return matches;
}

function first(root, predicate, description) {
  const node = descendants(root, predicate)[0];
  assert.ok(node, `Expected ${description}`);
  return node;
}

function reactProps(node) {
  const key = Object.keys(node).find((candidate) => candidate.startsWith('__reactProps$'));
  assert.ok(key, `Expected React props on ${node.nodeName}`);
  return node[key];
}

async function mountAnalytics(state) {
  const document = new TestDocument();
  const window = {
    document, Node: TestNode, HTMLElement: TestNode,
    HTMLIFrameElement: class extends TestNode {}, getComputedStyle: () => ({}),
  };
  document.defaultView = window;
  const names = ['document', 'window', 'Node', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'];
  const previous = new Map(names.map((name) => [name, globalThis[name]]));
  Object.assign(globalThis, {
    document, window, Node: TestNode, HTMLElement: TestNode,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => { root.render(React.createElement(AnalyticsOverview, { state })); });
  } catch (error) {
    await act(async () => { root.unmount(); });
    container.parentNode?.removeChild(container);
    for (const [name, value] of previous) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
    throw error;
  }
  return {
    container,
    async update(nextState) {
      await act(async () => { root.render(React.createElement(AnalyticsOverview, { state: nextState })); });
    },
    async unmount() {
      await act(async () => { root.unmount(); });
      container.parentNode?.removeChild(container);
      for (const [name, value] of previous) {
        if (value === undefined) delete globalThis[name];
        else globalThis[name] = value;
      }
    },
  };
}

test('malformed payload and failures clear all numbers into distinct states', async () => {
  const malformed = data();
  malformed.accounts.byRole.user = '2';
  assert.deepEqual(await loadAnalyticsOverview(async () => malformed), { status: 'error', data: null });
  for (const [status, code, expected] of [
    [401, 'AUTH_SESSION_INVALID', 'denied'],
    [403, 'FORBIDDEN', 'denied'],
    [422, 'ANALYTICS_UNSUPPORTED', 'unsupported'],
    [500, 'INTERNAL_SERVER_ERROR', 'error'],
  ]) {
    const state = await loadAnalyticsOverview(async () => { throw { status, code }; });
    assert.deepEqual(state, { status: expected, data: null });
    assert.doesNotMatch(markup(state), /<strong>\d+<\/strong>/);
  }
});

test('rejects broken daily shape, date boundaries, totals and unsafe counts', async () => {
  for (const corrupt of [
    (value) => { value.daily.buckets.pop(); },
    (value) => { value.daily.buckets[89].fromUtc = '2026-10-11T15:59:59.999Z'; },
    (value) => { value.daily.buckets[88].localDate = '2026-10-10'; },
    (value) => { value.daily.buckets[89].toUtc = '2026-10-12T04:00:01.000Z'; },
    (value) => { value.daily.buckets[20].accountsRegistered = '1'; },
    (value) => { value.daily.buckets[20].postsCreated = Number.MAX_SAFE_INTEGER + 1; },
    (value) => { value.periods.days30.postsCreated += 1; },
    (value) => { value.daily.buckets[89].extra = 1; },
  ]) {
    const malformed = data();
    corrupt(malformed);
    assert.equal(validOverview(malformed), false);
    assert.deepEqual(await loadAnalyticsOverview(async () => malformed), { status: 'error', data: null });
  }
});

function midnightData() {
  const midnight = data();
  midnight.periodEndUtc = midnight.daily.buckets[89].fromUtc;
  midnight.daily.buckets[89].toUtc = midnight.periodEndUtc;
  midnight.generatedAtUtc = midnight.periodEndUtc;
  for (const period of Object.values(midnight.periods)) period.toUtc = midnight.periodEndUtc;
  return midnight;
}

test('accepts an empty current-day bucket exactly at Manila midnight', () => {
  const midnight = midnightData();
  assert.equal(midnight.daily.buckets[89].accountsRegistered, 0);
  assert.equal(midnight.daily.buckets[89].postsCreated, 0);
  assert.equal(validOverview(midnight), true);
});

test('rejects positive registration or post counts in an empty midnight bucket', async () => {
  for (const field of ['accountsRegistered', 'postsCreated']) {
    const midnight = midnightData();
    midnight.daily.buckets[89][field] = 1;
    for (const period of Object.values(midnight.periods)) period[field] += 1;
    assert.equal(midnight.daily.buckets[89].fromUtc, midnight.daily.buckets[89].toUtc);
    assert.equal(validOverview(midnight), false);
    assert.deepEqual(await loadAnalyticsOverview(async () => midnight),
      { status: 'error', data: null });
    assert.doesNotMatch(markup({ status: 'ready', data: midnight }), /<strong>4<\/strong>/);
  }
});

test('renders the retained account and post analytics card from a successful response', async () => {
  const state = await loadAnalyticsOverview(async () => data());
  assert.equal(state.status, 'ready');
  const html = markup(state);
  for (const label of [
    'Community posts', 'New accounts', 'Daily average', 'Accounts by role',
    'Active status', 'Suspended', 'Retained posts', 'Today \\(partial day\\)',
  ]) assert.match(html, new RegExp(label));
  assert.match(html, /aria-pressed="true"[^>]*>30 days/);
  assert.match(html, /aria-pressed="false"[^>]*>7 days/);
  assert.match(html, /aria-pressed="true"[^>]*>Community posts/);
  assert.match(html, /<summary>View data table \(30 days\)<\/summary>/);
  assert.match(html, /aria-label="2 user, 1 moderator, 1 admin"/);
  assert.match(html, /Moderator<b>1<\/b>/);
  assert.match(html, /<dt>Active status<\/dt><dd>3<\/dd>/);
  assert.match(html, /<dt>Suspended<\/dt><dd>1<\/dd>/);
  assert.match(html, /<dt>Retained posts<\/dt><dd>3<\/dd>/);
  assert.match(html, /<strong>4<\/strong><span>posts in the last 30 days/);
  assert.match(html, /aria-hidden="true"/);
  assert.deepEqual([7, 30, 90].map((days) => selectedDailyBuckets(state.data, days).length),
    [7, 30, 90]);
  assert.doesNotMatch(html, /Active users|DAU|MAU|forecast|prediction/i);
  assert.doesNotMatch(html, /retained records|Based on retained|account-days|Asia\/Manila/);
});

test('zero is displayed only after a successful response', async () => {
  const empty = data();
  empty.accounts = {
    total: 0, byRole: { user: 0, moderator: 0, admin: 0 },
    byStatus: { active: 0, suspended: 0 }, eligibleActive: 0,
  };
  empty.communityPosts.retainedTotal = 0;
  for (const bucket of empty.daily.buckets) {
    bucket.accountsRegistered = 0;
    bucket.postsCreated = 0;
  }
  for (const period of Object.values(empty.periods)) {
    period.accountsRegistered = 0;
    period.postsCreated = 0;
  }
  const html = markup(await loadAnalyticsOverview(async () => empty));
  assert.match(html, /<strong>0<\/strong><span>posts in the last 30 days/);
  assert.match(html, /No activity in this window/);
  for (const status of ['idle', 'loading', 'denied', 'unsupported', 'error']) {
    const placeholder = markup({ status, data: null });
    assert.doesNotMatch(placeholder, /<strong>/);
    assert.match(placeholder, /role="status"/);
  }
});

test('mounted selectors change the period, series, chart data and table without a refetch', async () => {
  const payload = data();
  let requestCount = 0;
  const state = await loadAnalyticsOverview(async () => {
    requestCount += 1;
    return payload;
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { requestCount += 1; throw new Error('Unexpected Analytics refetch'); };
  let mounted;
  try {
    mounted = await mountAnalytics(state);
    const press = async (label) => {
      const button = first(mounted.container,
        (node) => node.tagName === 'BUTTON' && node.textContent === label, label);
      await act(async () => { reactProps(button).onClick(); });
    };
    const check = (days, field, total) => {
      const selected = payload.daily.buckets.slice(-days);
      const buttons = descendants(mounted.container, (node) => node.tagName === 'BUTTON'
        && [7, 30, 90].some((value) => node.textContent === `${value} days`));
      assert.equal(buttons.length, 3);
      for (const button of buttons) {
        assert.equal(button.getAttribute('aria-pressed'),
          String(button.textContent === `${days} days`));
      }
      const chart = first(mounted.container,
        (node) => node.getAttribute?.('data-chart-kind') === 'composed', 'composed chart');
      // Projected estimate days (if any) continue the chart to the right; this test is about the selected history.
      const points = JSON.parse(chart.getAttribute('data-points')).filter((point) => !point.isProjected);
      assert.deepEqual(points.map((point) => point.localDate), selected.map((bucket) => bucket.localDate));
      assert.deepEqual(points.map((point) => point[field]), selected.map((bucket) => bucket[field]));
      const bar = first(chart, (node) => node.getAttribute?.('data-series-kind') === 'bar', 'bar series');
      assert.equal(bar.getAttribute('data-series-key'), field);
      const table = first(mounted.container, (node) => node.tagName === 'TABLE', 'data table');
      const rows = descendants(table, (node) => node.tagName === 'TR');
      const historyRows = rows.filter((row) => !/(estimate)/.test(row.textContent));
      assert.equal(historyRows.length, days + 1);
      for (let index = 0; index < selected.length; index += 1) {
        const cells = descendants(rows[index + 1],
          (node) => node.tagName === 'TH' || node.tagName === 'TD');
        assert.deepEqual(cells.map((cell) => cell.textContent),
          [tableDay(selected[index].localDate), String(selected[index][field])]);
      }
      const unit = field === 'postsCreated' ? 'posts' : 'accounts';
      assert.ok(mounted.container.textContent.includes(`${total}${unit} in the last ${days} days`));
    };

    check(30, 'postsCreated', payload.periods.days30.postsCreated);
    for (const days of [7, 30, 90]) {
      await press(`${days} days`);
      check(days, 'postsCreated', payload.periods[`days${days}`].postsCreated);
    }
    await press('New accounts');
    for (const days of [7, 30, 90]) {
      await press(`${days} days`);
      check(days, 'accountsRegistered', payload.periods[`days${days}`].accountsRegistered);
    }
    assert.equal(requestCount, 1);
  } finally {
    if (mounted) await mounted.unmount();
    if (originalFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = originalFetch;
  }
});

test('a missing daily response clears prior numbers instead of keeping them', async () => {
  const ready = await loadAnalyticsOverview(async () => data());
  const mounted = await mountAnalytics(ready);
  try {
    assert.ok(mounted.container.textContent.includes('Accounts by role'));
    const invalid = data();
    delete invalid.daily;
    await mounted.update({ status: 'ready', data: invalid });
    assert.ok(mounted.container.textContent.includes('Analytics could not be loaded.'));
    assert.ok(!mounted.container.textContent.includes('Accounts by role'));
  } finally {
    await mounted.unmount();
  }
});

test('a reliable estimate continues the chart with projected days, a range, a legend entry and table rows', () => {
  const base = data();
  const pattern = [1, 4, 4, 4, 4, 4, 1];
  const buckets = base.daily.buckets.map((bucket) => ({
    ...bucket, postsCreated: pattern[new Date(bucket.localDate + 'T00:00:00.000Z').getUTCDay()],
  }));
  buckets[89].postsCreated = 0;
  const periods = Object.fromEntries([7, 30, 90].map((days) => [`days${days}`, {
    ...base.periods[`days${days}`],
    postsCreated: buckets.slice(-days).reduce((total, bucket) => total + bucket.postsCreated, 0),
  }]));
  const html = markup({ status: 'ready', data: { ...base, daily: { buckets }, periods } });
  const points = JSON.parse(/data-chart-kind="composed" data-points="([^"]*)"/.exec(html)[1].replace(/&quot;/g, '"'));
  const projected = points.filter((point) => point.isProjected);
  assert.equal(points.length, 60);
  assert.equal(projected.length, 30);
  assert.equal(projected[0].localDate, '2026-10-13'); // the day after the partial "today"
  assert.ok(projected.every((point) => point.low <= point.projected && point.projected <= point.high));
  assert.match(html, /Estimate, next 30 days/);
  assert.ok(html.includes('Tue, Oct 13 (estimate)'));
  assert.match(html, /data-series-key="range"/);
});

test('with too little history no projected days are drawn', () => {
  const html = markup({ status: 'ready', data: data() });
  const points = JSON.parse(/data-chart-kind="composed" data-points="([^"]*)"/.exec(html)[1].replace(/&quot;/g, '"'));
  assert.equal(points.length, 30);
  assert.ok(points.every((point) => !point.isProjected));
  assert.doesNotMatch(html, /Estimate, next/);
});

test('activity series appear as extra tabs only when that data covers the same days', () => {
  const base = data();
  const dates = base.daily.buckets.map((bucket) => bucket.localDate);
  const buckets = dates.map((localDate) => ({
    localDate, fromUtc: localDate, toUtc: localDate, firstPublications: 1, favoriteAdds: 2, cookFinishAccountDays: 3,
  }));
  const activity = { status: 'ready', data: { daily: { buckets } } };
  const withActivity = renderToStaticMarkup(React.createElement(AnalyticsOverview, { state: { status: 'ready', data: base }, activity }));
  for (const label of ['First publications', 'Favorite adds', 'Cooks finished']) assert.ok(withActivity.includes(label), label);
  const shifted = { status: 'ready', data: { daily: { buckets: buckets.map((bucket, index) => ({ ...bucket, localDate: index === 3 ? '2000-01-01' : bucket.localDate })) } } };
  const mismatched = renderToStaticMarkup(React.createElement(AnalyticsOverview, { state: { status: 'ready', data: base }, activity: shifted }));
  assert.ok(!mismatched.includes('Favorite adds'));
  const loading = renderToStaticMarkup(React.createElement(AnalyticsOverview, { state: { status: 'ready', data: base }, activity: { status: 'loading', data: null } }));
  assert.ok(!loading.includes('Favorite adds'));
  assert.ok(loading.includes('Community posts') && loading.includes('New accounts'));
});

test('an activity series is totalled from its own daily counts (no NaN)', () => {
  const base = data();
  const buckets = base.daily.buckets.map((bucket) => ({
    localDate: bucket.localDate, fromUtc: bucket.fromUtc, toUtc: bucket.toUtc, firstPublications: 0, favoriteAdds: 2, cookFinishAccountDays: 1,
  }));
  const html = renderToStaticMarkup(React.createElement(AnalyticsOverview, {
    state: { status: 'ready', data: base }, activity: { status: 'ready', data: { daily: { buckets } } }, initialSeries: 'favoriteAdds',
  }));
  assert.ok(!html.includes('NaN'));
  assert.ok(html.includes('<strong>60</strong><span>favorites in the last 30 days'));
  assert.ok(html.includes('Daily average</span><strong>2.0</strong>') || html.includes('Daily average</span><strong>2</strong>'));
});
