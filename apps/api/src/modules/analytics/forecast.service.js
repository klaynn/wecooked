const repository = require('./forecast.repository');
const { forecast, dayNumber, dateOf, midnightOf, DAY_MS, INITIAL_TRAINING_DAYS } = require('./forecast-engine');
const { evaluate } = require('./forecast-evaluation');
const analyticsService = require('./analytics.service');

const OUTPUTS = Object.freeze([
  { output: 'firstRecipePublications', kind: 'first_publications', accountDerived: false },
  { output: 'favoriteAdds', kind: 'favorite_adds', accountDerived: false },
  { output: 'registrations', kind: 'registrations', accountDerived: true },
  { output: 'cookFinishAccountDays', kind: 'cook_finish_account_days', accountDerived: true },
]);
const SUPPRESSION_MIN = 5;
const MANILA_OFFSET_MS = 8 * 3600000;

function nextManilaMidnight(now) {
  const day = Math.floor((now.getTime() + MANILA_OFFSET_MS) / DAY_MS) + 1;
  return new Date(midnightOf(day)).toISOString();
}

function summary(evaluation) {
  const { folds, excluded, ...rest } = evaluation;
  return { ...rest, excludedFolds: excluded.length };
}

async function forecastOutput({ output, kind, accountDerived }, now) {
  const observations = await repository.listObservations(kind, 'global');
  if (!observations.length) return { output, status: 'insufficient_history', reason: 'no_sealed_observations' };
  const series = { kind, id: 'global', observations };
  const trainingStart = observations.map((row) => row.date).sort()[0];
  const firstOrigin = new Date(midnightOf(dayNumber(trainingStart) + INITIAL_TRAINING_DAYS)).toISOString();
  const asOf = now.toISOString();
  if (asOf < firstOrigin) return { output, status: 'insufficient_history', reason: 'evaluation_not_yet_possible' };
  const evaluation = evaluate(series, { firstOrigin, trainingStart, asOf });
  if (evaluation.status !== 'qualified') return { output, status: evaluation.status, reason: evaluation.reason ?? 'failed_qualification', evaluation: summary(evaluation) };
  if (accountDerived && observations.reduce((sum, row) => sum + (row.count ?? 0), 0) < SUPPRESSION_MIN) {
    return { output, status: 'insufficient_signal', reason: 'cohort_suppressed' };
  }
  const candidate = forecast(series, { origin: nextManilaMidnight(now), trainingStart });
  if (candidate.status !== 'candidate') return { output, status: candidate.status, reason: candidate.reason, evaluation: summary(evaluation) };
  return { output, status: 'qualified', evaluation: summary(evaluation),
    forecasts: candidate.forecasts.map(({ date, predicted }) => ({ date, expected: predicted })),
    expectedSevenDayTotal: candidate.forecasts.reduce((sum, point) => sum + point.predicted, 0),
    training: { start: trainingStart, endInclusive: candidate.training.endInclusive, days: candidate.training.days } };
}

async function getForecast(auth, now = new Date()) {
  await analyticsService.assertCurrentAdmin(auth);
  const outputs = [];
  for (const spec of OUTPUTS) outputs.push(await forecastOutput(spec, now));
  const result = {
    timezone: 'Asia/Manila', origin: nextManilaMidnight(now), generatedAtUtc: null,
    purpose: 'internal_operational_analytics', outputs,
    // Per-recipe forecasts need verified historical eligibility from producers (PRED2 P1).
    recipeForecasts: { status: 'insufficient_history', reason: 'recipe_eligibility_capture_unavailable', items: [] },
  };
  await analyticsService.assertCurrentAdmin(auth);
  result.generatedAtUtc = new Date().toISOString();
  return result;
}

module.exports = { getForecast, nextManilaMidnight };
