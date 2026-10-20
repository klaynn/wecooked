process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { MODERATOR_PROBATION_APPROVED_RECIPES } = require('@wecooked/contracts');
const { moderatorProbationState } = require('../src/modules/users/moderator-probation');
const userRepository = require('../src/modules/users/user.repository');
const userService = require('../src/modules/users/user.service');
const User = require('../src/modules/users/user.model');
const Recipe = require('../src/modules/recipes/recipe.model');
const recipeRepository = require('../src/modules/recipes/recipe.repository');
const { toStaffRecipe, toReviewQueueItem } = require('../src/modules/recipes/recipe.serializer');
const { toAdminApplication } = require('../src/modules/moderator-applications/moderator-application.serializer');
const { operationFor } = require('../src/middleware/require-capability.middleware');

const started = new Date('2026-10-01T00:00:00Z');

test('probation lasts until ten recipes are approved', () => {
  assert.equal(MODERATOR_PROBATION_APPROVED_RECIPES, 10);
  const state = (role, moderatorProbation) => moderatorProbationState({ role, moderatorProbation });
  assert.deepEqual(state('moderator', { startedAt: started, approvedRecipes: 0 }), { active: true, approvedRecipes: 0, required: 10 });
  assert.deepEqual(state('moderator', { startedAt: started, approvedRecipes: 9 }), { active: true, approvedRecipes: 9, required: 10 });
  assert.deepEqual(state('moderator', { startedAt: started, approvedRecipes: 10 }), { active: false, approvedRecipes: 10, required: 10 });
  assert.deepEqual(state('moderator', { startedAt: started, approvedRecipes: 25 }), { active: false, approvedRecipes: 25, required: 10 });
});

test('moderators promoted before probation existed, and everyone else, are never on probation', () => {
  const inactive = { active: false, approvedRecipes: null, required: 10 };
  assert.deepEqual(moderatorProbationState({ role: 'moderator' }), inactive);
  assert.deepEqual(moderatorProbationState({ role: 'moderator', moderatorProbation: {} }), inactive);
  assert.deepEqual(moderatorProbationState({ role: 'admin', moderatorProbation: { startedAt: started, approvedRecipes: 0 } }), inactive);
  assert.deepEqual(moderatorProbationState({ role: 'user', moderatorProbation: { startedAt: started, approvedRecipes: 0 } }), inactive);
  assert.deepEqual(moderatorProbationState(null), inactive);
  assert.deepEqual(moderatorProbationState(undefined), inactive);
});

test('a malformed counter fails safe to the start of probation, never to graduation', () => {
  for (const approvedRecipes of [undefined, null, -1, 1.5, '9', NaN]) {
    const state = moderatorProbationState({ role: 'moderator', moderatorProbation: { startedAt: started, approvedRecipes } });
    assert.equal(state.active, true, String(approvedRecipes));
    assert.equal(state.approvedRecipes, 0, String(approvedRecipes));
  }
});

test('the user model stores probation as a counted subdocument with no id', () => {
  const user = new User({ name: 'M', email: 'm@gmail.com', passwordHash: 'h', role: 'moderator',
    moderatorProbation: { startedAt: started } });
  assert.equal(user.moderatorProbation.approvedRecipes, 0);
  assert.equal(user.moderatorProbation._id, undefined);
  const bad = new User({ name: 'M', email: 'm@gmail.com', passwordHash: 'h', moderatorProbation: { startedAt: started, approvedRecipes: -1 } });
  assert.ok(bad.validateSync().errors['moderatorProbation.approvedRecipes']);
  const noStart = new User({ name: 'M', email: 'm@gmail.com', passwordHash: 'h', moderatorProbation: { approvedRecipes: 1 } });
  assert.ok(noStart.validateSync().errors['moderatorProbation.startedAt']);
});

test('the user service reads probation from the stored user and counts approvals for active moderators only', async (t) => {
  t.mock.method(userRepository, 'findById', async () => ({ role: 'moderator', moderatorProbation: { startedAt: started, approvedRecipes: 4 } }));
  assert.deepEqual(await userService.getModeratorProbation('u1'), { active: true, approvedRecipes: 4, required: 10 });

  const session = { marker: 'tx' };
  const seen = [];
  let submitter = { _id: 'm1' };
  t.mock.method(userRepository, 'findActiveModeratorById', async (id, s) => { seen.push(['find', id, s]); return submitter; });
  t.mock.method(userRepository, 'incrementModeratorApprovedRecipes', async (id, s) => { seen.push(['inc', id, s]); });
  assert.equal(await userService.recordApprovedModeratorRecipe('m1', session), true);
  assert.deepEqual(seen, [['find', 'm1', session], ['inc', 'm1', session]]);
  seen.length = 0;
  submitter = null;
  assert.equal(await userService.recordApprovedModeratorRecipe('m1', session), false);
  assert.deepEqual(seen, [['find', 'm1', session]]);
});

