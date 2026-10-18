'use strict';

// Pure sealed-observation candidate. No database, environment, network or wall clock.
const DAY_MS = 86400000;
const MANILA_OFFSET_MS = 8 * 3600000;
const INITIAL_TRAINING_DAYS = 26 * 7;
const KINDS = new Set(['first_publications', 'favorite_adds', 'registrations',
  'cook_finish_account_days', 'recipe_favorite_adds']);

function dayNumber(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError('Reporting date must be YYYY-MM-DD');
  }
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new TypeError('Invalid reporting date');
  }
  return ms / DAY_MS;
}

function instant(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) {
    throw new TypeError('Instant must be a canonical UTC ISO string');
  }
  return ms;
}

function dateOf(day) { return new Date(day * DAY_MS).toISOString().slice(0, 10); }
function midnightOf(day) { return day * DAY_MS - MANILA_OFFSET_MS; }
function weekday(day) { return ((day + 4) % 7 + 7) % 7; }

function originDay(value) {
  const ms = instant(value);
  if ((ms + MANILA_OFFSET_MS) % DAY_MS !== 0) throw new TypeError('Origin must be midnight Asia/Manila');
  return (ms + MANILA_OFFSET_MS) / DAY_MS;
}

function validateSeries(series) {
  if (!series || typeof series !== 'object' || !KINDS.has(series.kind) ||
      typeof series.id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(series.id) ||
      !Array.isArray(series.observations)) throw new TypeError('Invalid count series');
  const revisions = new Map();
  for (const row of series.observations) {
    if (!row || typeof row !== 'object') throw new TypeError('Invalid observation');
    const day = dayNumber(row.date);
    const available = instant(row.availableAt);
    if (available < midnightOf(day + 3)) throw new TypeError('Observation precedes 48-hour seal');
    if (!Number.isSafeInteger(row.revision) || row.revision < 1 ||
        typeof row.coverageVerified !== 'boolean' ||
        (row.coverageVerified ? !Number.isSafeInteger(row.count) || row.count < 0 : row.count !== null)) {
      throw new TypeError('Invalid observation count, coverage or revision');
    }
    const entries = revisions.get(day) || [];
    entries.push({ day, available, row });
    revisions.set(day, entries);
  }
  for (const entries of revisions.values()) {
    entries.sort((a, b) => a.row.revision - b.row.revision);
    entries.forEach((entry, i) => {
      if (i && (entry.row.revision === entries[i - 1].row.revision ||
          entry.available <= entries[i - 1].available)) throw new TypeError('Ambiguous observation revisions');
    });
  }
  if (series.kind === 'recipe_favorite_adds') {
    if (!Array.isArray(series.eligibility)) throw new TypeError('Historical recipe eligibility required');
    let previous = -Infinity;
    for (const entry of series.eligibility) {
      const available = instant(entry.availableAt);
      if (available <= previous || typeof entry.eligible !== 'boolean') throw new TypeError('Invalid eligibility timeline');
      previous = available;
    }
  }
  return revisions;
}

function snapshot(revisions, asOf) {
  const rows = new Map();
  for (const [day, entries] of revisions) {
    const latest = entries.filter((entry) => entry.available <= asOf).at(-1);
    // Preserve an available invalidation; never fall back to an older good row.
    if (latest) rows.set(day, latest.row);
  }
  return rows;
}

function reference(row, origin) {
  return { date: row.date, revision: row.revision, availableAt: row.availableAt,
    ageDays: origin - dayNumber(row.date) };
}

function unavailable(reason, extra = {}) { return { status: 'insufficient_history', reason, ...extra }; }

function forecast(series, { origin, trainingStart } = {}) {
  const revisions = validateSeries(series);
  const firstDay = originDay(origin);
  const start = dayNumber(trainingStart);
  if (start >= firstDay) throw new TypeError('Training must precede origin');
  const rows = snapshot(revisions, instant(origin));
  if (series.kind === 'recipe_favorite_adds') {
    const eligible = series.eligibility.filter((row) => instant(row.availableAt) <= instant(origin)).at(-1);
    if (!eligible) return unavailable('eligibility_unverified');
    if (!eligible.eligible) return { status: 'insufficient_signal', reason: 'recipe_ineligible' };
  }
  if (!rows.size) return unavailable('no_sealed_observations');
  // An invalidated newest day is a gap, not permission to rewind the window.
  const end = Math.max(...rows.keys());
  if (end - start + 1 < INITIAL_TRAINING_DAYS) return unavailable('training_less_than_26_weeks');
  const training = [];
  for (let day = start; day <= end; day++) {
    const row = rows.get(day);
    if (!row || !row.coverageVerified) return unavailable('training_coverage_gap', { missingDate: dateOf(day) });
    training.push(row);
  }
  if (series.kind === 'recipe_favorite_adds' && training.reduce((sum, row) => sum + row.count, 0) < 20) {
    return { status: 'insufficient_signal', reason: 'recipe_fewer_than_20_pre_origin_adds' };
  }
  const meanRows = training.slice(-7);
  const mean = meanRows.reduce((sum, row) => sum + row.count, 0) / 7;
  const forecasts = [];
  for (let offset = 0; offset < 7; offset++) {
    const day = firstDay + offset;
    const sameWeekdays = training.filter((row) => weekday(dayNumber(row.date)) === weekday(day));
    const seasonalRow = sameWeekdays.at(-1);
    if (!seasonalRow) return unavailable('matching_weekday_unavailable');
    forecasts.push({ date: dateOf(day), predicted: sameWeekdays.reduce((sum, row) => sum + row.count, 0) / sameWeekdays.length,
      seasonal: seasonalRow.count, trailingMean: mean, seasonalReference: reference(seasonalRow, firstDay) });
  }
  return { status: 'candidate', seriesId: series.id, kind: series.kind, timezone: 'Asia/Manila', origin,
    training: { start: trainingStart, endInclusive: dateOf(end), days: training.length,
      references: training.map((row) => reference(row, firstDay)) },
    trailingReferences: meanRows.map((row) => reference(row, firstDay)), forecasts };
}

module.exports = { forecast, DAY_MS, INITIAL_TRAINING_DAYS, dayNumber, dateOf, midnightOf,
  instant, originDay, validateSeries, snapshot };
