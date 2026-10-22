process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseArgs, assertTargetAllowed, toCreateSpec, planCollection, planAll,
} = require('../scripts/provision-staging-indexes');

const idIndex = { v: 2, key: { _id: 1 }, name: '_id_' };
const textIndex = {
  v: 2, key: { _fts: 'text', _ftsx: 1 }, name: 'recipe_title_description_text_v1',
  weights: { title: 10, description: 3 }, default_language: 'english',
  language_override: 'language', textIndexVersion: 3,
};
const uniqueIndex = { v: 2, key: { userId: 1, recipeId: 1 }, name: 'u_r', unique: true };
const ttlIndex = { v: 2, key: { expiresAt: 1 }, name: 'exp', expireAfterSeconds: 0 };
const partialIndex = {
  v: 2, key: { token: 1 }, name: 'tok', unique: true, partialFilterExpression: { token: { $exists: true } },
};

test('parseArgs: dry-run by default and rejects unknown or duplicate flags', () => {
  assert.deepEqual(parseArgs([]), { apply: false, confirmTarget: null });
  assert.deepEqual(parseArgs(['--apply', '--confirm-target=x']), { apply: true, confirmTarget: 'x' });
  assert.throws(() => parseArgs(['--drop']), /Unknown argument/);
  assert.throws(() => parseArgs(['--confirm-target=a', '--confirm-target=b']), /only once/);
});

test('assertTargetAllowed refuses protected, identical and unconfirmed targets', () => {
  const ok = { sourceName: 'wecooked-dev', targetName: 'wecooked-staging', apply: false, confirmTarget: null };
  assert.doesNotThrow(() => assertTargetAllowed(ok));
  assert.throws(() => assertTargetAllowed({ ...ok, targetName: 'wecooked-dev' }), /protected/);
  assert.throws(() => assertTargetAllowed({ ...ok, targetName: 'wecooked-production' }), /protected/);
  assert.throws(() => assertTargetAllowed({ ...ok, sourceName: 'wecooked-staging' }), /same database/);
  assert.throws(() => assertTargetAllowed({ ...ok, targetName: '' }), /name a database/);
  assert.throws(() => assertTargetAllowed({ ...ok, apply: true }), /--confirm-target=wecooked-staging/);
  assert.throws(() => assertTargetAllowed({ ...ok, apply: true, confirmTarget: 'wecooked-dev' }), /--confirm-target=wecooked-staging/);
  assert.doesNotThrow(() => assertTargetAllowed({ ...ok, apply: true, confirmTarget: 'wecooked-staging' }));
});

test('toCreateSpec keeps options and rebuilds a text index key from its weights', () => {
  assert.deepEqual(toCreateSpec(textIndex), {
    name: 'recipe_title_description_text_v1',
    key: { title: 'text', description: 'text' },
    weights: { title: 10, description: 3 },
    default_language: 'english', language_override: 'language', textIndexVersion: 3,
  });
  assert.deepEqual(toCreateSpec(ttlIndex), { name: 'exp', key: { expiresAt: 1 }, expireAfterSeconds: 0 });
  assert.deepEqual(toCreateSpec(partialIndex), {
    name: 'tok', key: { token: 1 }, unique: true, partialFilterExpression: { token: { $exists: true } },
  });
  assert.equal('v' in toCreateSpec(uniqueIndex), false);
  assert.throws(() => toCreateSpec({ ...textIndex, key: { a: 1, _fts: 'text', _ftsx: 1 } }), /Compound text/);
});

test('planCollection: creates missing, recognises identical, flags drift, ignores _id_', () => {
  const plan = planCollection(
    [idIndex, textIndex, uniqueIndex, ttlIndex],
    [idIndex, { ...uniqueIndex }, { ...ttlIndex, expireAfterSeconds: 60 }]
  );
  assert.deepEqual(plan.create.map((i) => i.name), ['recipe_title_description_text_v1']);
  assert.deepEqual(plan.present, ['u_r']);
  assert.deepEqual(plan.drifted, ['exp']);
});

test('planAll reports blockers for drift and handles a missing target collection', () => {
  const plan = planAll(
    { recipes: [idIndex, textIndex], favorites: [idIndex, uniqueIndex] },
    { favorites: [idIndex, { ...uniqueIndex, unique: false }] }
  );
  assert.deepEqual(plan.reports.map((r) => r.collectionName), ['favorites', 'recipes']);
  assert.equal(plan.reports[1].create.length, 1);
  assert.equal(plan.blockers.length, 1);
  assert.match(plan.blockers[0], /favorites\.u_r/);
});
