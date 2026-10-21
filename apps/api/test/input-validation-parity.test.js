// The mobile app validates these inputs first (apps/mobile/src/utils/*Validation.js);
// the API is the authority and must refuse the same bad values on its own.
const test = require('node:test');
const assert = require('node:assert/strict');

const { updateCurrentUserSchema } = require('../src/modules/users/user.validation');
const { registerSchema } = require('../src/modules/auth/auth.validation');
const { createReviewSchema } = require('../src/modules/reviews/review.validation');
const { createItemSchema, patchItemSchema } = require('../src/modules/shopping-lists/shopping-list.validation');
const { exceedsQuantityLimit, quantityLimitFor } = require('../src/modules/shopping-lists/shopping-list.quantity-limits');

const OID = '507f1f77bcf86cd799439011';
const ok = (schema, input) => schema.safeParse(input).success;
const profile = (body) => ({ body, query: {}, params: {} });

test('profile name needs a letter and no markup or control characters', () => {
  assert.equal(ok(updateCurrentUserSchema, profile({ name: 'Maria Clara' })), true);
  assert.equal(ok(updateCurrentUserSchema, profile({ name: 'Jo 2' })), true);
  for (const name of ['12345', '--000', '<b>QA</b>', 'Bad\u0007Name', 'Line\nBreak']) {
    assert.equal(ok(updateCurrentUserSchema, profile({ name })), false, name);
  }
});

test('dietary and allergy entries need a letter and no markup', () => {
  assert.equal(ok(updateCurrentUserSchema, profile({ preferences: { dietaryPreferences: ['Gluten-free', 'No pork'] } })), true);
  for (const entry of ['--000', '123', '<script>']) {
    assert.equal(ok(updateCurrentUserSchema, profile({ preferences: { dietaryPreferences: [entry] } })), false, entry);
    assert.equal(ok(updateCurrentUserSchema, profile({ preferences: { allergies: [entry] } })), false, entry);
  }
});

test('registration applies the same name rule', () => {
  const base = { email: 'new.person@gmail.com', password: 'Wecooked123!' };
  assert.equal(ok(registerSchema, { body: { ...base, name: 'Ana Reyes' } }), true);
  for (const name of ['12345', '<i>x</i>']) assert.equal(ok(registerSchema, { body: { ...base, name } }), false, name);
});

test('review comments reject filler runs and control characters but may be empty', () => {
  const make = (comment) => ({ params: { recipeId: OID }, body: { rating: 5, ...(comment === undefined ? {} : { comment }) }, query: {} });
  assert.equal(ok(createReviewSchema, make('Tasty and easy to follow.')), true);
  assert.equal(ok(createReviewSchema, make('')), true);
  assert.equal(ok(createReviewSchema, make(undefined)), true);
  assert.equal(ok(createReviewSchema, make('great -----')), false);
  assert.equal(ok(createReviewSchema, make('code 000000')), false);
  assert.equal(ok(createReviewSchema, make('sooo good')), true);
  assert.equal(ok(createReviewSchema, make('bad\u0007text')), false);
});

test('shopping quantity has a per-unit ceiling on create and patch', () => {
  const create = (quantity, unit) => ({ body: { ingredientId: OID, quantity, unit }, params: {}, query: {} });
  assert.equal(ok(createItemSchema, create(500, 'g')), true);
  assert.equal(ok(createItemSchema, create(100, 'tbsp')), true);
  assert.equal(ok(createItemSchema, create(55555, 'tbsp')), false);
  assert.equal(ok(createItemSchema, create(5001, 'g')), false);
  assert.equal(ok(createItemSchema, { body: { ingredientId: OID, unit: 'toTaste' }, params: {}, query: {} }), true);
  const patch = (body) => ({ params: { itemId: OID }, body, query: {} });
  assert.equal(ok(patchItemSchema, patch({ quantity: 2, unit: 'cup' })), true);
  assert.equal(ok(patchItemSchema, patch({ quantity: 55555, unit: 'cup' })), false);
  assert.equal(ok(patchItemSchema, patch({ isChecked: true })), true);
});

test('ceiling helper matches the mobile limits and ignores toTaste', () => {
  assert.equal(quantityLimitFor('tbsp'), 100);
  assert.equal(quantityLimitFor('unknown-unit'), 1000);
  assert.equal(exceedsQuantityLimit(60000, 'toTaste'), false);
  assert.equal(exceedsQuantityLimit(51, 'kg'), true);
});

test('posts and comments need a letter or an emoji, not just filler', () => {
  const { createCommunityPostSchema, createCommunityCommentSchema } = require('../src/modules/community/community.validation');
  const post = (caption) => ({ body: { caption }, params: {}, query: {} });
  assert.equal(ok(createCommunityPostSchema, post('Made adobo for the family tonight')), true);
  assert.equal(ok(createCommunityPostSchema, post('😋')), true);
  for (const caption of ['--000', '12', '...']) assert.equal(ok(createCommunityPostSchema, post(caption)), false, caption);
  const comment = (body) => ({ params: { postId: OID }, body: { body }, query: {} });
  assert.equal(ok(createCommunityCommentSchema, comment('Looks great!')), true);
  assert.equal(ok(createCommunityCommentSchema, comment('--000')), false);
  assert.equal(ok(createReviewSchema, { params: { recipeId: OID }, body: { rating: 4, comment: '--000' }, query: {} }), false);
});
