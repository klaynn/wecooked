const ForecastObservation = require('./forecast-observation.model');

const OPTIONS = Object.freeze({ maxTimeMS: 2000 });

// Returns engine-shaped rows. Read-only: this module never writes observations.
async function listObservations(kind, seriesId) {
  const rows = await ForecastObservation.find({ kind, seriesId })
    .sort({ date: 1, revision: 1 }).limit(5000).lean().maxTimeMS(OPTIONS.maxTimeMS);
  return rows.map((row) => ({ date: row.date, revision: row.revision,
    availableAt: row.availableAt.toISOString(), coverageVerified: row.coverageVerified, count: row.count }));
}

module.exports = { listObservations };
