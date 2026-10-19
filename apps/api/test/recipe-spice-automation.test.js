const test = require('node:test');
const assert = require('node:assert/strict');
const repository = require('../src/modules/recipes/recipe.repository');
const { buildSpicePreview, previewSpiceSuggestions } = require('../src/modules/recipes/recipe-spice-automation.service');
const { cookingSchema } = require('../src/modules/recipes/recipe.validation');

const ID = '507f1f77bcf86cd799439099';
const HEAT = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439012';
const REVISION = '2026-10-17T01:00:00.000Z';
const ingredient = (id, quantity, unit = 'g', extra = {}) => ({ ingredientId: { _id: id, name: 'Catalog ingredient', isActive: true }, quantity, unit, ...extra });
function recipe(extra = {}) {
  return { _id: ID, title: 'Synthetic spice fixture', updatedAt: new Date(REVISION), servings: 4, isActive: true,
    ingredients: [ingredient(HEAT, 2), ingredient(OTHER, 4, 'clove', { note: 'aroma', optional: false })],
    instructions: ['Simmer.'], cooking: { schemaVersion: 1, defaultSpiceLevel: 'medium', spiceAlternatives: [],
      stepTimers: [{ stepOrder: 1, servings: 4, spiceLevel: 'medium', durationSeconds: 90 }] }, ...extra };
}
function input(extra = {}) {
  return { schemaVersion: 1, policyVersion: 'spice-suggestions-v1', expectedUpdatedAt: REVISION,
    heatUsages: [{ usageIndex: 0, ingredientId: HEAT }], targetLevels: ['mild', 'hot', 'extra_hot', 'none'], ...extra };
}
const candidate = (result, level = 'mild') => result.candidates.find((entry) => entry.spiceLevel === level);
function freeze(value) { if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); } return value; }

for (const [base, baseWeight] of Object.entries({ mild: 1, medium: 2, hot: 3, extra_hot: 4 })) {
  for (const [target, weight] of Object.entries({ mild: 1, medium: 2, hot: 3, extra_hot: 4 })) {
    if (base === target) continue;
    test(`relative ${base} to ${target} uses the actual authored denominator`, () => {
      const original = recipe(); original.cooking.defaultSpiceLevel = base; original.cooking.stepTimers[0].spiceLevel = base;
      original.ingredients[0].quantity = 6;
      const result = buildSpicePreview(ID, original, input({ targetLevels: [target] }));
      assert.equal(result.candidates[0].ingredients[0].quantity, 6 * weight / baseWeight);
      assert.equal(result.candidates[0].status, 'suggested');
    });
  }
}

test('only marked usages change, duplicate IDs are independent, and all input state remains untouched', () => {
  const original = recipe(); original.ingredients.splice(1, 0, ingredient(HEAT, 3, 'g', { note: 'garnish', optional: true }));
  original.nutrition = { caloriesKcal: 100 }; original.servingTimePolicy = { schemaVersion: 1, mode: 'authored_only' };
  const snapshot = JSON.stringify(original); freeze(original);
  const result = buildSpicePreview(ID, original, input({ targetLevels: ['hot'] }));
  assert.equal(result.candidates[0].ingredients[0].quantity, 3);
  assert.deepEqual(result.candidates[0].ingredients[1], { ingredientId: HEAT, quantity: 3, unit: 'g', note: 'garnish', optional: true });
  assert.deepEqual(result.candidates[0].ingredients[2], { ingredientId: OTHER, quantity: 4, unit: 'clove', note: 'aroma', optional: false });
  assert.equal(JSON.stringify(original), snapshot);
  const both = buildSpicePreview(ID, original, input({ targetLevels: ['hot'], heatUsages: [{ usageIndex: 0, ingredientId: HEAT }, { usageIndex: 1, ingredientId: HEAT }] }));
  assert.equal(both.candidates[0].ingredients[1].quantity, 4.5);
  assert.notEqual(both.heatUsages[0].usageKey, both.heatUsages[1].usageKey);
});

