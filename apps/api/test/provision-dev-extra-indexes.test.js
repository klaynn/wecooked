const test = require('node:test');
const assert = require('node:assert/strict');

const { INDEX_SETS, runCommand } = require('../scripts/provision-dev-extra-indexes');

test('the provisioner defines exactly the four approved collections and five indexes', () => {
  assert.deepEqual(INDEX_SETS.map((set) => set.collectionName), ['substitutionlookupmisses', 'cookhistories', 'communityposts', 'sessions']);
  assert.deepEqual(INDEX_SETS.flatMap((set) => set.indexes.map((i) => i.name)), [
    'substitution_lookup_miss_ingredient_day', 'substitution_lookup_miss_ttl',
    'cook_history_user_recipe_completed', 'community_post_recipe_created', 'session_previous_refresh_hash',
  ]);
  const unique = INDEX_SETS.flatMap((set) => set.indexes).filter((i) => i.unique).map((i) => i.name);
  assert.deepEqual(unique, ['substitution_lookup_miss_ingredient_day']);
});

test('apply needs the typed confirmation and a non-development target is refused before any connection', async () => {
  let connected = false;
  const connect = async () => { connected = true; };
  await assert.rejects(() => runCommand({ argv: ['--apply'], connect }), /typed target confirmation/);
  await assert.rejects(
    () => runCommand({
      argv: [], connect,
      loadEnvironment: () => ({ nodeEnv: 'production', mongodbUri: 'mongodb+srv://u:p@x.9bnfcnk.mongodb.net/wecooked-production' }),
    }),
    /NODE_ENV must be development/
  );
  await assert.rejects(
    () => runCommand({
      argv: [], connect,
      loadEnvironment: () => ({ nodeEnv: 'development', mongodbUri: 'mongodb+srv://u:p@x.9bnfcnk.mongodb.net/wecooked-production' }),
    }),
    /database must be exactly wecooked-dev/
  );
  assert.equal(connected, false);
});
