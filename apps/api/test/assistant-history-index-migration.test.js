const test = require('node:test');
const assert = require('node:assert/strict');
const migration = require('../scripts/migrate-assistant-history-indexes');
const required = require('../src/config/required-indexes');
const Conversation = require('../src/modules/assistant/assistant-conversation.model');
const Message = require('../src/modules/assistant/assistant-message.model');
const Request = require('../src/modules/assistant/assistant-request.model');

const silent = { log() {} };
function fakeCollection(defaultCollation = { locale: 'en', strength: 2 }) {
  const indexes = []; const calls = [];
  return { indexes, calls,
    listIndexes() { return { toArray: async () => indexes.map((i) => ({ ...i })) }; },
    async createIndex(key, options) {
      calls.push({ key, options });
      indexes.push({ key, ...options, collation: options.collation ?? defaultCollation });
      return options.name;
    } };
}
const makeCollections = () => ({ assistantconversations: fakeCollection(),
  assistantmessages: fakeCollection(), assistantrequests: fakeCollection() });
const writes = (c) => Object.values(c).reduce((n, x) => n + x.calls.length, 0);

test('index sets target the real model collections and cover all seven required indexes', () => {
  assert.deepEqual(migration.INDEX_SETS.map((s) => s.collectionName),
    [Conversation, Message, Request].map((m) => m.collection.collectionName));
  assert.equal(migration.INDEX_SETS.reduce((n, s) => n + s.indexes.length, 0), 7);
});

test('required definitions equal the Mongoose schema indexes (keys, uniqueness, TTL)', () => {
  const pairs = [[Conversation, required.ASSISTANT_CONVERSATION_REQUIRED_INDEXES],
    [Message, required.ASSISTANT_MESSAGE_REQUIRED_INDEXES], [Request, required.ASSISTANT_REQUEST_REQUIRED_INDEXES]];
  for (const [model, specs] of pairs) {
    const declared = model.schema.indexes();
    assert.equal(declared.length, specs.length);
    for (const spec of specs) {
      const match = declared.find(([key]) => JSON.stringify(Object.entries(key)) === JSON.stringify(spec.key));
      assert.ok(match, spec.name);
      assert.equal(match[1].unique === true, spec.unique);
      assert.equal(match[1].expireAfterSeconds ?? null, spec.expireAfterSeconds);
    }
  }
});

test('dry-run writes nothing; apply creates all seven with explicit simple collation and is idempotent', async () => {
  const collections = makeCollections();
  const dry = await migration.provisionAssistantIndexes({ collections, logger: silent });
  assert.equal(writes(collections), 0);
  assert.equal(dry.reports.reduce((n, r) => n + r.missing.length, 0), 7);
  await migration.provisionAssistantIndexes({ collections, apply: true, logger: silent });
  assert.equal(writes(collections), 7);
  for (const c of Object.values(collections)) for (const call of c.calls) {
    assert.deepEqual(call.options.collation, { locale: 'simple' });
  }
  const again = await migration.provisionAssistantIndexes({ collections, apply: true, logger: silent });
  assert.equal(writes(collections), 7);
  assert.equal(again.reports.every((r) => r.missing.length === 0 && r.created.length === 0), true);
});

test('hidden, locale, mismatched or conflicting indexes fail before any write, even in a later collection', async () => {
  const drifts = [{ hidden: true }, { collation: { locale: 'en' } }, { unique: false }, { expireAfterSeconds: 60 }];
  for (const drift of drifts) {
    const collections = makeCollections();
    await migration.provisionAssistantIndexes({ collections, apply: true, logger: silent });
    const before = writes(collections);
    // A fresh first collection would need writes, but drift later must block them.
    collections.assistantconversations.indexes.length = 0;
    collections.assistantconversations.calls.length = 0;
    collections.assistantrequests.indexes[0] = { ...collections.assistantrequests.indexes[0], ...drift };
    await assert.rejects(migration.provisionAssistantIndexes({ collections, apply: true, logger: silent }), /drift/);
    assert.equal(collections.assistantconversations.calls.length, 0);
    assert.ok(before === 7);
  }
  const collections = makeCollections();
  collections.assistantmessages.indexes.push({ name: 'other', key: { userId: 1, conversationId: 1, sequence: 1 }, collation: { locale: 'en' } });
  await assert.rejects(migration.provisionAssistantIndexes({ collections, apply: true, logger: silent }), /drift/);
  assert.equal(writes(collections), 0);
});

test('arguments require an explicit environment and database; unknown flags are rejected', () => {
  assert.deepEqual(migration.parseArgs(['--environment=test', '--database=x']), { environment: 'test', database: 'x', apply: false });
  for (const bad of [[], ['--environment=test'], ['--database=x'], ['--environment=staging', '--database=x'],
    ['--environment=test', '--database=x', '--force'], ['--environment=test', '--environment=test', '--database=x']]) {
    assert.throws(() => migration.parseArgs(bad), /Usage/);
  }
});

test('command refuses environment or database mismatches before touching collections', async () => {
  const base = { loadEnvironment: () => ({ nodeEnv: 'test', mongodbUri: 'x' }), connect: async () => {},
    disconnect: async () => {}, logger: silent };
  await assert.rejects(migration.runCommand({ ...base, argv: ['--environment=development', '--database=d'],
    connection: () => ({ name: 'd' }) }), /environment mismatch/);
  await assert.rejects(migration.runCommand({ ...base, argv: ['--environment=test', '--database=d'],
    connection: () => ({ name: 'other' }) }), /database mismatch/);
});