test('decimal half-up arithmetic handles exact ties, thirds and scientific notation without padded display', () => {
  const original = recipe(); original.ingredients[0].quantity = 0.000001;
  const result = buildSpicePreview(ID, original, input({ targetLevels: ['mild'] }));
  assert.equal(result.candidates[0].ingredients[0].quantity, 0.000001);
  assert.equal(result.candidates[0].changes[0].recommendedQuantityText, '0.000001');
  original.ingredients[0].quantity = 2; original.cooking.defaultSpiceLevel = 'hot'; original.cooking.stepTimers = [];
  assert.equal(candidate(buildSpicePreview(ID, original, input({ targetLevels: ['mild'] })), 'mild').ingredients[0].quantity, 0.666667);
  original.ingredients[0].quantity = 1e21; original.cooking.defaultSpiceLevel = 'medium';
  assert.equal(candidate(buildSpicePreview(ID, original, input()), 'mild').ingredients[0].quantity, 5e20);
  original.ingredients[0].quantity = 2;
  assert.equal(candidate(buildSpicePreview(ID, original, input()), 'mild').changes[0].recommendedQuantityText, '1');
});

for (const unit of ['g', 'kg', 'lb', 'oz', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'piece', 'clove', 'slice', 'can', 'pack', 'bunch', 'pinch']) {
  test(`canonical ${unit} retains legitimate fractional quantities without unit conversion`, () => {
    const original = recipe(); original.ingredients[0].quantity = 1; original.ingredients[0].unit = unit;
    const result = buildSpicePreview(ID, original, input({ targetLevels: ['mild'] }));
    const value = result.candidates[0];
    assert.equal(value.ingredients[0].quantity, 0.5); assert.equal(value.ingredients[0].unit, unit);
    assert.equal(value.status, ['piece', 'clove', 'slice', 'can', 'pack', 'bunch', 'pinch'].includes(unit) ? 'requires_moderator_review' : 'suggested');
    assert.ok(cookingSchema.safeParse({ schemaVersion: 1, defaultSpiceLevel: 'medium', stepTimers: [], spiceAlternatives: [{ spiceLevel: 'mild', ingredients: value.ingredients }] }).success);
  });
}

test('toTaste remains quantity-free, never receives a numeric dose, and unmarked usages copy exactly', () => {
  const original = recipe(); original.ingredients[0].unit = 'toTaste'; delete original.ingredients[0].quantity;
  let result = buildSpicePreview(ID, original, input({ targetLevels: ['hot'] }));
  assert.equal(result.candidates[0].status, 'unsupported'); assert.equal(result.candidates[0].ingredients, null);
  assert.equal(result.candidates[0].changes[0].recommendedQuantity, null);
  original.ingredients.push(ingredient(HEAT, 2));
  result = buildSpicePreview(ID, original, input({ targetLevels: ['hot'], heatUsages: [{ usageIndex: 2, ingredientId: HEAT }] }));
  assert.deepEqual(result.candidates[0].ingredients[0], { ingredientId: HEAT, unit: 'toTaste' });
});

test('none identifies every omitted usage, preserves duplicates not marked and warns about flavor/structure', () => {
  const original = recipe(); original.ingredients.push(ingredient(HEAT, 5));
  const result = buildSpicePreview(ID, original, input({ targetLevels: ['none'] }));
  assert.equal(result.candidates[0].status, 'requires_moderator_review');
  assert.equal(result.candidates[0].changes[0].action, 'remove');
  assert.deepEqual(result.candidates[0].ingredients.map((row) => row.ingredientId), [OTHER, HEAT]);
  assert.match(result.candidates[0].warnings[0], /flavor\/structure/);
  original.ingredients = [original.ingredients[0]];
  assert.equal(buildSpicePreview(ID, original, input({ targetLevels: ['none'] })).candidates[0].reason, 'invalid_complete_list');
});

test('existing complete alternatives remain protected and retain their own full list', () => {
  const original = recipe(); original.cooking.spiceAlternatives.push({ spiceLevel: 'hot', ingredients: [ingredient(OTHER, 99, 'cup')] });
  const snapshot = JSON.stringify(original);
  const value = candidate(buildSpicePreview(ID, original, input()), 'hot');
  assert.equal(value.status, 'already_authored'); assert.deepEqual(value.changes, []);
  assert.equal(value.ingredients[0].ingredientId, OTHER); assert.equal(value.ingredients[0].quantity, 99);
  assert.equal(JSON.stringify(original), snapshot);
});

