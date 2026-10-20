'use strict';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { attachNames } = require('../src/modules/audit/audit.labels');

const hex = (n) => String(n).padStart(24, '0');
const record = (over) => ({ id: hex(900), eventType: 'x.y', actorUserId: hex(1), targetType: null, targetId: null, ...over });
function fakeModels(t, tables) {
  t.mock.method(mongoose, 'model', (name) => ({
    find: (filter) => ({ select: () => ({ lean: async () => {
      const wanted = filter._id.$in.map(String);
      return tables[name].filter((row) => wanted.includes(String(row._id)));
    } }) }),
  }));
}

test('attachNames resolves actor, user, recipe, ingredient, substitution and applicant names', async (t) => {
  fakeModels(t, {
    User: [{ _id: hex(1), name: 'Maria Admin' }, { _id: hex(2), name: 'Juan Cruz' }],
    Recipe: [{ _id: hex(10), title: 'Chicken Adobo' }],
    Ingredient: [{ _id: hex(20), name: 'Soy sauce' }, { _id: hex(21), name: 'Salt' }],
    Substitution: [{ _id: hex(30), sourceIngredientId: hex(20), substituteIngredientId: hex(21) }],
    ModeratorApplication: [{ _id: hex(40), userId: hex(2) }],
  });
  const out = await attachNames([
    record({ targetType: 'user', targetId: hex(2) }),
    record({ targetType: 'recipe', targetId: hex(10) }),
    record({ targetType: 'ingredient', targetId: hex(20) }),
    record({ targetType: 'substitution', targetId: hex(30) }),
    record({ targetType: 'moderator_application', targetId: hex(40) }),
    record({ targetType: 'session', targetId: hex(50), actorUserId: hex(99) }),
  ]);
  assert.deepEqual(out.map((row) => row.targetName),
    ['Juan Cruz', 'Chicken Adobo', 'Soy sauce', 'Soy sauce → Salt', 'Juan Cruz', null]);
  assert.deepEqual(out.map((row) => row.actorName), ['Maria Admin', 'Maria Admin', 'Maria Admin', 'Maria Admin', 'Maria Admin', null]);
});

test('attachNames never fails the read: lookup errors give null names and keep every field', async (t) => {
  t.mock.method(mongoose, 'model', () => { throw new Error('database down'); });
  const rows = [record({ targetType: 'recipe', targetId: hex(10) })];
  const out = await attachNames(rows);
  assert.equal(out[0].actorName, null); assert.equal(out[0].targetName, null);
  assert.equal(out[0].targetId, hex(10)); assert.equal(out[0].eventType, 'x.y');
});
