const { loadEnv } = require('../../config/env');
const AiUsageEvent = require('./ai-usage-event.model');
const { assertCurrentAdmin } = require('../analytics/analytics.service');

const RECENT_LIMIT = 20;
// Cost is stored as whole units of $0.0001 so every figure stays an exact integer.
const CREDITS_PER_USD = 10000;

function costCredits({ inputTokens, outputTokens }, { inputUsdPerMTok, outputUsdPerMTok }) {
  const usd = (inputTokens * inputUsdPerMTok + outputTokens * outputUsdPerMTok) / 1e6;
  const credits = Math.round(usd * CREDITS_PER_USD);
  return credits === 0 && (inputTokens > 0 || outputTokens > 0) ? 1 : credits;
}

/** Calendar month in UTC: the allowance resets on the 1st at 00:00:00.000Z. */
function monthPeriod(now) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

async function recordUsage({ feature, inputTokens, outputTokens }, {
  model = AiUsageEvent, now = Date.now, prices = loadEnv().aiUsage,
} = {}) {
  const credits = costCredits({ inputTokens, outputTokens }, prices);
  await model.create({ feature, credits, inputTokens, outputTokens, createdAt: new Date(now()) });
}

async function getUsage(auth, {
  model = AiUsageEvent,
  now = () => new Date(),
  monthlyBudgetUsd = loadEnv().aiUsage.monthlyBudgetUsd,
  assertAdmin = assertCurrentAdmin,
} = {}) {
  await assertAdmin(auth);
  const { start, end } = monthPeriod(now());
  const inPeriod = { createdAt: { $gte: start, $lt: end } };
  const [totals, byFeature, daily, recent] = await Promise.all([
    model.aggregate([{ $match: inPeriod }, { $group: { _id: null, credits: { $sum: '$credits' }, inputTokens: { $sum: '$inputTokens' }, outputTokens: { $sum: '$outputTokens' } } }]),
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
      creditsTotal: Math.round(monthlyBudgetUsd * CREDITS_PER_USD),
      creditsPerUsd: CREDITS_PER_USD,
      tokens: { input: totals[0]?.inputTokens ?? 0, output: totals[0]?.outputTokens ?? 0 },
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

module.exports = { RECENT_LIMIT, CREDITS_PER_USD, costCredits, monthPeriod, recordUsage, getUsage };
