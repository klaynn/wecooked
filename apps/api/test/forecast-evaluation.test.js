'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, scoreFolds } = require('../src/modules/analytics/forecast-evaluation');
const { dayNumber, dateOf, midnightOf } = require('../src/modules/analytics/forecast-engine');
const START = dayNumber('2024-01-01');
const iso = (day) => new Date(midnightOf(START + day)).toISOString();
function fixture(count = (day) => day % 7 + 10) {
  return { id: 'synthetic.count', kind: 'favorite_adds', observations: Array.from({ length: 366 }, (_, day) => ({
    date: dateOf(START + day), count: count(day), revision: 1, coverageVerified: true, availableAt: iso(day + 3),
  })) };
}
const options = { firstOrigin: iso(184), trainingStart: dateOf(START), asOf: iso(368) };
function points(actual = 10, predicted = 10, seasonal = 12, trailingMean = 13) {
  return Array.from({ length: 26 }, () => Array.from({ length: 7 }, () => ({ actual, predicted, seasonal, trailingMean })));
}

test('fixed26weekly folds expand training; final qualification waits for seal', () => {
  const series = fixture();
  const result = evaluate(series, options);
  assert.equal(result.eligibleFolds, 26);
  assert.equal(result.folds[0].training.days, 182);
  assert.equal(result.folds[25].training.days, 357);
  assert.equal(result.folds[25].points[6].date, dateOf(START + 365));
  assert.equal(result.earliestFinalSealAt, iso(368));
  const early = evaluate(series, { ...options, asOf: new Date(Date.parse(iso(368)) - 1).toISOString() });
  assert.equal(early.status, 'insufficient_history');
  assert.equal(early.eligibleFolds, 25);
  assert.deepEqual(early.excluded[0].missingDates, [dateOf(START + 365)]);
});

test('missing holdout is reported and never replaced by a later fold', () => {
  const series = fixture(); series.observations = series.observations.filter((row) => row.date !== dateOf(START + 190));
  const result = evaluate(series, options);
  assert.equal(result.status, 'insufficient_history');
  assert.equal(result.expectedFolds, 26);
  assert.equal(result.excluded[0].index, 0);
  assert.equal(result.folds.length + result.excluded.length, 26);
  assert.ok(!('mae' in result));
});

test('later corrections change actual version but do not rewrite historical training inputs', () => {
  const series = fixture(); const before = evaluate(series, options);
  series.observations.push({ ...series.observations[0], revision: 2, count: 9000, availableAt: iso(369) });
  assert.deepEqual(evaluate(series, options), before);
  const later = evaluate(series, { ...options, asOf: iso(370) });
  assert.deepEqual(later.folds[0].training, before.folds[0].training);
  series.observations.push({ ...series.observations[190], revision: 2, count: 9000, availableAt: iso(369) });
  const revised = evaluate(series, { ...options, asOf: iso(370) });
  assert.equal(revised.folds[0].points[6].actualRevision, 2);
  assert.equal(revised.folds[0].points[6].actual, 9000);
  assert.deepEqual(revised.folds[0].training, before.folds[0].training);
});

test('later invalidation removes qualification rather than reverting to a good actual', () => {
  const series = fixture(); series.observations.push({ ...series.observations[365], revision: 2,
    count: null, coverageVerified: false, availableAt: iso(369) });
  assert.equal(evaluate(series, { ...options, asOf: iso(370) }).status, 'insufficient_history');
});

test('constant or exact-seasonal candidate cannot beat zero-error baseline', () => {
  const result = evaluate(fixture(), options);
  assert.equal(result.status, 'insufficient_signal');
  assert.equal(result.mae, 0);
  assert.equal(result.baselineMae, 0);
  assert.equal(result.gates.maeImprovement, false);
  assert.equal(result.foldWins, 0);
});

test('complete zero history is insufficient_signal, WAPE and normalized bias null', () => {
  const result = evaluate(fixture(() => 0), options);
  assert.equal(result.status, 'insufficient_signal');
  assert.equal(result.wape, null);
  assert.equal(result.normalizedBias, null);
  assert.equal(result.nonzeroFolds, 0);
});

test('complete sparse or ineligible recipe folds are insufficient_signal; mixed gaps remain history failures', () => {
  const series = fixture(() => 0);
  series.kind = 'recipe_favorite_adds';
  series.eligibility = [{ availableAt: iso(0), eligible: true }];
  const sparse = evaluate(series, options);
  assert.equal(sparse.status, 'insufficient_signal');
  assert.equal(sparse.excluded.length, 26);
  assert.ok(sparse.excluded.every((fold) => fold.reason === 'recipe_fewer_than_20_pre_origin_adds' && !fold.missingDates.length));
  series.eligibility[0].eligible = false;
  assert.equal(evaluate(series, options).status, 'insufficient_signal');
  series.observations.pop();
  assert.equal(evaluate(series, options).status, 'insufficient_history');
});

test('pooled daily-point MAE, stronger fixed baseline, signed bias and exact10percent boundary', () => {
  const result = scoreFolds(points(10, 10.9, 11, 12));
  assert.equal(result.status, 'qualified');
  assert.equal(result.strongerBaseline, 'seasonal');
  assert.ok(Math.abs(result.mae - 0.9) < 1e-12);
  assert.ok(Math.abs(result.signedBias - 163.8) < 1e-9);
  assert.ok(Math.abs(result.wape - 0.09) < 1e-12);
  assert.equal(scoreFolds(points(10, 10.901, 11, 12)).gates.maeImprovement, false);
});

test('fold-win70percent requires19of26wins, ties are nonwins', () => {
  const folds = points();
  for (let i = 18; i < 26; i++) folds[i] = points(10, 12, 12, 13)[0];
  assert.equal(scoreFolds(folds).gates.foldWins, false);
  folds[18] = points()[0];
  assert.equal(scoreFolds(folds).gates.foldWins, true);
});

test('stronger baseline chosen once on pooled folds, not switched per fold', () => {
  const folds = points(10, 10, 12, 13);
  folds[0] = points(10, 11, 14, 10)[0];
  const result = scoreFolds(folds);
  assert.equal(result.strongerBaseline, 'seasonal');
  assert.equal(result.foldWins, 26);
  const trailing = scoreFolds(points(10, 10, 13, 11));
  assert.equal(trailing.strongerBaseline, 'trailing');
});

test('activity200, nonzero10fold and absolute bias10percent cannot be bypassed', () => {
  assert.equal(scoreFolds(points(1, 1, 2, 3)).gates.pooledActivity, false);
  const folds = points(0, 0, 1, 1);
  for (let i = 0; i < 9; i++) folds[i] = points(10, 10, 12, 13)[0];
  assert.equal(scoreFolds(folds).gates.nonzeroFolds, false);
  folds[9] = points(10, 10, 12, 13)[0];
  assert.equal(scoreFolds(folds).gates.nonzeroFolds, true);
  assert.equal(scoreFolds(points(10, 11, 14, 15)).gates.bias, true);
  assert.equal(scoreFolds(points(10, 11.01, 14, 15)).gates.bias, false);
  assert.equal(scoreFolds(points(10, 8.99, 14, 15)).gates.bias, false);
});

test('reject invalid scorer inputs and evaluation before first origin', () => {
  assert.throws(() => scoreFolds(points().slice(1)), /26/);
  const invalid = points(); invalid[0][0].predicted = NaN;
  assert.throws(() => scoreFolds(invalid), /point/);
  assert.throws(() => evaluate(fixture(), { ...options, asOf: iso(183) }), /precedes/);
});
