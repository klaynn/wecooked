// Pure helpers that turn a validated usage response into what the AI usage page
// shows: pace, projection, a day-by-day series, per-feature figures and a CSV export. Everything takes `now` so it is deterministic and easy to test.

const DAY = 86400000;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const round1 = (value) => Math.round(value * 10) / 10;

/** Short chip labels for the activity filter; unknown features keep their full name. */
const SHORT_FEATURE_NAMES = Object.freeze({
  'Recipe URL import': 'Recipe import',
  'Spice automation': 'Spice',
  'Time estimate': 'Time',
});
import { CREDITS_PER_USD } from './aiUsageApi.js';

export const shortFeatureName = (feature) => SHORT_FEATURE_NAMES[feature] || feature;

export function periodLengthDays(usage) {
  return Math.max(1, Math.round((Date.parse(usage.periodEnd) - Date.parse(usage.periodStart)) / DAY));
}

/** Days of the period that have started (the current, partial day counts as a day). */
export function elapsedDays(usage, now) {
  const elapsed = Math.ceil((now - Date.parse(usage.periodStart)) / DAY);
  return Math.min(periodLengthDays(usage), Math.max(1, elapsed));
}

export function daysUntilReset(usage, now) {
  return Math.max(0, Math.ceil((Date.parse(usage.periodEnd) - now) / DAY));
}

/** Per-feature totals; falls back to grouping `recent` when the backend sends no breakdown. */
export function featureTotals(usage) {
  if (usage.byFeature.length) return [...usage.byFeature].sort((a, b) => b.credits - a.credits);
  const groups = new Map();
  usage.recent.forEach((entry) => {
    const row = groups.get(entry.feature) || { feature: entry.feature, credits: 0, requests: 0 };
    row.credits += entry.credits;
    row.requests += 1;
    groups.set(entry.feature, row);
  });
  return [...groups.values()].sort((a, b) => b.credits - a.credits);
}

export function requestCount(usage) {
  return featureTotals(usage).reduce((sum, row) => sum + row.requests, 0);
}

/**
 * Pace of spending: credits per day so far, the end-of-period projection, and a
 * single status word the UI maps to copy and colour.
 */
export function pace(usage, now) {
  const days = elapsedDays(usage, now);
  const perDay = usage.creditsUsed / days;
  const projected = Math.round(perDay * periodLengthDays(usage));
  let status = 'healthy';
  if (usage.creditsRemaining <= 0) status = 'empty';
  else if (usage.creditsRemaining / usage.creditsTotal <= 0.2) status = 'low';
  else if (projected > usage.creditsTotal) status = 'at-risk';
  return { perDay, projected, status, days };
}

export const PACE_LABELS = Object.freeze({
  healthy: 'Healthy · on track',
  'at-risk': 'On pace to pass budget',
  low: 'Running low',
  empty: 'Over budget',
});

/**
 * One row per day of the period. `credits` and `cumulative` stop at today;
 * `projected` continues from today's total at the current daily rate. Without a
 * daily series from the backend, days come from `recent`, and credits spent before
 * the oldest recent entry are carried as a starting offset so the line still ends
 * at the real total.
 */
export function dailySeries(usage, now) {
  const start = Date.parse(usage.periodStart);
  const length = periodLengthDays(usage);
  const today = elapsedDays(usage, now);
  const perDay = new Map();
  if (usage.daily) usage.daily.forEach(({ date, credits }) => perDay.set(date, (perDay.get(date) || 0) + credits));
  else usage.recent.forEach(({ createdAt, credits }) => perDay.set(createdAt.slice(0, 10), (perDay.get(createdAt.slice(0, 10)) || 0) + credits));

  let known = 0;
  for (let i = 0; i < today; i += 1) known += perDay.get(dayKey(start + i * DAY)) || 0;
  let running = usage.daily ? 0 : Math.max(0, usage.creditsUsed - known);
  const rate = pace(usage, now).perDay;
  const rows = [];
  for (let i = 0; i < length; i += 1) {
    const date = dayKey(start + i * DAY);
    const row = { date, day: i + 1 };
    if (i < today) {
      const credits = perDay.get(date) || 0;
      running += credits;
      row.credits = credits;
      row.cumulative = running;
    }
    if (i >= today - 1) row.projected = i === today - 1 ? running : Math.round(running + rate * (i - (today - 1)));
    rows.push(row);
  }
  return rows;
}

/** "19h ago", "2d ago" — coarse on purpose; the exact time sits beneath it. */
export function relativeTime(iso, now) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

const perRequest = (row) => (row.requests ? round1(row.credits / row.requests) : 0);
export const costPerRequest = perRequest;

// A spreadsheet treats a cell starting with = + - @ as a formula; feature names come
// from the backend, so neutralise them before they reach a CSV.
const csvCell = (value) => {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function usageToCsv(usage) {
  const rows = [['when_utc', 'feature', 'cost_usd'], ...usage.recent.map((entry) => [entry.createdAt, entry.feature, (entry.credits / CREDITS_PER_USD).toFixed(4)])];
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

export function downloadUsageCsv(usage, now = new Date()) {
  const url = URL.createObjectURL(new Blob([usageToCsv(usage)], { type: 'text/csv' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `wecooked-ai-usage-${now.toISOString().slice(0, 10)}.csv` });
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
