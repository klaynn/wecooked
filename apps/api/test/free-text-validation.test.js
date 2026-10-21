const test = require('node:test');
const assert = require('node:assert/strict');
const { validateFreeText } = require('@wecooked/contracts');
const { createIngredientSchema } = require('../src/modules/ingredients/ingredient.validation');
const { createSubstitutionSchema } = require('../src/modules/substitutions/substitution.validation');
const { rejectionSchema } = require('../src/modules/moderator-applications/moderator-application.validation');
const { reviewRejectSchema, titleSchema } = require('../src/modules/recipes/recipe.validation');

const id = '507f1f77bcf86cd799439011';
const id2 = '507f1f77bcf86cd799439012';
const BAD = ['A\u0000B', 'A\u0007B', 'A\u001bB', 'A‮B', 'A\uD800B', 'A​B'];

test('validateFreeText rejects control, bidi, zero-width and lone surrogates', () => {
  for (const bad of BAD) assert.notEqual(validateFreeText(bad).length, 0, JSON.stringify(bad));
  assert.deepEqual(validateFreeText('Adobo 🍗'), []);
  assert.equal(validateFreeText('a\nb').length, 1);
  assert.deepEqual(validateFreeText('a\nb', { allowNewlines: true }), []);
  assert.equal(validateFreeText('!!!', { requireLetter: true }).length, 1);
});

test('ingredient names and aliases use the shared rules', () => {
  const body = (name, aliases = []) => ({ body: { name, aliases, category: 'produce' } });
  assert.equal(createIngredientSchema.safeParse(body('Garlic', ['Bawang'])).success, true);
  for (const bad of [...BAD, '!!!', '12345', 'Gar\nlic']) {
    assert.equal(createIngredientSchema.safeParse(body(bad)).success, false, JSON.stringify(bad));
    assert.equal(createIngredientSchema.safeParse(body('Garlic', [bad])).success, false, JSON.stringify(bad));
  }
});

test('recipe titles and rejection reasons use the shared rules', () => {
  for (const bad of BAD) assert.equal(titleSchema.safeParse(`Ad${bad}obo`).success, false);
  assert.equal(titleSchema.safeParse('Chicken Adobo').success, true);
  const review = (reason) => reviewRejectSchema.safeParse({
    params: { recipeId: id }, body: { expectedUpdatedAt: new Date().toISOString(), reason },
  }).success;
  assert.equal(review('Photo is blurry.\nPlease retake.'), true);
  for (const bad of [...BAD, '!!!']) assert.equal(review(bad), false, JSON.stringify(bad));
  const application = (reason) => rejectionSchema.safeParse({ params: { applicationId: id }, body: { reason } }).success;
  assert.equal(application('Not enough detail.'), true);
  for (const bad of [...BAD, '!!!']) assert.equal(application(bad), false, JSON.stringify(bad));
});

test('substitution notes and contexts use the shared rules', () => {
  const sub = (extra) => createSubstitutionSchema.safeParse({
    body: { sourceIngredientId: id, substituteIngredientId: id2,
      ratio: { sourceAmount: 1, substituteAmount: 1 }, ...extra },
  }).success;
  assert.equal(sub({ notes: 'Use less.\nTaste first.', contexts: ['baking'] }), true);
  for (const bad of BAD) {
    assert.equal(sub({ notes: bad }), false);
    assert.equal(sub({ contexts: [bad] }), false);
  }
  assert.equal(sub({ contexts: ['!!!'] }), false);
});

test('minimum lengths apply to every free-text field', () => {
  const ing = (name, aliases = []) => createIngredientSchema.safeParse({ body: { name, aliases, category: 'produce' } }).success;
  assert.equal(ing('A'), false);
  assert.equal(ing('Ga', ['B']), false);
  assert.equal(ing('Ga', ['Ba']), true);
  const sub = (extra) => createSubstitutionSchema.safeParse({
    body: { sourceIngredientId: id, substituteIngredientId: id2, ratio: { sourceAmount: 1, substituteAmount: 1 }, ...extra },
  }).success;
  assert.equal(sub({ contexts: ['a'] }), false);
  assert.equal(sub({ notes: 'ab' }), false);
  assert.equal(sub({ notes: '' }), true);
  assert.equal(rejectionSchema.safeParse({ params: { applicationId: id }, body: { reason: 'No' } }).success, false);
  assert.equal(reviewRejectSchema.safeParse({ params: { recipeId: id }, body: { expectedUpdatedAt: new Date().toISOString(), reason: 'No' } }).success, false);
  assert.equal(titleSchema.safeParse('A').success, false);
});

test('titles that are filler or keyboard mashing are rejected, real dish names are not', () => {
  const rejected = ['hi', 'ab', 'h'.repeat(150), 'hdddddddd', 'fiei5-)))))))', 'qwrtpsdfg', 'x'.repeat(31),
    'Adobo!!!!!', 'Pizzzzzza', 'Sinigang '.concat('z'.repeat(40))];
  for (const title of rejected) assert.equal(titleSchema.safeParse(title).success, false, title);
  const accepted = ['egg', 'Ube', 'Pork Sisig', 'Sinigang na Baboy', 'Kare-Kare', 'Bicol Express', 'Tinola 2.0',
    'Lugaw (Arroz Caldo)', 'Pancit Palabok', "Lola's Adobo", 'Halo-Halo Special', 'Chicken BBQ'];
  for (const title of accepted) assert.equal(titleSchema.safeParse(title).success, true, title);
});

