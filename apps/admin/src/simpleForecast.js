// Plain-language estimate of the next 7 / 30 days from the already-validated daily
// buckets: the same-weekday average of the last four completed weeks. Shown only when
// there is enough history and it beats "same as last week" on the last four weeks.
export const FORECAST_HORIZONS = [7, 30];
const MIN_HISTORY_DAYS = { 7: 56, 30: 84 };
const WEEKDAY_SAMPLES = 4;
const BACKTEST_WEEKS = 4;

// Values at the same weekday as position `target`, going back in whole weeks, newest first.
function sameWeekday(history, target) {
  const picked = [];
  let index = target;
  while (index >= history.length) index -= 7;
  for (; index >= 0 && picked.length < WEEKDAY_SAMPLES; index -= 7) picked.push(history[index]);
  return picked;
}

const round1 = (value) => Math.round(value * 10) / 10;

// `daily` is one entry per future day for the chart; the totals feed the card. `skip` days are left out after the
// history ends (the live forecast skips today, which is still partial; the backtest skips none).
function project(history, days, skip = 0) {
  let expected = 0;
  let low = 0;
  let high = 0;
  const daily = [];
  for (let step = 1; step <= days; step += 1) {
    const samples = sameWeekday(history, history.length - 1 + skip + step);
    const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
    expected += mean;
    low += Math.min(...samples);
    high += Math.max(...samples);
    daily.push({ expected: round1(mean), low: Math.min(...samples), high: Math.max(...samples) });
  }
  return { expected: Math.round(expected), low, high, daily };
}

function beatsLastWeek(history) {
  let modelError = 0;
  let naiveError = 0;
  for (let week = 1; week <= BACKTEST_WEEKS; week += 1) {
    const end = history.length - 7 * (week - 1);
    const prior = history.slice(0, end - 7);
    const actual = history.slice(end - 7, end).reduce((sum, value) => sum + value, 0);
    const lastWeek = prior.slice(-7).reduce((sum, value) => sum + value, 0);
    modelError += Math.abs(project(prior, 7).expected - actual);
    naiveError += Math.abs(lastWeek - actual);
  }
  return modelError <= naiveError;
}

export function forecastSeries(buckets, field) {
  const completed = buckets.slice(0, -1).map((bucket) => bucket[field]); // last bucket is today (partial)
  const first = completed.findIndex((value) => value > 0);
  const history = first === -1 ? [] : completed.slice(first);
  const reliable = history.length >= MIN_HISTORY_DAYS[7] ? beatsLastWeek(history) : false;
  return Object.fromEntries(FORECAST_HORIZONS.map((days) => {
    let result;
    if (history.length < MIN_HISTORY_DAYS[days]) result = { status: 'insufficient_history' };
    else if (!reliable) result = { status: 'no_reliable_estimate' };
    else result = { status: 'ok', ...project(history, days, 1) };
    return [`next${days}`, result];
  }));
}