test('counting an approval is a conditional increment that skips moderators without a probation record', async (t) => {
  let call;
  t.mock.method(User, 'findOneAndUpdate', (...args) => { call = args; return Promise.resolve({}); });
  const session = { marker: 'tx' };
  await userRepository.incrementModeratorApprovedRecipes('m1', session);
  assert.deepEqual(call[0], { _id: 'm1', role: 'moderator', 'moderatorProbation.startedAt': { $exists: true } });
  assert.deepEqual(call[1], { $inc: { 'moderatorProbation.approvedRecipes': 1 } });
  assert.equal(call[2].session, session);
});

// ---- recipe review writes ---------------------------------------------------------

function captureRecipeWrite(t) {
  const calls = [];
  const chain = { populate() { return this; } };
  t.mock.method(Recipe, 'findOneAndUpdate', (...args) => { calls.push(args); return chain; });
  return calls;
}
const base = {
  actorId: 'a1', expectedUpdatedAt: '2026-10-20T01:00:00.000Z', expectedRevision: 3,
  nextUpdatedAt: new Date('2026-10-20T02:00:00.000Z'), session: { marker: 'tx' },
};

test('submitting for review needs an active, un-pending draft at the exact revision and keeps it a draft', (t) => {
  const calls = captureRecipeWrite(t);
  recipeRepository.submitForReviewById('r1', { ...base, submittedAt: new Date('2026-10-20T01:30:00Z') });
  const [filter, update, options] = calls[0];
  assert.deepEqual(filter, {
    _id: 'r1', __v: 3, updatedAt: new Date('2026-10-20T01:00:00.000Z'),
    isActive: true, publicationStatus: 'draft', 'review.status': { $ne: 'pending' },
  });
  assert.equal('publicationStatus' in update.$set, false, 'submitting must never publish');
  assert.deepEqual(update.$set.review, { status: 'pending', submittedAt: new Date('2026-10-20T01:30:00Z'), submittedBy: 'a1' });
  assert.deepEqual(update.$inc, { __v: 1 });
  assert.equal(options.session, base.session);
  assert.equal(options.returnDocument, 'after');
});

test('approving publishes only a pending draft, records the reviewer, and bumps the revision', (t) => {
  const calls = captureRecipeWrite(t);
  const when = new Date('2026-10-20T03:00:00Z');
  recipeRepository.approveReviewById('r1', {
    ...base, publishedAt: when, reviewedAt: when, imageUrlIsPublicHttps: true, nutritionSourceUrlIsPublicHttps: false,
  });
  const [filter, update] = calls[0];
  assert.equal(filter.publicationStatus, 'draft');
  assert.equal(filter['review.status'], 'pending');
  assert.equal(filter.isActive, true);
  assert.equal(filter.__v, 3);
  assert.equal(update.$set.publicationStatus, 'published');
  assert.equal(update.$set.publishedBy, 'a1');
  assert.equal(update.$set['review.status'], 'approved');
  assert.equal(update.$set['review.reviewedBy'], 'a1');
  assert.deepEqual(update.$inc, { __v: 1 });
});

test('rejecting keeps the recipe a draft, records why, and leaves the author as the last editor', (t) => {
  const calls = captureRecipeWrite(t);
  recipeRepository.rejectReviewById('r1', { ...base, reason: 'Add allergens', reviewedAt: new Date('2026-10-20T03:00:00Z') });
  const [filter, update] = calls[0];
  assert.equal(filter['review.status'], 'pending');
  assert.equal(filter.publicationStatus, 'draft');
  assert.equal('publicationStatus' in update.$set, false);
  assert.equal('updatedBy' in update.$set, false);
  assert.equal(update.$set['review.status'], 'rejected');
  assert.equal(update.$set['review.rejectionReason'], 'Add allergens');
  assert.deepEqual(update.$inc, { __v: 1 });
});

test('the queue lists only active pending drafts, oldest submission first', (t) => {
  const steps = [];
  const query = {
    sort(v) { steps.push(['sort', v]); return this; },
    skip(v) { steps.push(['skip', v]); return this; },
    limit(v) { steps.push(['limit', v]); return this; },
    select(v) { steps.push(['select', v]); return this; },
    populate(v) { steps.push(['populate', v]); return this; },
  };
  let filter;
  t.mock.method(Recipe, 'find', (f) => { filter = f; return query; });
  t.mock.method(Recipe, 'countDocuments', (f) => { steps.push(['count', f]); return Promise.resolve(0); });
  recipeRepository.findPendingReview({ skip: 20, limit: 10 });
  recipeRepository.countPendingReview();
  assert.deepEqual(filter, { publicationStatus: 'draft', isActive: true, 'review.status': 'pending' });
  assert.deepEqual(steps.find(([name]) => name === 'sort')[1], { 'review.submittedAt': 1, _id: 1 });
  assert.ok(!steps.find(([name]) => name === 'select')[1].includes('ingredients'));
  assert.deepEqual(steps.find(([name]) => name === 'count')[1], filter);
});