test('ingredient names and aliases get the same looks-like-text checks', () => {
  const ing = (name, aliases = []) => createIngredientSchema.safeParse({ body: { name, aliases, category: 'produce' } }).success;
  assert.equal(ing('Ga'), true);
  assert.equal(ing('hdddd'), false);
  assert.equal(ing('Garlic', ['bawanggggg']), false);
  assert.equal(ing('Garlic', ['bawang', 'ahos']), true);
});

test('community captions and comments reject control and bidi characters', () => {
  const { createCommunityPostSchema, createCommunityCommentSchema } = require('../src/modules/community/community.validation');
  assert.equal(createCommunityPostSchema.safeParse({ body: { caption: 'Dinner 😂😂😂😂 tonight!\nYum' } }).success, true);
  assert.equal(createCommunityPostSchema.safeParse({ body: { caption: 'Dinner‮ tonight' } }).success, false);
  assert.equal(createCommunityCommentSchema.safeParse({ params: { postId: id }, body: { body: 'Nice\u0000one' } }).success, false);
  assert.equal(createCommunityCommentSchema.safeParse({ params: { postId: id }, body: { body: 'Looks great!' } }).success, true);
});

test('"--00000000" style filler is refused in every kind of text field', () => {
  const { validateModeratorStatement, textQualityProblems } = require('@wecooked/contracts');
  const { createCommunityPostSchema, createCommunityCommentSchema } = require('../src/modules/community/community.validation');
  const filler = '--00000000';
  // Titles, names, aliases, contexts: need letters and no filler.
  assert.equal(titleSchema.safeParse(filler).success, false);
  assert.equal(titleSchema.safeParse('Adobo 00000000').success, false);
  assert.equal(createIngredientSchema.safeParse({ body: { name: filler, aliases: [], category: 'produce' } }).success, false);
  assert.equal(createIngredientSchema.safeParse({ body: { name: 'Garlic', aliases: ['bawang 000000'], category: 'produce' } }).success, false);
  const sub = (extra) => createSubstitutionSchema.safeParse({
    body: { sourceIngredientId: id, substituteIngredientId: id2, ratio: { sourceAmount: 1, substituteAmount: 1 }, ...extra },
  }).success;
  assert.equal(sub({ contexts: [filler] }), false);
  assert.equal(sub({ notes: filler }), false);
  assert.equal(sub({ notes: 'Use 00000000 cups' }), false);
  assert.equal(sub({ notes: 'Use 1000 g' }), true);
  // Reasons.
  const review = (reason) => reviewRejectSchema.safeParse({
    params: { recipeId: id }, body: { expectedUpdatedAt: new Date().toISOString(), reason },
  }).success;
  assert.equal(review(filler), false);
  assert.equal(review('Fix this 00000000 now'), false);
  assert.equal(rejectionSchema.safeParse({ params: { applicationId: id }, body: { reason: 'Too vague 00000000' } }).success, false);
  // Moderator statement: long enough, but filler.
  const statement = validateModeratorStatement(`${filler}`.padEnd(40, '0'));
  assert.notEqual(statement.length, 0);
  assert.deepEqual(validateModeratorStatement('I have cooked Filipino food at home for twenty years and want to help keep recipes accurate.'), []);
  // Social text: digit filler and punctuation mashing are refused, emoji and stretched words are not.
  const caption = (text) => createCommunityPostSchema.safeParse({ body: { caption: text } }).success;
  assert.equal(caption(filler), false);
  assert.equal(caption('Dinner !!!!!!! wow'), false);
  assert.equal(caption('Sooooo good 😂😂😂😂 tonight'), true);
  assert.equal(caption('Cooked for 4 people at 18:30'), true);
  assert.equal(createCommunityCommentSchema.safeParse({ params: { postId: id }, body: { body: '0000000000' } }).success, false);
  // Digits may repeat up to four times.
  assert.deepEqual(textQualityProblems('Serves 1000 or 10000 people'), []);
  assert.notEqual(textQualityProblems('Serves 100000 people').length, 0);
});

test('recipe steps and ingredient notes refuse filler too', () => {
  const { createDraftSchema } = require('../src/modules/recipes/recipe.validation');
  const draft = (extra) => createDraftSchema.safeParse({ body: { title: 'Pork Sisig', ...extra } }).success;
  assert.equal(draft({ instructions: ['Boil the pork until tender.'] }), true);
  assert.equal(draft({ instructions: ['--00000000'] }), false);
  assert.equal(draft({ instructions: ['Add 00000000 sugar'] }), false);
  assert.equal(draft({ instructions: ['Stir for 5 minutes and rest 10000 seconds'] }), true);
  const withNote = (note) => draft({ ingredients: [{ ingredientId: id, quantity: 1, unit: 'kg', note }] });
  assert.equal(withNote('cut into serving pieces'), true);
  assert.equal(withNote('--00000000'), false);
  assert.equal(withNote(''), true);
});
