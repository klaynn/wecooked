import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import {
  completionMessage,
  describeProbation,
  describeProbationProgress,
  isLockedForReview,
  reviewState,
} from '../src/moderatorProbation.js';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root: adminRoot, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});
const recipeApi = await server.ssrLoadModule('/src/recipeApi.js');
test.after(async () => { await server.close(); });

const realFetch = global.fetch;
test.afterEach(() => { global.fetch = realFetch; });

function stub(status, body) {
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return calls;
}

const active = { active: true, approvedRecipes: 3, required: 10 };
const done = { active: false, approvedRecipes: 10, required: 10 };

test('probation is described as progress while active and silent otherwise', () => {
  assert.equal(describeProbation(active), '3 of 10 recipes approved');
  assert.equal(describeProbation({ ...active, approvedRecipes: 0 }), '0 of 10 recipes approved');
  assert.equal(describeProbation(done), null);
  assert.equal(describeProbation(null), null);
  assert.equal(describeProbation(undefined), null);
});

test('the Staff tab line distinguishes probation, completion and moderators with no record', () => {
  assert.equal(describeProbationProgress(active), 'On probation: 3 of 10 recipes approved');
  assert.equal(describeProbationProgress(done), 'Probation complete');
  assert.equal(describeProbationProgress(null), null);
});

test('only a draft with a pending or rejected review shows a review state', () => {
  const draft = (review) => ({ publicationStatus: 'draft', review });
  assert.deepEqual(reviewState(draft({ status: 'pending' })), {
    kind: 'pending', label: 'Pending review', detail: 'Waiting for an admin to review it.',
  });
  assert.deepEqual(reviewState(draft({ status: 'rejected', rejectionReason: 'Add allergens.' })), {
    kind: 'rejected', label: 'Changes requested', detail: 'Add allergens.',
  });
  assert.equal(reviewState(draft({ status: 'rejected' })).detail, 'An admin asked for changes.');
  assert.equal(reviewState(draft({ status: 'approved' })), null);
  assert.equal(reviewState(draft(null)), null);
  assert.equal(reviewState({ publicationStatus: 'published', review: { status: 'approved' } }), null);
  assert.equal(reviewState({ publicationStatus: 'published', review: { status: 'pending' } }), null, 'review is only meaningful on drafts');
  assert.equal(reviewState(null), null);
});

test('a recipe awaiting review is locked for every moderator, not only its author', () => {
  const pending = { publicationStatus: 'draft', review: { status: 'pending' } };
  const rejected = { publicationStatus: 'draft', review: { status: 'rejected' } };
  assert.equal(isLockedForReview(pending), true);
  assert.equal(isLockedForReview({ publicationStatus: 'published', review: { status: 'pending' } }), false);
  assert.equal(isLockedForReview(rejected), false, 'a rejected recipe is editable so it can be resubmitted');
  assert.equal(isLockedForReview({ publicationStatus: 'draft' }), false);
  assert.equal(isLockedForReview(null), false);
});

test('finishing the authoring flow says submitted or published, truthfully', () => {
  assert.equal(completionMessage({ title: 'Adobo', publicationStatus: 'draft', review: { status: 'pending' } }), 'Adobo was submitted for review.');
  assert.equal(completionMessage({ title: 'Adobo', publicationStatus: 'published' }), 'Adobo was published.');
  assert.equal(completionMessage({ title: 'Adobo', publicationStatus: 'published', review: { status: 'approved' } }), 'Adobo was published.');
});

test('the review queue client sends bounded paging and returns recipes with pagination', async () => {
  const calls = stub(200, { success: true, data: { recipes: [{ id: 'r1' }], pagination: { total: 1 } } });
  assert.deepEqual(await recipeApi.listRecipeReviewQueue({ page: 2, limit: 5 }), {
    recipes: [{ id: 'r1' }], pagination: { total: 1 },
  });
  assert.match(calls[0].url, /\/recipes\/review-queue\?/);
  assert.match(calls[0].url, /page=2/);
  assert.match(calls[0].url, /limit=5/);
  stub(200, { success: true, data: {} });
  assert.deepEqual(await recipeApi.listRecipeReviewQueue(), { recipes: [], pagination: null });
});

test('approve and reject decisions are bound to the exact version and send nothing else', async () => {
  let calls = stub(200, { success: true, data: { recipe: { id: 'r 1' } } });
  await recipeApi.approveRecipeReview('r 1', '2026-10-20T01:02:03.000Z');
  assert.ok(calls[0].url.endsWith('/recipes/review-queue/r%201/approve'));
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { expectedUpdatedAt: '2026-10-20T01:02:03.000Z' });

  calls = stub(200, { success: true, data: { recipe: { id: 'r1' } } });
  await recipeApi.rejectRecipeReview('r1', '2026-10-20T01:02:03.000Z', '  Add the allergen details.  ');
  assert.ok(calls[0].url.endsWith('/recipes/review-queue/r1/reject'));
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    expectedUpdatedAt: '2026-10-20T01:02:03.000Z', reason: 'Add the allergen details.',
  });
});

test('submitting for review posts the same body publish uses to the dedicated endpoint', async () => {
  const calls = stub(200, { success: true, data: { recipe: { id: 'r1', review: { status: 'pending' } } } });
  const body = { confirmFilipinoCuisine: true, expectedUpdatedAt: '2026-10-20T01:02:03.000Z' };
  const recipe = await recipeApi.submitRecipeForReview('r1', body);
  assert.equal(recipe.review.status, 'pending');
  assert.ok(calls[0].url.endsWith('/recipes/r1/submit-review'));
  assert.deepEqual(JSON.parse(calls[0].init.body), body);
});