test('the recipe schema carries the review record and leaves consumer visibility untouched', () => {
  assert.deepEqual(Recipe.PUBLICATION_STATUSES, ['draft', 'published']);
  const recipe = new Recipe({ title: 'x', review: { status: 'pending', submittedAt: new Date() } });
  assert.equal(recipe.review.status, 'pending');
  assert.equal(recipe.review._id, undefined);
  assert.ok(new Recipe({ title: 'x', review: { status: 'bogus' } }).validateSync().errors['review.status']);
  assert.ok(new Recipe({ title: 'x', review: { status: 'rejected', rejectionReason: 'x'.repeat(501) } })
    .validateSync().errors['review.rejectionReason']);
});

test('staff recipes expose the review record; public recipes never do', () => {
  const stored = {
    _id: 'r1', title: 'Adobo', ingredients: [], instructions: [], dietaryTags: [], isActive: true,
    publicationStatus: 'draft',
    review: { status: 'rejected', submittedBy: 'm1', reviewedBy: 'a1', rejectionReason: 'Add allergens',
      submittedAt: new Date('2026-10-20T01:00:00Z'), reviewedAt: new Date('2026-10-20T02:00:00Z') },
  };
  assert.deepEqual(toStaffRecipe(stored).review, {
    status: 'rejected', submittedAt: stored.review.submittedAt, submittedBy: 'm1',
    reviewedAt: stored.review.reviewedAt, reviewedBy: 'a1', rejectionReason: 'Add allergens',
  });
  assert.equal(toStaffRecipe({ ...stored, review: undefined }).review, null);
  assert.equal(JSON.stringify(require('../src/modules/recipes/recipe.serializer').toPublicRecipe(stored)).includes('Add allergens'), false);
});

test('a queue row carries the submitter name but no recipe body', () => {
  const row = toReviewQueueItem({
    _id: 'r1', title: 'Adobo', region: 'luzon', category: 'main', imageUrl: 'https://x/y.jpg',
    updatedAt: new Date('2026-10-20T01:00:00Z'), ingredients: [{ secret: 1 }], instructions: ['secret'],
    review: { submittedAt: new Date('2026-10-20T00:30:00Z'), submittedBy: { _id: 'm1', name: 'Mia' } },
  });
  assert.deepEqual(Object.keys(row).sort(), ['category', 'id', 'imageUrl', 'region', 'submittedAt', 'submittedBy', 'title', 'updatedAt']);
  assert.deepEqual(row.submittedBy, { id: 'm1', name: 'Mia' });
});

// ---- admin application list ------------------------------------------------------

test('the Staff tab sees probation progress only for current moderators who have a record', () => {
  const application = (applicant) => toAdminApplication({
    _id: 'a1', status: 'approved', createdAt: started, userId: { _id: 'u1', name: 'M', email: 'm@gmail.com', ...applicant },
  });
  assert.deepEqual(
    application({ role: 'moderator', moderatorProbation: { startedAt: started, approvedRecipes: 4 } }).applicant.probation,
    { active: true, approvedRecipes: 4, required: 10 }
  );
  assert.equal(application({ role: 'moderator' }).applicant.probation, null, 'promoted before probation existed');
  assert.equal(application({ role: 'user' }).applicant.probation, null, 'demoted since');
});

test('review decisions are mapped to their own denial operation, separate from authoring', () => {
  const post = (path, capability) => operationFor({ method: 'POST', originalUrl: path }, capability);
  assert.equal(post('/api/v1/recipes/review-queue/507f1f77bcf86cd799439201/approve', 'catalog.review'), 'CATALOG_RECIPE_REVIEW');
  assert.equal(post('/api/v1/recipes/review-queue/507f1f77bcf86cd799439201/reject', 'catalog.review'), 'CATALOG_RECIPE_REVIEW');
  assert.equal(post('/api/v1/recipes/review-queue/x/other', 'catalog.review'), null);
  assert.equal(operationFor({ method: 'GET', originalUrl: '/api/v1/recipes/review-queue' }, 'catalog.review'), null);
  assert.equal(post('/api/v1/recipes/507f1f77bcf86cd799439201/submit-review', 'catalog.write'), 'CATALOG_RECIPE_WRITE');
});

test('a recipe awaiting review or rejected can never match the consumer visibility filter', () => {
  const { consumerPublicationFilter } = require('../src/modules/recipes/recipe.visibility');
  const filter = consumerPublicationFilter();
  const matches = (doc) => (filter.$or || []).some((clause) => Object.entries(clause).every(([key, rule]) => {
    const value = doc[key];
    if (rule && typeof rule === 'object' && '$exists' in rule) return (value !== undefined) === rule.$exists;
    return value === rule;
  }));
  for (const review of [{ status: 'pending' }, { status: 'rejected' }]) {
    assert.equal(matches({ publicationStatus: 'draft', review }), false, review.status);
  }
  assert.equal(matches({ publicationStatus: 'published', review: { status: 'approved' } }), true);
  assert.equal(matches({}), true, 'legacy recipes without a publication status stay visible');
});
