'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Bucket = require('../src/modules/auth/mfa-rate-limit.model');
const { createRepository, bucketPlan } = require('../src/modules/auth/mfa-rate-limit.repository');
const input = { scope: 'verification-account', subject: '507f1f77bcf86cd799439011',
  nowMs: Date.parse('2026-10-18T00:14:59.000Z'), key: Buffer.alloc(32, 31), keyVersion: 'test-rate-v1' };
class TestSession { inTransaction() { return true; } }
const session = new TestSession();

test('rate bucket IDs are private, stable within a window and scoped across identities/limits/versions', () => {
  const plan = bucketPlan(input);
  assert.match(plan.current._id, /^[a-f0-9]{64}$/);
  assert.equal(plan.current._id, bucketPlan({ ...input, nowMs: input.nowMs - 1000 }).current._id);
  assert.equal(plan.current._id, bucketPlan({ ...input, nowMs: input.nowMs + 1000 }).previous._id);
  for (const change of [{ subject: '507f1f77bcf86cd799439012' }, { scope: 'challenge-account' },
    { keyVersion: 'test-rate-v2' }, { key: Buffer.alloc(32, 32) }]) {
    assert.notEqual(plan.current._id, bucketPlan({ ...input, ...change }).current._id);
  }
  assert.ok(!JSON.stringify(plan).includes(input.subject));
  assert.equal(+plan.current.expiresAt, +plan.current.windowStart + 1_800_000);
  assert.equal(plan.limit, 20);
});

test('IP canonicalization prevents equivalent IPv4/mapped-IPv6 address bucket bypass', () => {
  const first = bucketPlan({ ...input, scope: 'challenge-ip', subject: '127.0.0.1' });
  const second = bucketPlan({ ...input, scope: 'challenge-ip', subject: '::ffff:127.0.0.1' });
  assert.equal(first.current._id, second.current._id);
  assert.equal(first.limit, 30);
  assert.equal(bucketPlan({ ...input, scope: 'verification-ip', subject: '127.0.0.1' }).limit, 60);
});

test('only the fixed policy windows and retained cooldown are valid persisted buckets', async () => {
  const plan = bucketPlan(input);
  await new Bucket({ ...plan.current, revision: 1 }).validate();
  for (const changed of [{ count: 21 }, { windowStart: new Date(+plan.current.windowStart + 1) },
    { expiresAt: plan.current.windowEnd }, { blockedUntil: new Date(+plan.current.expiresAt + 1) }]) {
    await assert.rejects(new Bucket({ ...plan.current, revision: 1, ...changed }).validate());
  }
  assert.equal(Bucket.schema.options.autoCreate, false);
  assert.equal(Bucket.schema.options.autoIndex, false);
  assert.deepEqual(Bucket.schema.indexes(), [[{ expiresAt: 1 }, { name: 'mfa_rate_limit_expiry_ttl', expireAfterSeconds: 0 }]]);
  assert.throws(() => new Bucket({ ...plan.current, revision: 1, rawIp: '127.0.0.1' }), /not in schema/);
});

test('unsafe identifiers, missing keys and missing transactions fail before model access', async () => {
  let touched = 0;
  const repo = createRepository(new Proxy({}, { get() { touched++; throw new Error('model access forbidden'); } }));
  for (const changed of [{ key: undefined }, { subject: { $ne: null } }, { scope: '__proto__' },
    { nowMs: NaN }, { keyVersion: '' }, { scope: 'challenge-ip', subject: 'fe80::1%eth0' },
    { scope: 'challenge-ip', subject: 'untrusted-forwarded-header' }]) {
    await assert.rejects(repo.reserveLimit({ ...input, ...changed }, { session }), /MFA_SECURITY_STORE_UNAVAILABLE/);
  }
  await assert.rejects(repo.reserveLimit(input, { session: { inTransaction: () => false } }), /MFA_SECURITY_STORE_UNAVAILABLE/);
  assert.equal(touched, 0);
});

function fakeModel({ priorMatched = 1, currentResult = { count: 20 }, existingCount = 0 } = {}) {
  const writes = [];
  return { writes,
    findOneAndUpdate(filter, update, options) {
      writes.push({ filter, update, options });
      return { lean: async () => Array.isArray(update) ? currentResult : { count: existingCount } };
    },
    async updateOne(filter, update, options) {
      writes.push({ filter, update, options });
      return { matchedCount: priorMatched };
    },
  };
}

test('reservation fences the prior cooldown and bounds final conditional increment using database time', async () => {
  const model = fakeModel();
  const result = await createRepository(model).reserveLimit(input, { session });
  assert.equal(result.remaining, 0);
  assert.equal(model.writes.length, 4);
  assert.ok(model.writes.every((write) => write.options.session === session));
  const plan = bucketPlan(input);
  assert.equal(model.writes[2].filter._id, plan.previous._id);
  assert.deepEqual(model.writes[2].update, { $inc: { revision: 1 } });
  assert.deepEqual(model.writes[2].filter.$expr, { $or: [{ $eq: ['$blockedUntil', null] }, { $lte: ['$blockedUntil', '$$NOW'] }] });
  const current = model.writes[3];
  assert.equal(current.filter._id, plan.current._id);
  assert.equal(current.options.updatePipeline, true);
  assert.deepEqual(current.filter.$expr.$and.slice(1), [
    { $lt: ['$count', 20] }, { $gte: ['$$NOW', plan.current.windowStart] }, { $lt: ['$$NOW', plan.current.windowEnd] },
  ]);
  assert.deepEqual(current.update[1].$set.blockedUntil,
    { $cond: [{ $gte: ['$count', 20] }, { $add: ['$$NOW', 900_000] }, '$blockedUntil'] });
});

test('prior-window cooldown blocks current increment; final exhaustion also fails closed', async () => {
  const prior = fakeModel({ priorMatched: 0 });
  await assert.rejects(createRepository(prior).reserveLimit(input, { session }),
    (error) => error.code === 'MFA_RATE_LIMITED' && error.statusCode === 429 && error.retryAfterSeconds === 900);
  assert.equal(prior.writes.length, 3);
  const exhausted = fakeModel({ currentResult: null, existingCount: 20 });
  await assert.rejects(createRepository(exhausted).reserveLimit(input, { session }), /MFA_RATE_LIMITED/);
  assert.equal(exhausted.writes.length, 4);
  const expiredWindow = fakeModel({ currentResult: null });
  await assert.rejects(createRepository(expiredWindow).reserveLimit(input, { session }),
    (error) => error.code === 'MFA_SECURITY_STORE_UNAVAILABLE' && error.statusCode === 503);
  const store = createRepository({ findOneAndUpdate() { throw new Error('offline store unavailable'); } });
  await assert.rejects(store.reserveLimit(input, { session }), /offline store unavailable/);
});

test('actual Mongoose constructs/casts rate writes without database execution', async () => {
  const queries = [];
  const model = {
    findOneAndUpdate(filter, update, options) {
      const query = Bucket.findOneAndUpdate(filter, update, options).lean();
      query.cast(Bucket);
      queries.push(query);
      return { lean: async () => Array.isArray(update) ? { count: 1 } : {} };
    },
    async updateOne(filter, update, options) {
      const query = Bucket.updateOne(filter, update, options);
      query.cast(Bucket);
      queries.push(query);
      return { matchedCount: 1 };
    },
  };
  const result = await createRepository(model).reserveLimit(input, { session });
  assert.equal(result.remaining, 19);
  assert.equal(queries.length, 4);
  assert.equal(queries[3].mongooseOptions().updatePipeline, true);
  assert.ok(queries.every((query) => query.getOptions().session === session));
});
