'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const { INDEX_SETS, provision, runCommand } = require('../scripts/provision-dev-mfa-indexes');

function fakeCollections(seed = {}) {
  const calls = [];
  const store = Object.fromEntries(INDEX_SETS.map(({ collectionName }) => [collectionName, [...(seed[collectionName] || [])]]));
  const collections = Object.fromEntries(INDEX_SETS.map(({ collectionName }) => [collectionName, {
    listIndexes: () => ({ toArray: async () => store[collectionName] }),
    createIndex: async (key, options) => {
      calls.push({ collectionName, key, options });
      store[collectionName].push({ key, name: options.name, ...(options.unique ? { unique: true } : {}),
        ...(options.sparse ? { sparse: true } : {}),
        ...(options.expireAfterSeconds !== undefined ? { expireAfterSeconds: options.expireAfterSeconds } : {}),
        collation: options.collation });
    },
  }]));
  return { collections, calls, store };
}
const silent = { log() {} };

test('dry-run reports the four missing indexes and writes nothing', async () => {
  const { collections, calls } = fakeCollections();
  const out = await provision({ collections, apply: false, logger: silent });
  assert.equal(out.mode, 'dry-run');
  assert.deepEqual(out.reports.flatMap((r) => r.missing).sort(),
    ['mfa_challenge_expiry_ttl', 'mfa_rate_limit_expiry_ttl', 'mfa_security_event_user_time', 'uniq_mfa_session_challenge']);
  assert.equal(calls.length, 0);
});

test('apply creates exactly the four named indexes with the required options, then is a no-op', async () => {
  const { collections, calls } = fakeCollections();
  await provision({ collections, apply: true, logger: silent });
  assert.equal(calls.length, 4);
  const byName = Object.fromEntries(calls.map((c) => [c.options.name, c]));
  assert.deepEqual(byName.mfa_challenge_expiry_ttl.key, { expiresAt: 1 });
  assert.equal(byName.mfa_challenge_expiry_ttl.options.expireAfterSeconds, 0);
  assert.equal(byName.mfa_rate_limit_expiry_ttl.options.expireAfterSeconds, 0);
  assert.deepEqual(byName.mfa_security_event_user_time.key, { userId: 1, createdAt: -1, _id: -1 });
  assert.equal(byName.mfa_security_event_user_time.options.expireAfterSeconds, undefined);
  assert.deepEqual(byName.uniq_mfa_session_challenge.key, { mfaChallengeId: 1 });
  assert.equal(byName.uniq_mfa_session_challenge.options.unique, true);
  assert.equal(byName.uniq_mfa_session_challenge.options.sparse, true);
  for (const call of calls) assert.deepEqual(call.options.collation, { locale: 'simple' });
  const again = await provision({ collections, apply: true, logger: silent });
  assert.equal(calls.length, 4, 'a second run creates nothing');
  assert.deepEqual(again.reports.flatMap((r) => r.created), []);
});

test('a same-name index with different options is drift and is never repaired', async () => {
  const { collections, calls } = fakeCollections({ mfachallenges: [{ name: 'mfa_challenge_expiry_ttl', key: { expiresAt: 1 }, expireAfterSeconds: 60 }] });
  await assert.rejects(provision({ collections, apply: true, logger: silent }), /drift/i);
  assert.equal(calls.length, 0);
});

test('the command refuses every database except the approved development target', async () => {
  const refuse = (env, argv = []) => assert.rejects(runCommand({ argv, loadEnvironment: () => env,
    connect: async () => assert.fail('must not connect'), logger: silent }), /Refusing/);
  await refuse({ nodeEnv: 'development', mongodbUri: 'mongodb+srv://u:p@cluster0.9bnfcnk.mongodb.net/wecooked-prod?x=1' });
  await refuse({ nodeEnv: 'development', mongodbUri: 'mongodb+srv://u:p@other.example.net/wecooked-dev' });
  await refuse({ nodeEnv: 'production', mongodbUri: 'mongodb+srv://u:p@cluster0.9bnfcnk.mongodb.net/wecooked-dev' });
  await assert.rejects(runCommand({ argv: ['--apply'], loadEnvironment: () => ({ nodeEnv: 'development',
    mongodbUri: 'mongodb+srv://u:p@cluster0.9bnfcnk.mongodb.net/wecooked-dev' }), connect: async () => assert.fail('no'), logger: silent }),
  /typed target confirmation/);
});
