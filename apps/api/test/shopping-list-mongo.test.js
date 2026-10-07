const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const ShoppingList = require('../src/modules/shopping-lists/shopping-list.model');
const shoppingListRepository = require('../src/modules/shopping-lists/shopping-list.repository');
const shoppingListService = require('../src/modules/shopping-lists/shopping-list.service');
const ingredientService = require('../src/modules/ingredients/ingredient.service');

const MONGO_URI = process.env.SHOPPING_LIST_MONGO_URI;

function ids() {
  return {
    userId: new mongoose.Types.ObjectId(),
    ingredientId: new mongoose.Types.ObjectId(),
    otherIngredientId: new mongoose.Types.ObjectId(),
  };
}

function item(ingredientId, overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId(),
    ingredientId,
    quantity: 1,
    unit: 'piece',
    isChecked: false,
    ...overrides,
  };
}

function isVersionError(reason) {
  return reason instanceof mongoose.Error.VersionError;
}

test('isolated Mongo proves SHOP4 optimistic concurrency, mapping, retry, and MIG1-gated legacy __v safety', {
  skip: MONGO_URI ? false : 'SHOPPING_LIST_MONGO_URI is required for isolated live-Mongo proof',
  timeout: 60_000,
}, async (t) => {
  await mongoose.connect(MONGO_URI);
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await ShoppingList.syncIndexes();

  await t.test('two current-document saves produce exactly one winner and preserve it', async () => {
    const { userId, ingredientId, otherIngredientId } = ids();
    const created = await ShoppingList.create({ userId, items: [item(ingredientId)] });
    assert.equal(created.__v, 0);

    const [left, right] = await Promise.all([
      ShoppingList.findById(created._id),
      ShoppingList.findById(created._id),
    ]);
    left.items.push(item(otherIngredientId, { quantity: 2 }));
    right.items[0].isChecked = true;

    const outcomes = await Promise.allSettled([left.save(), right.save()]);
    assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter((outcome) =>
      outcome.status === 'rejected' && isVersionError(outcome.reason)).length, 1);

    const stored = await ShoppingList.findById(created._id).lean();
    const leftWon = stored.items.length === 2 && stored.items[0].isChecked === false;
    const rightWon = stored.items.length === 1 && stored.items[0].isChecked === true;
    assert.equal(leftWon || rightWon, true);
    assert.equal(stored.__v, 1);
  });

  await t.test('the application maps a real stale save to SHOPPING_LIST_STALE', async (st) => {
    const { userId, ingredientId } = ids();
    const created = await ShoppingList.create({
      userId, items: [item(ingredientId, { isChecked: true })],
    });
    const stale = await ShoppingList.findById(created._id);
    const winner = await ShoppingList.findById(created._id);
    winner.items[0].isChecked = false;
    await winner.save();

    const find = st.mock.method(shoppingListRepository, 'findOrCreateByUserId', async () => stale);
    await assert.rejects(
      () => shoppingListService.clearItems(userId),
      (err) => err?.statusCode === 409 && err?.code === 'SHOPPING_LIST_STALE'
    );
    assert.equal(find.mock.callCount(), 1);
  });

  await t.test('additive retry reapplies the validated payload exactly once', async (st) => {
    const { userId, ingredientId, otherIngredientId } = ids();
    await ShoppingList.create({
      userId,
      items: [item(ingredientId, { quantity: 3 }), item(otherIngredientId)],
    });
    st.mock.method(ingredientService, 'findIngredientById', async (id) => ({
      _id: id, name: 'Live ingredient', isActive: true,
    }));
    const originalSave = shoppingListRepository.save;
    let saveCalls = 0;
    st.mock.method(shoppingListRepository, 'save', async (list) => {
      saveCalls += 1;
      if (saveCalls === 1) {
        const concurrent = await ShoppingList.findById(list._id);
        concurrent.items.id(concurrent.items[1]._id).isChecked = true;
        await concurrent.save();
      }
      return originalSave(list);
    });

    await shoppingListService.addItem(userId, {
      ingredientId: String(ingredientId), quantity: 2, unit: 'piece',
    });

    const stored = await ShoppingList.findOne({ userId }).lean();
    assert.equal(saveCalls, 2);
    assert.equal(stored.items.find((row) => row.ingredientId.equals(ingredientId)).quantity, 5);
    assert.equal(stored.items.find((row) => row.ingredientId.equals(otherIngredientId)).isChecked, true);
    assert.equal(stored.__v, 2);
  });

  await t.test('the MIG1 missing-version backfill is required before legacy documents have safe OCC', async () => {
    const { userId, ingredientId, otherIngredientId } = ids();
    const unsafeLegacyId = new mongoose.Types.ObjectId();
    await ShoppingList.collection.insertOne({
      _id: unsafeLegacyId,
      userId,
      items: [item(ingredientId)],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const rawBefore = await ShoppingList.collection.findOne({ _id: unsafeLegacyId });
    assert.equal(Object.hasOwn(rawBefore, '__v'), false);

    const [unsafeLeft, unsafeRight] = await Promise.all([
      ShoppingList.findById(unsafeLegacyId),
      ShoppingList.findById(unsafeLegacyId),
    ]);
    assert.equal(unsafeLeft.__v, undefined);
    assert.equal(unsafeRight.__v, undefined);
    unsafeLeft.items.push(item(otherIngredientId));
    unsafeRight.items[0].isChecked = true;

    const unsafeOutcomes = await Promise.allSettled([unsafeLeft.save(), unsafeRight.save()]);
    assert.equal(unsafeOutcomes.filter((outcome) => outcome.status === 'fulfilled').length, 2);
    assert.equal(unsafeOutcomes.filter((outcome) =>
      outcome.status === 'rejected' && isVersionError(outcome.reason)).length, 0);

    const migratedLegacyId = new mongoose.Types.ObjectId();
    await ShoppingList.collection.insertOne({
      _id: migratedLegacyId,
      userId: new mongoose.Types.ObjectId(),
      items: [item(ingredientId)],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const rawMigrationTarget = await ShoppingList.collection.findOne({ _id: migratedLegacyId });
    assert.equal(Object.hasOwn(rawMigrationTarget, '__v'), false);

    // Exact MOBILE-SHOP4-MIG1 missing-version backfill.
    const migration = await ShoppingList.collection.updateMany(
      { __v: { $exists: false } },
      { $set: { __v: 0 } }
    );
    assert.equal(migration.acknowledged, true);
    assert.equal(migration.matchedCount, 1);
    assert.equal(migration.modifiedCount, 1);

    const rawAfterMigration = await ShoppingList.collection.findOne({ _id: migratedLegacyId });
    assert.equal(typeof rawAfterMigration.__v, 'number');
    assert.equal(rawAfterMigration.__v, 0);

    const [left, right] = await Promise.all([
      ShoppingList.findById(migratedLegacyId),
      ShoppingList.findById(migratedLegacyId),
    ]);
    assert.equal(left.__v, 0);
    assert.equal(right.__v, 0);
    left.items.push(item(otherIngredientId));
    right.items[0].isChecked = true;

    const outcomes = await Promise.allSettled([left.save(), right.save()]);
    assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter((outcome) =>
      outcome.status === 'rejected' && isVersionError(outcome.reason)).length, 1);

    const stored = await ShoppingList.findById(migratedLegacyId).lean();
    const leftWon = stored.items.length === 2 && stored.items[0].isChecked === false;
    const rightWon = stored.items.length === 1 && stored.items[0].isChecked === true;
    assert.equal(leftWon || rightWon, true);
    assert.equal(stored.__v, 1);
  });
});
