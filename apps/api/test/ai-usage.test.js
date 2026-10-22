process.env.NODE_ENV = 'test';
process.env.PORT = '4069';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { monthPeriod, recordUsage, getUsage, costCredits, CREDITS_PER_USD, RECENT_LIMIT } = require('../src/modules/ai-usage/ai-usage.service');
const { createAssistantService } = require('../src/modules/assistant/assistant.service');

test('the allowance period is the UTC calendar month', () => {
  const { start, end } = monthPeriod(new Date('2026-12-31T23:59:59.999Z'));
  assert.equal(start.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(end.toISOString(), '2027-01-01T00:00:00.000Z');
});

test('getUsage shapes the response the admin client validates', async () => {
  const seen = [];
  const rows = [{ _id: 'b', feature: 'Cooking assistant', credits: 1, createdAt: new Date('2026-10-21T08:00:00.000Z') }];
  const model = {
    aggregate: async (pipeline) => {
      seen.push(pipeline);
      const group = pipeline[1].$group;
      if (group._id === null) return [{ credits: 7, inputTokens: 900, outputTokens: 120 }];
      if (group._id === '$feature') return [{ _id: 'Cooking assistant', credits: 5, requests: 5 }, { _id: 'Assistant scope check', credits: 2, requests: 2 }];
      return [{ _id: '2026-10-20', credits: 3 }, { _id: '2026-10-21', credits: 4 }];
    },
    find: () => ({ sort: () => ({ limit: (n) => ({ lean: async () => { assert.equal(n, RECENT_LIMIT); return rows; } }) }) }),
  };
  const data = await getUsage({ sessionId: 's' }, {
    model, now: () => new Date('2026-10-22T10:00:00.000Z'), monthlyBudgetUsd: 0.005, assertAdmin: async () => {},
  });
  assert.deepEqual(data.usage, {
    creditsTotal: 50,
    creditsPerUsd: CREDITS_PER_USD,
    tokens: { input: 900, output: 120 },
    creditsUsed: 7,
    periodStart: '2026-10-01T00:00:00.000Z',
    periodEnd: '2026-11-01T00:00:00.000Z',
    recent: [{ id: 'b', feature: 'Cooking assistant', credits: 1, createdAt: '2026-10-21T08:00:00.000Z' }],
    byFeature: [
      { feature: 'Cooking assistant', credits: 5, requests: 5 },
      { feature: 'Assistant scope check', credits: 2, requests: 2 },
    ],
    daily: [{ date: '2026-10-20', credits: 3 }, { date: '2026-10-21', credits: 4 }],
  });
  assert.equal(seen.length, 3);
});

test('getUsage reports an empty month as zero credits used', async () => {
  const model = { aggregate: async () => [], find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }) };
  const { usage } = await getUsage({}, { model, now: () => new Date('2026-10-01T00:00:00.000Z'), monthlyBudgetUsd: 0.001, assertAdmin: async () => {} });
  assert.equal(usage.creditsUsed, 0);
  assert.deepEqual(usage.recent, []);
});

test('getUsage refuses before reading when the caller is not a current admin', async () => {
  let reads = 0;
  const model = { aggregate: async () => { reads += 1; return []; }, find: () => { reads += 1; } };
  await assert.rejects(
    () => getUsage({}, { model, assertAdmin: async () => { throw new Error('denied'); } }),
    /denied/
  );
  assert.equal(reads, 0);
});

test('cost is computed from real token counts at the configured per-million prices', () => {
  const prices = { inputUsdPerMTok: 0.4, outputUsdPerMTok: 1.6 };
  // 10,000 in + 2,000 out = $0.004 + $0.0032 = $0.0072 = 72 units of $0.0001.
  assert.equal(costCredits({ inputTokens: 10000, outputTokens: 2000 }, prices), 72);
  assert.equal(costCredits({ inputTokens: 1, outputTokens: 0 }, prices), 1, 'a real request never rounds to free');
  assert.equal(costCredits({ inputTokens: 0, outputTokens: 0 }, prices), 0);
});

test('recordUsage stores the feature, tokens, cost and time only', async () => {
  const created = [];
  await recordUsage({ feature: 'Cooking assistant', inputTokens: 10000, outputTokens: 2000 }, {
    model: { create: async (row) => created.push(row) }, now: () => 1000,
    prices: { inputUsdPerMTok: 0.4, outputUsdPerMTok: 1.6 },
  });
  assert.deepEqual(created, [{
    feature: 'Cooking assistant', credits: 72, inputTokens: 10000, outputTokens: 2000, createdAt: new Date(1000),
  }]);
});

test('the assistant reports tokens for each provider call and survives bookkeeping failure', async () => {
  const spent = [];
  const chat = createAssistantService({
    getConfig: () => ({ apiKey: 'k', model: 'm' }),
    requestReply: async (request) => { request.onUsage({ inputTokens: 10, outputTokens: 5 }); return request.instructions ? 'ON' : 'a reply'; },
    log: () => {},
    recordUsage: async (entry) => { spent.push(entry.feature); },
  });
  assert.equal(await chat([{ role: 'user', content: 'how long do I boil an egg' }]), 'a reply');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(spent, ['Assistant scope check', 'Cooking assistant']);

  const failing = createAssistantService({
    getConfig: () => ({ apiKey: 'k', model: 'm' }),
    requestReply: async (request) => { request.onUsage({ inputTokens: 10, outputTokens: 5 }); return request.instructions ? 'ON' : 'a reply'; },
    log: () => {},
    recordUsage: async () => { throw new Error('mongo down'); },
  });
  assert.equal(await failing([{ role: 'user', content: 'how long do I boil an egg' }]), 'a reply');
});

test('the route is mounted, admin-gated and rejects unauthenticated callers', async () => {
  const request = require('supertest');
  const { createApp } = require('../src/app');
  const app = createApp();
  const anonymous = await request(app).get('/api/v1/admin/ai-usage');
  assert.equal(anonymous.status, 401);
});

test('the assistant reports usage to the registered listener', async () => {
  const assistant = require('../src/modules/assistant/assistant.service');
  const heard = [];
  assistant.setUsageListener((entry) => heard.push(entry));
  const chat = createAssistantService({
    getConfig: () => ({ apiKey: 'k', model: 'm' }),
    requestReply: async (request) => { request.onUsage({ inputTokens: 10, outputTokens: 5 }); return request.instructions ? 'ON' : 'reply'; },
    log: () => {},
  });
  await chat([{ role: 'user', content: 'how long do I boil an egg' }]);
  await new Promise((resolve) => setImmediate(resolve));
  assistant.setUsageListener(null);
  assert.deepEqual(heard.map((entry) => entry.feature), ['Assistant scope check', 'Cooking assistant']);
});

test('the OpenAI provider reports the token usage OpenAI returns', async () => {
  const { createOpenAiProvider } = require('../src/modules/assistant/openai.provider');
  const reported = [];
  const provider = createOpenAiProvider({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'hi' }] }],
        usage: { input_tokens: 123, output_tokens: 45 },
      }),
    }),
  });
  const reply = await provider({ apiKey: 'k', model: 'm', messages: [{ role: 'user', content: 'x' }], onUsage: (u) => reported.push(u) });
  assert.equal(reply, 'hi');
  assert.deepEqual(reported, [{ inputTokens: 123, outputTokens: 45 }]);
});