test('stale revisions, wrong recipe identity, reordered/mismatched usages and anchor tampering are rejected', () => {
  assert.throws(() => buildSpicePreview(ID, recipe(), input({ expectedUpdatedAt: '2026-10-17T00:00:00Z' })), { code: 'RECIPE_STALE' });
  assert.throws(() => buildSpicePreview(ID, recipe({ updatedAt: null }), input()), { code: 'RECIPE_STALE' });
  assert.throws(() => buildSpicePreview(OTHER, recipe(), input()), { code: 'RECIPE_NOT_FOUND' });
  assert.throws(() => buildSpicePreview(ID, recipe(), input({ heatUsages: [{ usageIndex: 1, ingredientId: HEAT }] })), { code: 'VALIDATION_ERROR' });
  assert.throws(() => buildSpicePreview(ID, recipe(), input({ baseSpiceLevel: 'hot' })), { code: 'VALIDATION_ERROR' });
  assert.throws(() => buildSpicePreview(ID, recipe(), input({ targetLevels: ['medium'] })), { code: 'VALIDATION_ERROR' });
});

test('legacy unprofiled recipes need an explicit preview-only anchor; none and timer-only baselines are unsupported', () => {
  const original = recipe({ cooking: null });
  assert.equal(buildSpicePreview(ID, original, input()).candidates[0].reason, 'unprofiled_anchor_required');
  const anchored = buildSpicePreview(ID, original, input({ baseSpiceLevel: 'medium' }));
  assert.equal(candidate(anchored, 'hot').status, 'requires_moderator_review'); assert.equal(original.cooking, null);
  original.cooking = { schemaVersion: 1, defaultSpiceLevel: 'none', spiceAlternatives: [], stepTimers: [] };
  assert.equal(buildSpicePreview(ID, original, input({ targetLevels: ['hot'] })).candidates[0].reason, 'default_none');
  original.cooking.defaultSpiceLevel = null; original.cooking.stepTimers = [{ stepOrder: 1, servings: 4, spiceLevel: null, durationSeconds: 90 }];
  assert.equal(buildSpicePreview(ID, original, input({ baseSpiceLevel: 'medium', targetLevels: ['hot'] })).candidates[0].reason, 'timer_only_profile');
});

for (const [name, change, reason] of [
  ['overflow', { quantity: Number.MAX_VALUE }, 'quantity_overflow'],
  ['underflow', { quantity: 1e-20 }, 'quantity_below_precision'],
  ['missing quantity', { quantity: null }, 'unsupported_baseline'],
  ['numeric string', { quantity: '2' }, 'unsupported_baseline'],
  ['zero quantity', { quantity: 0 }, 'unsupported_baseline'],
  ['negative quantity', { quantity: -2 }, 'unsupported_baseline'],
  ['infinite quantity', { quantity: Infinity }, 'unsupported_baseline'],
  ['NaN quantity', { quantity: NaN }, 'unsupported_baseline'],
  ['unknown unit', { unit: 'ladle' }, 'unsupported_baseline'],
]) {
  test(`unsafe ${name} is unavailable without fabricated fallback`, () => {
    const original = recipe(); Object.assign(original.ingredients[0], change);
    const result = buildSpicePreview(ID, original, input({ targetLevels: ['extra_hot'] }));
    assert.equal(result.candidates[0].status, 'unsupported'); assert.equal(result.candidates[0].reason, reason);
    assert.equal(result.candidates[0].ingredients, null);
  });
}

test('missing/inactive ingredients, invalid base servings and oversized lists remain unsupported', () => {
  let original = recipe(); original.ingredients[1].ingredientId.isActive = false;
  assert.equal(buildSpicePreview(ID, original, input()).candidates[0].reason, 'ingredient_unavailable');
  original = recipe(); original.ingredients[1].ingredientId = null;
  assert.equal(buildSpicePreview(ID, original, input()).candidates[0].reason, 'ingredient_unavailable');
  assert.equal(buildSpicePreview(ID, recipe({ servings: null }), input()).candidates[0].reason, 'unsupported_base_servings');
  assert.equal(buildSpicePreview(ID, recipe({ ingredients: Array.from({ length: 51 }, () => ingredient(HEAT, 2)) }), input()).candidates[0].reason, 'unsupported_baseline');
});

