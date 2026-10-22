const { loadEnv } = require('../../config/env');
const AiUsageEvent = require('./ai-usage-event.model');
const { assertCurrentAdmin } = require('../analytics/analytics.service');

const RECENT_LIMIT = 20;

/** Calendar month in UTC: the allowance resets on the 1st at 00:00:00.000Z. */
function monthPeriod(now) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

async function recordUsage({ feature, credits = 1 }, { model = AiUsageEvent, now = Date.now } = {}) {
  await model.create({ feature, credits, createdAt: new Date(now()) });
}

async function getUsage(auth, {
  model = AiUsageEvent,
  now = () => new Date(),
  monthlyCredits = loadEnv().aiUsage.monthlyCredits,
  assertAdmin = assertCurrentAdmin,
} = {}) {
  await assertAdmin(auth);
  const { start, end } = monthPeriod(now());
  const inPeriod = { createdAt: { $gte: start, $lt: end } };
  const [totals, byFeature, daily, recent] = await Promise.all([
    model.aggregate([{ $match: inPeriod }, { $group: { _id: null, credits: { $sum: '$credits' } } }]),
    model.aggregate([
      { $match: inPeriod },
      { $group: { _id: '$feature', credits: { $sum: '$credits' }, requests: { $sum: 1 } } },
      { $sort: { credits: -1, _id: 1 } },
    ]),
    model.aggregate([
      { $match: inPeriod },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } }, credits: { $sum: '$credits' } } },
      { $sort: { _id: 1 } },
    ]),
    model.find(inPeriod).sort({ createdAt: -1, _id: -1 }).limit(RECENT_LIMIT).lean(),
  ]);
  return {
    usage: {
      creditsTotal: monthlyCredits,
      creditsUsed: totals[0]?.credits ?? 0,
      periodStart: start.toISOString(),
      periodEnd: end.toISOString(),
      recent: recent.map((row) => ({
        id: String(row._id), feature: row.feature, credits: row.credits, createdAt: row.createdAt.toISOString(),
      })),
      byFeature: byFeature.map((row) => ({ feature: row._id, credits: row.credits, requests: row.requests })),
      daily: daily.map((row) => ({ date: row._id, credits: row.credits })),
    },
  };
}

module.exports = { RECENT_LIMIT, monthPeriod, recordUsage, getUsage };
