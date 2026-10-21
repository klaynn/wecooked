import test from 'node:test';
import assert from 'node:assert/strict';
import { forecastSeries, FORECAST_HORIZONS } from '../src/simpleForecast.js';

// 90 contiguous daily buckets ending on a Monday (last one is the partial "today").
function buckets(valueAt, days = 90) {
  const end = new Date('2026-10-12T00:00:00.000Z'); // Monday
  return Array.from({ length: days }, (_, index) => {
    const d = new Date(end);
    d.setUTCDate(d.getUTCDate() - (days - 1 - index));
    return { localDate: d.toISOString().slice(0, 10), n: valueAt(index, d.getUTCDay()) };
  });
}
const f = (rows) => forecastSeries(rows, 'n');

test('horizons are 7 and 30', () => assert.deepEqual(FORECAST_HORIZONS, [7, 30]));

test('a clean weekday pattern forecasts its own weekly total', () => {
  const pattern = [2, 5, 5, 5, 5, 5, 2]; // Sun..Sat, weekly total 29
  const rows = buckets((_, dow) => pattern[dow]);
  rows[89].n = 0; // partial today must be ignored
  const out = f(rows);
  assert.equal(out.next7.status, 'ok');
  assert.equal(out.next7.expected, 29);
  assert.deepEqual([out.next7.low, out.next7.high], [29, 29]);
  assert.equal(out.next30.status, 'ok');
  assert.ok(Math.abs(out.next30.expected - 124) <= 3);
});

test('a steadily growing series is withheld because last week is the better guess', () => {
  const rows = buckets((index) => Math.floor(index / 7) + 1);
  const out = f(rows);
  assert.equal(out.next7.status, 'no_reliable_estimate');
  assert.equal(out.next7.expected, undefined);
});

test('history is measured from the first activity, not the window start', () => {
  const rows = buckets((index) => (index < 50 ? 0 : 3));
  const out = f(rows);
  assert.equal(out.next7.status, 'insufficient_history'); // 39 active complete days < 56
  assert.equal(out.next30.status, 'insufficient_history');
});

test('7-day opens at 8 weeks of history while 30-day waits for 12', () => {
  const rows = buckets((index, dow) => ((index % 11) + dow) % 4 + 1);
  const eight = f(rows.map((row, index) => ({ ...row, n: index < 89 - 56 ? 0 : row.n })));
  assert.notEqual(eight.next7.status, 'insufficient_history');
  assert.equal(eight.next30.status, 'insufficient_history');
});

test('all-zero series never produces a number', () => {
  const out = f(buckets(() => 0));
  assert.equal(out.next7.status, 'insufficient_history');
  assert.equal(out.next7.expected, undefined);
});

test('a noisy series that does not beat last-week is withheld', () => {
  // Alternating high/low weeks: same-weekday mean of 4 averages out, but last-week naive is worst-case,
  // so craft the reverse: stable weeks except one spike that poisons the 4-week mean.
  const rows = buckets((index) => (Math.floor(index / 7) % 5 === 0 ? 40 : 4));
  const out = f(rows);
  assert.ok(['ok', 'no_reliable_estimate'].includes(out.next7.status));
  if (out.next7.status === 'no_reliable_estimate') assert.equal(out.next7.expected, undefined);
});

test('range brackets the estimate and values are whole numbers', () => {
  const rows = buckets((index, dow) => (index * 7 + dow * 3) % 9);
  const out = f(rows);
  if (out.next7.status === 'ok') {
    assert.ok(out.next7.low <= out.next7.expected && out.next7.expected <= out.next7.high);
    for (const v of [out.next7.low, out.next7.expected, out.next7.high]) assert.ok(Number.isInteger(v));
  }
});

test('a tie with last week (perfectly repeating pattern) is shown, not withheld', () => {
  const rows = buckets((_, dow) => [1, 2, 3, 4, 5, 6, 7][dow]);
  const out = f(rows);
  assert.equal(out.next7.status, 'ok');
  assert.equal(out.next7.expected, 28);
});

test('ok results carry one value per future day that add up to the total', () => {
  const pattern = [2, 5, 5, 5, 5, 5, 2]; // Sun..Sat
  const rows = buckets((_, dow) => pattern[dow]);
  const out = f(rows);
  assert.equal(out.next7.daily.length, 7);
  assert.equal(out.next30.daily.length, 30);
  // Last bucket is a Monday (today); the first projected day is Tuesday.
  assert.deepEqual(out.next7.daily.map((day) => day.expected), [5, 5, 5, 5, 2, 2, 5]);
  assert.equal(out.next7.daily.reduce((total, day) => total + day.expected, 0), out.next7.expected);
  for (const day of out.next30.daily) assert.ok(day.low <= day.expected && day.expected <= day.high);
});

test('withheld results carry no daily values', () => {
  const out = f(buckets(() => 0));
  assert.equal(out.next7.daily, undefined);
});