test('deterministic DTO/digest, no leaked ingredient or staff fields, and no persistence through saved lookup', async (t) => {
  const original = recipe(); original.secretStaffNote = 'private'; original.ingredients[0].ingredientId.privateEmail = 'private';
  t.mock.method(repository, 'findByIdWithIngredients', async () => original);
  for (const method of ['createRecipe', 'updateById', 'publishById', 'archiveById', 'restoreById']) {
    t.mock.method(repository, method, async () => { assert.fail(`Preview called ${method}`); });
  }
  const snapshot = JSON.stringify(original);
  const one = await previewSpiceSuggestions(ID, input()); const two = await previewSpiceSuggestions(ID, input());
  assert.deepEqual(one, two); assert.equal(one.persistenceAllowed, false);
  assert.match(one.previewDigest, /^[a-f0-9]{64}$/); assert.doesNotMatch(JSON.stringify(one), /private|acceptedBy|acceptedAt/);
  assert.equal(JSON.stringify(original), snapshot);
  const revised = recipe({ updatedAt: new Date('2026-10-17T02:00:00Z') });
  const next = buildSpicePreview(ID, revised, input({ expectedUpdatedAt: revised.updatedAt.toISOString() }));
  assert.notEqual(next.heatUsages[0].usageKey, one.heatUsages[0].usageKey);
});

test('invalid requests never read a recipe, and absent/inactive recipes produce existing not-found semantics', async (t) => {
  let reads = 0; t.mock.method(repository, 'findByIdWithIngredients', async () => { reads += 1; return null; });
  await assert.rejects(previewSpiceSuggestions('bad', input()), { code: 'VALIDATION_ERROR' }); assert.equal(reads, 0);
  await assert.rejects(previewSpiceSuggestions(ID, input()), { code: 'RECIPE_NOT_FOUND' });
  assert.throws(() => buildSpicePreview(ID, recipe({ isActive: false }), input()), { code: 'RECIPE_NOT_FOUND' });
});

test('malformed stored cooking data is unsupported instead of throwing or generating a new profile', () => {
  for (const cooking of [
    { schemaVersion: 1, defaultSpiceLevel: 'medium', spiceAlternatives: [null], stepTimers: [] },
    { schemaVersion: 1, defaultSpiceLevel: 'medium', spiceAlternatives: [], stepTimers: [null] },
    { schemaVersion: 7, defaultSpiceLevel: 'medium', spiceAlternatives: [], stepTimers: [] },
    { schemaVersion: 1, defaultSpiceLevel: 'warm', spiceAlternatives: [], stepTimers: [] },
  ]) {
    const value = buildSpicePreview(ID, recipe({ cooking }), input({ targetLevels: ['hot'] })).candidates[0];
    assert.equal(value.status, 'unsupported'); assert.equal(value.reason, 'unsupported_cooking_profile');
  }
});

test('none can preview removal of marked toTaste while an authored none-baseline alternative stays protected', () => {
  const original = recipe(); original.ingredients[0].unit = 'toTaste'; delete original.ingredients[0].quantity;
  const value = buildSpicePreview(ID, original, input({ targetLevels: ['none'] })).candidates[0];
  assert.equal(value.status, 'requires_moderator_review'); assert.equal(value.changes[0].originalQuantity, null);
  assert.equal(value.changes[0].action, 'remove'); assert.equal(value.ingredients.length, 1);
  original.cooking.defaultSpiceLevel = 'none'; original.cooking.stepTimers = [];
  original.cooking.spiceAlternatives = [{ spiceLevel: 'hot', ingredients: [ingredient(OTHER, 2)] }];
  assert.equal(buildSpicePreview(ID, original, input({ targetLevels: ['hot'] })).candidates[0].status, 'already_authored');
});

test('request ordering cannot change usage identity, candidate order or deterministic digest', () => {
  const original = recipe(); original.ingredients.push(ingredient(HEAT, 3));
  const first = input({ heatUsages: [{ usageIndex: 0, ingredientId: HEAT }, { usageIndex: 2, ingredientId: HEAT }] });
  const second = { ...first, targetLevels: [...first.targetLevels].reverse(), heatUsages: [...first.heatUsages].reverse() };
  assert.deepEqual(buildSpicePreview(ID, original, first), buildSpicePreview(ID, original, second));
});
