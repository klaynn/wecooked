import test from 'node:test';
import assert from 'node:assert/strict';
import { FREE_TEXT_MIN, RECIPE_REVIEW_REJECTION_MAX_CHARS, validateFreeText } from '@wecooked/contracts';
import { REVIEW_REASON_PRESETS, appendPreset } from '../src/reviewReasonPresets.js';
import { summarizeOwnRecipes } from '../src/moderatorProbation.js';

test('every preset satisfies the rejection-reason rules on its own', () => {
  for (const preset of REVIEW_REASON_PRESETS) {
    assert.ok(preset.length >= FREE_TEXT_MIN.rejectionReason && preset.length <= RECIPE_REVIEW_REJECTION_MAX_CHARS);
    assert.deepEqual(validateFreeText(preset, { requireLetter: true, allowNewlines: true }), []);
  }
});

test('presets append once and never overflow the limit', () => {
  const [first, second] = REVIEW_REASON_PRESETS;
  assert.equal(appendPreset('', first), first);
  assert.equal(appendPreset(first, first), first);
  assert.equal(appendPreset(first, second), `${first} ${second}`);
  const full = 'x'.repeat(RECIPE_REVIEW_REJECTION_MAX_CHARS - 5);
  assert.equal(appendPreset(full, second), full);
});

test('a moderator sees only their own drafts, split by review state', () => {
  const draft = (id, createdBy, review) => ({ id, title: `R${id}`, createdBy, publicationStatus: 'draft', isActive: true, review });
  const recipes = [
    draft('1', 'me', undefined),
    draft('2', 'me', { status: 'pending' }),
    draft('3', 'me', { status: 'rejected', rejectionReason: 'Add a photo.' }),
    draft('4', 'someone-else', { status: 'rejected', rejectionReason: 'No.' }),
    { ...draft('5', 'me'), publicationStatus: 'published' },
    { ...draft('6', 'me'), isActive: false },
  ];
  const summary = summarizeOwnRecipes(recipes, 'me');
  assert.deepEqual({ drafts: summary.drafts, pending: summary.pending, changesRequested: summary.changesRequested },
    { drafts: 1, pending: 1, changesRequested: 1 });
  assert.deepEqual(summary.attention, [{ id: '3', title: 'R3', detail: 'Add a photo.' }]);
  assert.deepEqual(summarizeOwnRecipes(recipes, null).attention, []);
  assert.equal(summarizeOwnRecipes(null, 'me').drafts, 0);
});
