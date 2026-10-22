import { api } from './apiClient.js';

export const AI_USAGE_EVENT = 'wecooked:ai-usage-changed';
export const AI_USAGE_LOW_THRESHOLD = 0.2;

/** The backend reports spend in whole units of $0.0001 (the field names still say `credits`). */
export const CREDITS_PER_USD = 10000;

/** Dollars with enough precision for sub-cent amounts, e.g. 72 -> $0.0072, 15000 -> $1.50. */
export function formatUsd(credits) {
  const dollars = credits / CREDITS_PER_USD;
  return `$${dollars.toFixed(credits >= 1000 || credits === 0 ? 2 : 4)}`;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isSerializedTimestamp(value) {
  return typeof value === 'string' && ISO_TIMESTAMP_PATTERN.test(value)
    && !Number.isNaN(new Date(value).getTime());
}

function validRecentEntry(entry) {
  return entry !== null && typeof entry === 'object'
    && typeof entry.id === 'string'
    && typeof entry.feature === 'string'
    && isNonNegativeInteger(entry.credits)
    && isSerializedTimestamp(entry.createdAt);
}

function validDailyEntry(entry) {
  return entry !== null && typeof entry === 'object'
    && typeof entry.date === 'string' && DATE_PATTERN.test(entry.date)
    && isNonNegativeInteger(entry.credits);
}

function validFeatureTotal(entry) {
  return entry !== null && typeof entry === 'object'
    && typeof entry.feature === 'string'
    && isNonNegativeInteger(entry.credits)
    && isNonNegativeInteger(entry.requests);
}

/**
 * Validates GET /api/v1/admin/ai-usage. `creditsRemaining` is derived here so a
 * backend that omits it (or disagrees with total - used) can never show a
 * misleading balance.
 */
export function validateAiUsageResponse(data) {
  const usage = data?.usage;
  if (usage === null || typeof usage !== 'object') throw new Error('Invalid AI usage response.');
  const { creditsTotal, creditsUsed, periodStart, periodEnd, recent, byFeature = [], daily = null } = usage;
  if (daily !== null && (!Array.isArray(daily) || !daily.every(validDailyEntry))) {
    throw new Error('Invalid AI usage response.');
  }
  if (!Array.isArray(byFeature) || !byFeature.every(validFeatureTotal)) {
    throw new Error('Invalid AI usage response.');
  }
  if (!isNonNegativeInteger(creditsTotal) || !isNonNegativeInteger(creditsUsed)) {
    throw new Error('Invalid AI usage response.');
  }
  if (!isSerializedTimestamp(periodStart) || !isSerializedTimestamp(periodEnd)) {
    throw new Error('Invalid AI usage response.');
  }
  if (!Array.isArray(recent) || !recent.every(validRecentEntry)) {
    throw new Error('Invalid AI usage response.');
  }
  const tokens = usage.tokens && isNonNegativeInteger(usage.tokens.input) && isNonNegativeInteger(usage.tokens.output)
    ? { input: usage.tokens.input, output: usage.tokens.output } : { input: 0, output: 0 };
  return {
    creditsTotal,
    creditsUsed,
    tokens,
    creditsRemaining: Math.max(0, creditsTotal - creditsUsed),
    periodStart,
    periodEnd,
    recent,
    byFeature,
    daily,
  };
}

/** Fraction of the allowance consumed, clamped to 0..1. */
export function usageFraction({ creditsTotal, creditsUsed }) {
  if (!creditsTotal) return 0;
  return Math.min(1, Math.max(0, creditsUsed / creditsTotal));
}

/** 'ok' | 'low' | 'empty' — drives the meter colour and the warning copy. */
export function usageLevel(usage) {
  if (usage.creditsRemaining <= 0) return 'empty';
  if (usage.creditsRemaining / usage.creditsTotal <= AI_USAGE_LOW_THRESHOLD) return 'low';
  return 'ok';
}

/**
 * GET /api/v1/admin/ai-usage  (admin only, Bearer access token)
 *
 * Backend contract — success envelope `{ success: true, data }` with:
 *   data.usage = {
 *     creditsTotal: int >= 0,      // allowance for the current period
 *     creditsUsed: int >= 0,       // credits spent so far this period
 *     periodStart, periodEnd: ISO-8601 UTC strings with milliseconds (…T00:00:00.000Z)
 *     recent: [{ id: string, feature: string, credits: int >= 0, createdAt: ISO }],  // newest first
 *     byFeature?: [{ feature: string, credits: int >= 0, requests: int >= 0 }],     // optional
 *     daily?: [{ date: 'YYYY-MM-DD' (UTC), credits: int >= 0 }]                      // optional; days with no usage may be omitted
 *   }
 * `creditsRemaining` is not sent; the client derives it. The backend should
 * record credits server-side when an AI request runs — the admin app only reads.
 * Errors use the standard `{ success: false, error: { code, message } }` envelope.
 */
export function getAiUsage(request = api.get) {
  return request('/admin/ai-usage').then(validateAiUsageResponse);
}
