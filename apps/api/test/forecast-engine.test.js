'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { forecast, DAY_MS, dayNumber, dateOf, midnightOf } = require('../src/modules/analytics/forecast-engine');

const START = dayNumber('2024-01-01');
const iso = (day) => new Date(midnightOf(START + day)).toISOString();
function fixture(days = 190, count = (day) => day % 7 + 1) {
  return { id: 'synthetic.count', kind: 'registrations', observations: Array.from({ length: days }, (_, day) => ({
    date: dateOf(START + day), count: count(day), revision: 1, coverageVerified: true, availableAt: iso(day + 3),
  })) };
}
const options = { origin: iso(184), trainingStart: dateOf(START) };

test('midnight Manila origin, half-open horizon, complete 26 weeks and actual baseline freshness', () => {
  const result = forecast(fixture(), options);
  assert.equal(result.status, 'candidate');
  assert.equal(result.training.days, 182);
  assert.equal(result.training.endInclusive, dateOf(START + 181));
  assert.deepEqual(result.forecasts.map((row) => row.date), Array.from({ length: 7 }, (_, i) => dateOf(START + 184 + i)));
  assert.deepEqual(result.trailingReferences.map((row) => row.date), Array.from({ length: 7 }, (_, i) => dateOf(START + 175 + i)));
  assert.deepEqual(result.forecasts.map((row) => row.seasonalReference.date), [177, 178, 179, 180, 181, 175, 176].map((i) => dateOf(START + i)));
  assert.deepEqual(result.forecasts.map((row) => row.seasonalReference.ageDays), [7, 6, 5, 4, 3, 9, 8]);
  assert.equal(result.forecasts[0].trailingMean, 4);
});

test('unsealed days and future revisions cannot alter forecasts at historical origins', () => {
  const series = fixture();
  const expected = forecast(series, options);
  series.observations[182].count = 1000000;
  series.observations[183].count = 1000000;
  series.observations.push({ ...series.observations[175], revision: 2, count: 9000000, availableAt: iso(185) });
  assert.deepEqual(forecast(series, options), expected);
  const later = forecast(series, { ...options, origin: iso(185) });
  assert.equal(later.training.references[175].revision, 2);
});

test('exact seal boundary is usable; one millisecond before requires an older explicit date', () => {
  const series = fixture();
  series.observations[181].availableAt = new Date(Date.parse(iso(184)) + 1).toISOString();
  const result = forecast(series, options);
  assert.equal(result.status, 'insufficient_history');
  assert.equal(result.reason, 'training_less_than_26_weeks');
  assert.equal(forecast(fixture(), options).status, 'candidate');
});

test('missing or explicitly unverified day blocks training; verified zero remains zero', () => {
  const series = fixture();
  series.observations.splice(100, 1);
  assert.equal(forecast(series, options).reason, 'training_coverage_gap');
  const invalid = fixture();
  invalid.observations[100] = { ...invalid.observations[100], count: null, coverageVerified: false };
  assert.equal(forecast(invalid, options).missingDate, dateOf(START + 100));
  assert.ok(forecast(fixture(190, () => 0), options).forecasts.every((row) => row.predicted === 0));
});

test('available invalidation supersedes good revision, including at the training endpoint', () => {
  for (const index of [100, 181]) {
    const series = fixture();
    series.observations.push({ ...series.observations[index], revision: 2, count: null,
      coverageVerified: false, availableAt: new Date(Date.parse(iso(184)) - 1).toISOString() });
    // For endpoint181 the first seal is at origin, so the revision must be later;
    // move both first availability and origin consistently to exercise a real invalidation.
    if (index === 181) {
      series.observations.at(-1).availableAt = new Date(Date.parse(iso(184)) + 1).toISOString();
      series.observations[182].availableAt = iso(190);
      const result = forecast(series, { ...options, origin: iso(185) });
      assert.equal(result.reason, 'training_coverage_gap');
    } else assert.equal(forecast(series, options).reason, 'training_coverage_gap');
  }
});

test('recipe gate requires as-of eligibility and20sealed pre-origin adds', () => {
  const series = fixture(190, () => 0);
  series.kind = 'recipe_favorite_adds';
  series.eligibility = [{ availableAt: iso(0), eligible: true }, { availableAt: iso(185), eligible: false }];
  series.observations[0].count = 19;
  series.observations[182].count = 100;
  assert.equal(forecast(series, options).reason, 'recipe_fewer_than_20_pre_origin_adds');
  series.observations[0].count = 20;
  assert.equal(forecast(series, options).status, 'candidate');
  assert.equal(forecast(series, { ...options, origin: iso(185) }).reason, 'recipe_ineligible');
  series.eligibility = [];
  assert.equal(forecast(series, options).reason, 'eligibility_unverified');
});

test('rejects malformed dates, nonmidnight origins, early seals and ambiguous revisions', () => {
  assert.throws(() => forecast(fixture(), { ...options, origin: new Date(Date.parse(options.origin) + 1).toISOString() }), /midnight/);
  assert.throws(() => forecast(fixture(), { ...options, trainingStart: '2024-02-30' }), /date/);
  const early = fixture(); early.observations[0].availableAt = iso(2);
  assert.throws(() => forecast(early, options), /48-hour/);
  const duplicate = fixture(); duplicate.observations.push({ ...duplicate.observations[0] });
  assert.throws(() => forecast(duplicate, options), /Ambiguous/);
  const backwards = fixture(); backwards.observations.push({ ...backwards.observations[0], revision: 2, availableAt: iso(3) });
  assert.throws(() => forecast(backwards, options), /Ambiguous/);
  const bad = fixture(); bad.observations[0].count = -1;
  assert.throws(() => forecast(bad, options), /count/);
});

test('series inputs remain unchanged and observation order does not affect results', () => {
  const series = fixture(); const copy = structuredClone(series);
  const result = forecast(series, options);
  assert.deepEqual(series, copy);
  series.observations.reverse();
  assert.deepEqual(forecast(series, options), result);
});

test('reporting calendar conversion remains correct over leap day and year boundary', () => {
  assert.equal(dateOf(dayNumber('2024-02-28') + 1), '2024-02-29');
  assert.equal(dateOf(dayNumber('2024-12-31') + 1), '2025-01-01');
  assert.equal(midnightOf(START + 1) - midnightOf(START), DAY_MS);
});
