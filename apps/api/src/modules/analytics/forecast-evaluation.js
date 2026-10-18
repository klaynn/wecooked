'use strict';

const { forecast, dayNumber, dateOf, midnightOf, instant, originDay,
  validateSeries, snapshot } = require('./forecast-engine');

const HOLDOUT_FOLDS = 26;
const POLICY_VERSION = 'pred1r-sealed-2026-10-18';

// Thresholds compare exact canonical decimal representations, not a floating
// tolerance that might admit a result below the approved improvement boundary.
function decimal(value) {
  const [coefficient, exponent = '0'] = value.toString().toLowerCase().split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  return { n: BigInt(whole + fraction), scale: fraction.length - Number(exponent) };
}
function abs(value) { return value < 0n ? -value : value; }

// Separate scorer permits deterministic threshold tests. Not a production proof
// entry point: evaluate() builds every model/baseline point from as-of observations.
function scoreFolds(folds) {
  if (!Array.isArray(folds) || folds.length !== HOLDOUT_FOLDS) throw new TypeError('Exactly 26 folds required');
  const keys = ['actual', 'predicted', 'seasonal', 'trailingMean'];
  let scale = 0;
  for (const fold of folds) {
    if (!Array.isArray(fold) || fold.length !== 7) throw new TypeError('Seven daily points required');
    for (const point of fold) {
      if (!point || !Number.isSafeInteger(point.actual) || point.actual < 0 ||
          !keys.every((key) => Number.isFinite(point[key]) && point[key] >= 0 && point[key] <= Number.MAX_SAFE_INTEGER)) {
        throw new TypeError('Invalid evaluation point');
      }
      for (const key of keys) scale = Math.max(scale, decimal(point[key]).scale);
    }
  }
  const unit = 10n ** BigInt(scale);
  const scaled = (value) => { const part = decimal(value); return part.n * 10n ** BigInt(scale - part.scale); };
  const sums = { actual: 0n, modelError: 0n, seasonalError: 0n, trailingError: 0n, signedBias: 0n, nonzeroFolds: 0 };
  const errors = folds.map((fold) => {
    const error = { model: 0n, seasonal: 0n, trailing: 0n };
    let actual = 0n;
    for (const point of fold) {
      const observed = scaled(point.actual);
      const predicted = scaled(point.predicted);
      actual += observed;
      error.model += abs(predicted - observed);
      error.seasonal += abs(scaled(point.seasonal) - observed);
      error.trailing += abs(scaled(point.trailingMean) - observed);
      sums.signedBias += predicted - observed;
    }
    sums.actual += actual;
    sums.nonzeroFolds += Number(actual > 0n);
    sums.modelError += error.model;
    sums.seasonalError += error.seasonal;
    sums.trailingError += error.trailing;
    return error;
  });
  const strongerBaseline = sums.seasonalError <= sums.trailingError ? 'seasonal' : 'trailing';
  const baselineError = strongerBaseline === 'seasonal' ? sums.seasonalError : sums.trailingError;
  const wins = errors.filter((error) => error.model < error[strongerBaseline]).length;
  const gates = {
    pooledActivity: sums.actual >= 200n * unit,
    nonzeroFolds: sums.nonzeroFolds >= 10,
    maeImprovement: baselineError > 0n && sums.modelError * 10n <= baselineError * 9n,
    foldWins: wins / HOLDOUT_FOLDS >= 0.7,
    bias: abs(sums.signedBias) * 10n <= sums.actual,
  };
  const points = HOLDOUT_FOLDS * 7;
  const numeric = (value) => Number(`${value}e-${scale}`);
  return { status: Object.values(gates).every(Boolean) ? 'qualified' : 'insufficient_signal',
    policyVersion: POLICY_VERSION, gates, strongerBaseline, pooledActual: numeric(sums.actual),
    nonzeroFolds: sums.nonzeroFolds, foldWins: wins, foldWinRate: wins / HOLDOUT_FOLDS,
    mae: numeric(sums.modelError) / points, baselineMae: numeric(baselineError) / points,
    seasonalMae: numeric(sums.seasonalError) / points, trailingMae: numeric(sums.trailingError) / points,
    signedBias: numeric(sums.signedBias), normalizedBias: sums.actual ? numeric(sums.signedBias) / numeric(sums.actual) : null,
    wape: sums.actual ? numeric(sums.modelError) / numeric(sums.actual) : null };
}

function evaluate(series, { firstOrigin, trainingStart, asOf } = {}) {
  const first = originDay(firstOrigin);
  dayNumber(trainingStart);
  const evaluatedAt = instant(asOf);
  if (evaluatedAt < instant(firstOrigin)) throw new TypeError('Evaluation precedes first origin');
  const revisions = validateSeries(series);
  const actualRows = snapshot(revisions, evaluatedAt);
  const folds = [];
  const excluded = [];
  for (let index = 0; index < HOLDOUT_FOLDS; index++) {
    const origin = new Date(midnightOf(first + index * 7)).toISOString();
    const candidate = forecast(series, { origin, trainingStart });
    const missing = [];
    for (let offset = 0; offset < 7; offset++) {
      const date = dateOf(first + index * 7 + offset);
      const row = actualRows.get(dayNumber(date));
      if (!row || !row.coverageVerified) missing.push(date);
    }
    if (candidate.status !== 'candidate' || missing.length) {
      excluded.push({ index, origin, reason: missing.length ? 'actuals_unsealed_or_coverage_gap' : candidate.reason,
        candidateStatus: candidate.status, missingDates: missing });
      continue;
    }
    const points = candidate.forecasts.map((point) => {
      const actual = actualRows.get(dayNumber(point.date));
      return { ...point, actual: actual.count, actualRevision: actual.revision, actualAvailableAt: actual.availableAt };
    });
    folds.push({ index, origin, training: candidate.training, trailingReferences: candidate.trailingReferences, points });
  }
  const metadata = { policyVersion: POLICY_VERSION, seriesId: series.id, kind: series.kind,
    timezone: 'Asia/Manila', firstOrigin, trainingStart, evaluatedAt: asOf, eligibleFolds: folds.length,
    expectedFolds: HOLDOUT_FOLDS, excluded, folds,
    // This is an earliest possible time, not a coverage guarantee.
    earliestFinalSealAt: new Date(midnightOf(first + HOLDOUT_FOLDS * 7 + 2)).toISOString() };
  if (excluded.length) {
    const missingHistory = excluded.some((fold) => fold.missingDates.length || fold.candidateStatus === 'insufficient_history');
    return { ...metadata, status: missingHistory ? 'insufficient_history' : 'insufficient_signal',
      reason: missingHistory ? 'incomplete_fixed_holdouts' : 'disqualified_fixed_holdouts' };
  }
  return { ...metadata, ...scoreFolds(folds.map((fold) => fold.points)) };
}

module.exports = { evaluate, scoreFolds, HOLDOUT_FOLDS, POLICY_VERSION };
