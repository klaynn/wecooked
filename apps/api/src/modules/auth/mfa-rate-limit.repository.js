'use strict';

const { createHmac } = require('node:crypto');
const ipaddr = require('ipaddr.js');
const Bucket = require('./mfa-rate-limit.model');
const { LIMITS, WINDOW_MS } = Bucket;

function storeError(code = 'MFA_SECURITY_STORE_UNAVAILABLE') {
  return Object.assign(new Error(code), { code, statusCode: code === 'MFA_RATE_LIMITED' ? 429 : 503,
    ...(code === 'MFA_RATE_LIMITED' ? { retryAfterSeconds: 900 } : {}) });
}

function bucketPlan({ scope, subject, nowMs, key, keyVersion }) {
  if (!Object.hasOwn(LIMITS, scope) || typeof subject !== 'string' || subject.length > 64
    || !Number.isSafeInteger(nowMs) || nowMs < WINDOW_MS
    || !Buffer.isBuffer(key) || key.length !== 32 || typeof keyVersion !== 'string'
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(keyVersion)) {
    throw storeError();
  }
  let normalized;
  if (scope.endsWith('-account')) {
    if (!/^[a-f0-9]{24}$/.test(subject)) throw storeError();
    normalized = subject;
  } else {
    try {
      if (subject.includes('%')) throw new Error('Unsupported address zone.');
      normalized = ipaddr.process(subject).toString();
    } catch (_) { throw storeError(); }
  }
  const currentStart = Math.floor(nowMs / WINDOW_MS) * WINDOW_MS;
  const records = [currentStart - WINDOW_MS, currentStart].map((start) => ({
    _id: createHmac('sha256', key).update(JSON.stringify([
      'wecooked-mfa-rate', keyVersion, scope, start, normalized,
    ])).digest('hex'),
    scope, windowStart: new Date(start), windowEnd: new Date(start + WINDOW_MS),
    // Retain a full next window so a 15-minute cooldown cannot be bypassed
    // merely by crossing the original counter window's UTC boundary.
    expiresAt: new Date(start + 2 * WINDOW_MS), count: 0, blockedUntil: null,
  }));
  return { previous: records[0], current: records[1], limit: LIMITS[scope] };
}

function noCooldown() {
  return { $or: [{ $eq: ['$blockedUntil', null] }, { $lte: ['$blockedUntil', '$$NOW'] }] };
}

function createRepository(model = Bucket) {
  return {
    async reserveLimit(input, { session }) {
      if (!session || typeof session.inTransaction !== 'function' || session.inTransaction() !== true) {
        throw storeError();
      }
      const { previous, current, limit } = bucketPlan(input);
      let currentBefore;
      // Upserts and both fencing writes belong to the caller's transaction.
      // A concurrent prior-window writer must conflict with this transaction,
      // rather than publish a cooldown after a read-only prior-window check.
      for (const record of [previous, current]) {
        const ensured = await model.findOneAndUpdate({ _id: record._id }, {
          $setOnInsert: record, $inc: { revision: 1 },
        }, { session, upsert: true, setDefaultsOnInsert: false, returnDocument: 'after' }).lean();
        if (record === current) currentBefore = ensured;
      }
      const prior = await model.updateOne({ _id: previous._id, $expr: noCooldown() },
        { $inc: { revision: 1 } }, { session });
      if (prior.matchedCount !== 1) throw storeError('MFA_RATE_LIMITED');

      const result = await model.findOneAndUpdate({ _id: current._id,
        $expr: { $and: [noCooldown(), { $lt: ['$count', limit] },
          { $gte: ['$$NOW', current.windowStart] }, { $lt: ['$$NOW', current.windowEnd] }] },
      }, [
        { $set: { count: { $add: ['$count', 1] }, revision: { $add: ['$revision', 1] } } },
        { $set: { blockedUntil: { $cond: [{ $gte: ['$count', limit] },
          { $add: ['$$NOW', WINDOW_MS] }, '$blockedUntil'] } } },
      ], { session, updatePipeline: true, returnDocument: 'after' }).lean();
      if (!result) {
        // Crossing a UTC window while awaiting the database is not quota
        // exhaustion. Fail closed as unavailable so a fresh request can use
        // fresh trusted time, without inventing a 15-minute user cooldown.
        throw storeError(currentBefore?.count >= limit ? 'MFA_RATE_LIMITED' : 'MFA_SECURITY_STORE_UNAVAILABLE');
      }
      return { scope: input.scope, remaining: Math.max(0, limit - result.count), windowEnd: current.windowEnd };
    },
  };
}

// All account and IP reservations for one action must compose with the final
// challenge/proof decision in the same transaction. Commit rejected-proof
// counters; abort on store/transaction uncertainty. No process-local fallback.
// Key versions must remain stable across all instances throughout the active
// counter/cooldown interval; rotation requires an approved overlap/drain plan.
module.exports = { createRepository, bucketPlan, ...createRepository() };
