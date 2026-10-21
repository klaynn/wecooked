process.env.NODE_ENV = 'test';
process.env.PORT = '4026';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.CORS_ORIGINS = 'http://localhost:5173';
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const recipes = require('../src/modules/recipes/recipe.repository');
const drafts = require('../src/modules/recipes/recipe-spice-draft.repository');
const realTransaction = drafts.transaction;
const service = require('../src/modules/recipes/recipe-spice-draft.service');
const recipeService = require('../src/modules/recipes/recipe.service');
const userService = require('../src/modules/users/user.service');
const ingredientService = require('../src/modules/ingredients/ingredient.service');
const Draft = require('../src/modules/recipes/recipe-spice-draft.model');
const { buildSpicePreview } = require('../src/modules/recipes/recipe-spice-automation.service');
const { toPublicRecipe, toStaffRecipe } = require('../src/modules/recipes/recipe.serializer');
const { spiceDraftSchemas, updateRecipeSchema } = require('../src/modules/recipes/recipe.validation');
const ID = '507f1f77bcf86cd799439099', DRAFT = '507f1f77bcf86cd799439088';
const HEAT = '507f1f77bcf86cd799439011', OTHER = '507f1f77bcf86cd799439012';
const ACTOR = { actorId: '507f1f77bcf86cd799439001', actorSessionId: '507f1f77bcf86cd799439002', role: 'moderator' };
const REV = '2026-10-17T01:00:00.000Z';
const clone = (value) => structuredClone(value);
function recipe() {
  const row = (ingredientId, quantity, unit = 'g') => ({ ingredientId: { _id: ingredientId, name: 'Synthetic catalog ingredient', isActive: true }, quantity, unit, note: null, optional: false });
  return { _id: ID, __v: 3, title: 'Synthetic staged spice recipe', description: 'Complete synthetic Filipino recipe fixture.',
    difficulty: 'easy', servings: 4, prepTimeMinutes: 0, cookTimeMinutes: 20, instructions: ['Simmer.'], dietaryTags: [],
    ingredients: [row(HEAT, 2), row(HEAT, 3), row(OTHER, 4, 'clove')],
    cooking: { schemaVersion: 1, defaultSpiceLevel: 'medium', spiceAlternatives: [],
      stepTimers: [{ stepOrder: 1, servings: 4, spiceLevel: 'medium', durationSeconds: 90 }] },
    nutrition: { schemaVersion: 1, basis: 'perServing', caloriesKcal: 100, proteinGrams: 0, carbohydrateGrams: 1, fatGrams: 2, sugarGrams: 0, fiberGrams: 0 },
    nutritionProvenance: { sourceKind: 'manual', sourceLabel: 'Synthetic test source', sourceUrl: null,
      acceptedBy: ACTOR.actorId, acceptedAt: new Date(REV) },
    isActive: true, publicationStatus: 'published', createdAt: new Date(REV), updatedAt: new Date(REV) };
}
function setup(t) {
  const store = { recipe: recipe(), draft: null, writes: 0, failReceipt: false, failRecipe: false, failAudit: false, auditCalls: [] };
  const populate = (raw) => { const result = clone(raw); for (const row of [...result.ingredients, ...(result.cooking?.spiceAlternatives || []).flatMap((a) => a.ingredients)]) {
    if (typeof row.ingredientId === 'string') row.ingredientId = { _id: row.ingredientId, name: 'Synthetic catalog ingredient', isActive: true };
  } return result; };
  t.mock.method(recipes, 'findByIdWithIngredients', async () => populate(store.recipe));
  t.mock.method(recipes, 'findRawById', async () => { const raw = clone(store.recipe); raw.ingredients = raw.ingredients.map((row) => ({ ...row, ingredientId: row.ingredientId._id || row.ingredientId })); return raw; });
  t.mock.method(ingredientService, 'findIngredientById', async (id) => ({ _id: id, isActive: true }));
  t.mock.method(drafts, 'create', async (data) => { store.draft = { ...clone(data), _id: DRAFT, createdAt: new Date(), updatedAt: new Date() }; return clone(store.draft); });
  t.mock.method(drafts, 'get', async (recipeId, draftId, actorId) => store.draft && recipeId === ID && draftId === DRAFT && actorId === store.draft.createdBy ? clone(store.draft) : null);
  t.mock.method(drafts, 'list', async (_recipeId, actorId) => store.draft?.createdBy === actorId ? [clone(store.draft)] : []);
  t.mock.method(drafts, 'replace', async (_recipe, _draft, actorId, version, fields, session) => {
    if (store.failReceipt && fields.status === 'published') throw new Error('Synthetic receipt write failure');
    if (!store.draft || store.draft.createdBy !== actorId || store.draft.version !== version || store.draft.status === 'published') return null;
    if (fields.status === 'published') assert.ok(session, 'Receipt must use the same transaction');
    store.draft = { ...store.draft, ...clone(fields), version: version + 1, updatedAt: new Date() }; return clone(store.draft);
  });
  t.mock.method(recipes, 'updateById', async (_id, ops, options) => {
    assert.ok(options.session, 'Recipe write must be inside a transaction');
    if (store.failRecipe || options.expectedRevision !== store.recipe.__v || Date.parse(options.expectedUpdatedAt) !== new Date(store.recipe.updatedAt).getTime()) return null;
    store.writes++; store.recipe = populate({ ...store.recipe, ...ops.$set, __v: store.recipe.__v + 1, updatedAt: options.nextUpdatedAt }); return clone(store.recipe);
  });
  t.mock.method(userService, 'getPublicUsersByIds', async () => []);
  t.mock.method(userService, 'buildPrivilegedAuditRow', (event, operation) => ({ _id: 'signed-row', event, operation }));
  t.mock.method(userService, 'runPrivilegedAuditInSession', async (args) => {
    store.auditCalls.push({ session: args.session, actorUserId: args.actorUserId,
      actorSessionId: args.actorSessionId, capability: args.capability, operation: args.operation, row: args.row });
    const result = await args.mutate(args.session, { _id: args.actorUserId, role: 'moderator' });
    if (store.failAudit) throw new Error('Synthetic audit insert failure');
    return result;
  });
  // A simulated transaction exercises control flow only, never proves Mongo atomicity.
  t.mock.method(drafts, 'transaction', async (work) => { const before = clone(store); try { return await work({ syntheticSession: true }); }
    catch (error) { Object.assign(store, before); throw error; } });
  return store;
}
function saveBody(raw, extra = {}) {
  const previewInput = { schemaVersion: 1, policyVersion: 'spice-suggestions-v1', expectedUpdatedAt: new Date(raw.updatedAt).toISOString(),
    baseSpiceLevel: raw.cooking?.defaultSpiceLevel || 'medium', heatUsages: [{ usageIndex: 0, ingredientId: HEAT }], targetLevels: ['mild'] };
  const preview = buildSpicePreview(ID, raw, previewInput);
  return { previewInput, previewDigest: preview.previewDigest, overrides: [], ...extra };
}
const approval = (draft, extra = {}) => ({ expectedVersion: draft.version, reviewDigest: draft.reviewDigest,
  reviewedLevels: draft.alternatives.map((value) => value.spiceLevel), acknowledgeWarnings: true, ...extra });
const publication = (draft) => ({ expectedVersion: draft.version, reviewDigest: draft.reviewDigest, confirmPublication: true });
async function approved(store) { const saved = await service.save(ID, null, saveBody(store.recipe), ACTOR); return service.approve(ID, DRAFT, approval(saved), ACTOR); }

test('private save, restore, edit and approve never modify public Recipe; exact duplicate usages and overrides survive', async (t) => {
  const store = setup(t); const before = JSON.stringify(toPublicRecipe(store.recipe, { includeCooking: true }));
  let saved = await service.save(ID, null, saveBody(store.recipe, { overrides: [{ spiceLevel: 'mild', usageIndex: 0, quantity: 0.333333333 }] }), ACTOR);
  assert.equal(saved.status, 'needs_review'); assert.equal(saved.alternatives[0].ingredients[0].quantity, 0.333333333);
  assert.equal(saved.alternatives[0].ingredients[1].quantity, 3);
  assert.deepEqual(await service.get(ID, DRAFT, ACTOR), saved); assert.equal((await service.list(ID, ACTOR)).length, 1);
  const old = saved;
  saved = await service.save(ID, DRAFT, { ...saveBody(store.recipe), expectedVersion: saved.version }, ACTOR);
  await assert.rejects(service.approve(ID, DRAFT, approval(old), ACTOR), { code: 'SPICE_DRAFT_CONFLICT' });
  saved = await service.approve(ID, DRAFT, approval(saved), ACTOR); assert.equal(saved.status, 'approved');
  assert.equal(saved.approval.actorId, ACTOR.actorId); assert.equal(store.writes, 0);
  assert.equal(JSON.stringify(toPublicRecipe(store.recipe, { includeCooking: true })), before);
  for (const serializer of [toPublicRecipe, toStaffRecipe]) assert.equal(JSON.stringify(serializer({ ...store.recipe, spiceDraft: store.draft }, { includeCooking: true })).includes('reviewDigest'), false);
});

test('explicit publish reuses Recipe CAS, preserves defaults/nutrition/timers/status, and retries exactly once', async (t) => {
  const store = setup(t); const original = clone(store.recipe); const saved = await approved(store); const body = publication(saved);
  const result = await service.publish(ID, DRAFT, body, ACTOR);
  assert.equal(result.spiceDraft.status, 'published'); assert.equal(store.writes, 1);
  assert.equal(store.auditCalls.length, 1);
  assert.equal(store.auditCalls[0].capability, 'catalog.write');
  assert.equal(store.auditCalls[0].actorSessionId, ACTOR.actorSessionId);
  assert.equal(store.auditCalls[0].row.event.eventType, 'catalog.recipe.updated');
  assert.equal(store.auditCalls[0].row.event.targetType, 'recipe');
  assert.equal(store.auditCalls[0].row.event.targetId, ID);
  assert.deepEqual(store.auditCalls[0].row.event.metadata, {});
  assert.equal(store.auditCalls[0].session.syntheticSession, true);
  assert.equal(store.recipe.__v, 4); assert.ok(new Date(store.recipe.updatedAt) > new Date(original.updatedAt));
  for (const field of ['ingredients', 'nutrition', 'instructions', 'servings', 'prepTimeMinutes', 'cookTimeMinutes', 'publicationStatus']) assert.deepEqual(store.recipe[field], original[field]);
  assert.deepEqual(store.recipe.cooking.stepTimers, original.cooking.stepTimers);
  assert.equal(toPublicRecipe(store.recipe, { includeCooking: true }).cooking.spiceAlternatives[0].spiceLevel, 'mild');
  const shopping = await recipeService.resolveShoppingRecipeSelection(ID, { servings: 8, spiceLevel: 'mild', expectedRecipeUpdatedAt: new Date(store.recipe.updatedAt).toISOString() });
  assert.equal(shopping.ingredients[0].quantity, 2);
  assert.equal(shopping.ingredients[1].quantity, 6);
  assert.equal((await service.publish(ID, DRAFT, body, ACTOR)).spiceDraft.publication.recipeUpdatedAt, result.spiceDraft.publication.recipeUpdatedAt);
  assert.equal(store.writes, 1);
  assert.equal(store.auditCalls.length, 1, 'identical receipt retry must not create a second event');
  await assert.rejects(service.publish(ID, DRAFT, { ...body, expectedVersion: 0 }, ACTOR), { code: 'SPICE_DRAFT_CONFLICT' });
  await assert.rejects(service.save(ID, DRAFT, { ...saveBody(original), expectedVersion: result.spiceDraft.version }, ACTOR), { code: 'SPICE_DRAFT_IMMUTABLE' });
});

test('transaction callback retry reuses one preallocated audit row and commits one Recipe mutation and receipt', async (t) => {
  const store = setup(t); const saved = await approved(store); const body = publication(saved);
  const session = { syntheticSession: true };
  t.mock.method(drafts, 'transaction', async (work) => {
    const beforeAttempt = clone(store);
    await work(session);
    const firstAttemptRow = store.auditCalls[0].row;
    Object.assign(store, beforeAttempt); // Model an aborted callback attempt.
    const committed = await work(session);
    assert.equal(store.auditCalls.length, 1);
    assert.equal(store.auditCalls[0].row, firstAttemptRow);
    return committed;
  });
  await service.publish(ID, DRAFT, body, ACTOR);
  assert.equal(store.writes, 1);
  assert.equal(store.draft.status, 'published');
});

test('applying to a Draft does not publish the recipe or bypass readiness', async (t) => {
  const store = setup(t); store.recipe.publicationStatus = 'draft'; const saved = await approved(store);
  await service.publish(ID, DRAFT, publication(saved), ACTOR); assert.equal(store.recipe.publicationStatus, 'draft');
});

for (const field of ['updatedAt', '__v', 'isActive', 'ingredient']) test(`approval and publication revalidate changed ${field}`, async (t) => {
  const store = setup(t); const saved = await approved(store);
  if (field === 'updatedAt') store.recipe.updatedAt = new Date('2026-10-18T01:00:00Z');
  if (field === '__v') store.recipe.__v++;
  if (field === 'isActive') store.recipe.isActive = false;
  if (field === 'ingredient') store.recipe.ingredients[0].ingredientId.isActive = false;
  await assert.rejects(service.publish(ID, DRAFT, publication(saved), ACTOR)); assert.equal(store.writes, 0);
});

test('review digest, per-level review, removals and legacy anchor need explicit server-checked acknowledgement', async (t) => {
  const store = setup(t); let saved = await service.save(ID, null, saveBody(store.recipe), ACTOR);
  for (const extra of [{ reviewDigest: '0'.repeat(64) }, { reviewedLevels: ['hot'] }, { reviewedLevels: ['mild', 'mild'] }]) {
    await assert.rejects(service.approve(ID, DRAFT, approval(saved, extra), ACTOR), { code: 'SPICE_REVIEW_REQUIRED' });
  }
  const body = saveBody(store.recipe); body.previewInput.targetLevels = ['none']; body.previewDigest = buildSpicePreview(ID, store.recipe, body.previewInput).previewDigest;
  saved = await service.save(ID, DRAFT, { ...body, expectedVersion: saved.version }, ACTOR);
  await assert.rejects(service.approve(ID, DRAFT, approval(saved), ACTOR), { code: 'SPICE_REVIEW_REQUIRED' });
  assert.equal((await service.approve(ID, DRAFT, approval(saved, { confirmRemovals: true }), ACTOR)).status, 'approved');
  store.recipe.cooking = null; store.draft = null;
  saved = await service.save(ID, null, saveBody(store.recipe), ACTOR);
  await assert.rejects(service.approve(ID, DRAFT, approval(saved), ACTOR), { code: 'SPICE_REVIEW_REQUIRED' });
  assert.equal((await service.approve(ID, DRAFT, approval(saved, { confirmBaseline: true }), ACTOR)).status, 'approved');
});

test('unreviewed publish, stale digest, protected variants, unsupported quantities and forged overrides are rejected', async (t) => {
  const store = setup(t); const body = saveBody(store.recipe); const saved = await service.save(ID, null, body, ACTOR);
  await assert.rejects(service.publish(ID, DRAFT, publication(saved), ACTOR), { code: 'SPICE_APPROVAL_REQUIRED' });
  await assert.rejects(service.save(ID, null, { ...body, previewDigest: '0'.repeat(64) }, ACTOR), { code: 'SPICE_PREVIEW_STALE' });
  for (const override of [{ spiceLevel: 'mild', usageIndex: 1, quantity: 8 }, { spiceLevel: 'hot', usageIndex: 0, quantity: 8 }, { spiceLevel: 'mild', usageIndex: 0, quantity: 0 }]) {
    await assert.rejects(service.save(ID, null, { ...body, overrides: [override] }, ACTOR), { code: 'VALIDATION_ERROR' });
  }
  store.recipe.cooking.spiceAlternatives = [{ spiceLevel: 'mild', ingredients: clone(store.recipe.ingredients) }];
  await assert.rejects(service.save(ID, null, saveBody(store.recipe), ACTOR), { code: 'SPICE_SUGGESTION_UNSUPPORTED' });
  store.recipe.cooking.spiceAlternatives = []; store.recipe.ingredients[0].unit = 'toTaste'; delete store.recipe.ingredients[0].quantity;
  await assert.rejects(service.save(ID, null, saveBody(store.recipe), ACTOR), { code: 'SPICE_SUGGESTION_UNSUPPORTED' });
});

test('existing authored alternatives remain byte-for-byte in the appended cooking profile', async (t) => {
  const store = setup(t); store.recipe.cooking.spiceAlternatives = [{ spiceLevel: 'hot', ingredients: clone(store.recipe.ingredients) }];
  const original = clone(store.recipe.cooking.spiceAlternatives[0]); const saved = await approved(store);
  await service.publish(ID, DRAFT, publication(saved), ACTOR); assert.deepEqual(store.recipe.cooking.spiceAlternatives[0], original);
});

for (const kind of ['receipt', 'Recipe CAS', 'audit insert', 'unknown commit']) test(`simulated ${kind} failure fails closed and permits reconciliation; not Mongo proof`, async (t) => {
  const store = setup(t); const saved = await approved(store); const body = publication(saved);
  if (kind === 'receipt') store.failReceipt = true;
  if (kind === 'Recipe CAS') store.failRecipe = true;
  if (kind === 'audit insert') store.failAudit = true;
  if (kind === 'unknown commit') t.mock.method(drafts, 'transaction', async () => { throw new Error('Synthetic unknown commit result'); });
  await assert.rejects(service.publish(ID, DRAFT, body, ACTOR)); assert.equal(store.writes, 0); assert.equal(store.draft.status, 'approved');
  assert.equal(store.recipe.cooking.spiceAlternatives.length, 0);
});

test('stale private drafts are readable but cannot be rebased by an ordinary update; concurrent saves conflict', async (t) => {
  const store = setup(t); const body = saveBody(store.recipe); const saved = await service.save(ID, null, body, ACTOR);
  const results = await Promise.allSettled([0, 1].map(() => service.save(ID, DRAFT, { ...body, expectedVersion: saved.version }, ACTOR)));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1); assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'SPICE_DRAFT_CONFLICT');
  store.recipe.__v++; assert.equal((await service.get(ID, DRAFT, ACTOR)).stale, true);
  await assert.rejects(service.save(ID, DRAFT, { ...body, expectedVersion: store.draft.version }, ACTOR), { code: 'RECIPE_STALE' });
});

test('lost commit acknowledgement is reconciled by immutable receipt without a second Recipe write', async (t) => {
  const store = setup(t); const saved = await approved(store); const body = publication(saved);
  const execute = drafts.transaction; let first = true;
  t.mock.method(drafts, 'transaction', async (work) => { const result = await execute(work);
    if (first) { first = false; throw new Error('Synthetic lost acknowledgement after commit'); } return result; });
  await assert.rejects(service.publish(ID, DRAFT, body, ACTOR), { code: 'SPICE_PUBLICATION_UNAVAILABLE' });
  store.recipe.isActive = false; // Later archival must not hide the committed receipt.
  assert.equal((await service.get(ID, DRAFT, ACTOR)).status, 'published');
  assert.equal((await service.publish(ID, DRAFT, body, ACTOR)).spiceDraft.status, 'published'); assert.equal(store.writes, 1);
});

test('concurrent approvals conflict and edits invalidate previously approved content', async (t) => {
  const store = setup(t); const saved = await service.save(ID, null, saveBody(store.recipe), ACTOR);
  const results = await Promise.allSettled([0, 1].map(() => service.approve(ID, DRAFT, approval(saved), ACTOR)));
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const edited = await service.save(ID, DRAFT, { ...saveBody(store.recipe), expectedVersion: store.draft.version }, ACTOR);
  assert.equal(edited.status, 'needs_review'); assert.equal(edited.approval, null);
  await assert.rejects(service.publish(ID, DRAFT, publication(edited), ACTOR), { code: 'SPICE_APPROVAL_REQUIRED' });
});

test('transaction repository requests snapshot/majority, propagates failure and always closes its session', async (t) => {
  const mongoose = require('mongoose'); let ended = 0; let options;
  const session = { withTransaction: async (fn, value) => { options = value; return fn(); }, endSession: async () => { ended++; } };
  t.mock.method(mongoose, 'startSession', async () => session);
  assert.equal(await realTransaction(async (actual) => { assert.equal(actual, session); return 'ok'; }), 'ok');
  assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' });
  await assert.rejects(realTransaction(async () => { throw new Error('Synthetic abort'); })); assert.equal(ended, 2);
});

test('strict inputs reject owner/status/list injection and private fields cannot enter normal Recipe PATCH', () => {
  const body = saveBody(recipe());
  for (const field of ['createdBy', 'status', 'approval', 'alternatives']) assert.equal(spiceDraftSchemas.create.safeParse({ params: { recipeId: ID }, query: {}, body: { ...body, [field]: 'forged' } }).success, false);
  assert.equal(updateRecipeSchema.safeParse({ params: { recipeId: ID }, body: { spiceDraft: body, expectedUpdatedAt: REV } }).success, false);
  assert.equal(Draft.schema.options.autoIndex, false); assert.equal(Draft.schema.options.autoCreate, false);
  assert.equal(Draft.schema.options.collection, 'recipe_spice_drafts'); assert.equal(Draft.schema.indexes().some(([, options]) => options.expireAfterSeconds !== undefined), false);
});

test('staff ownership prevents different-account access; consumer and read-only admin routes deny before database lookup', async (t) => {
  const store = setup(t); await approved(store);
  const stranger = { ...ACTOR, actorId: OTHER };
  assert.deepEqual(await service.list(ID, stranger), []);
  await assert.rejects(service.get(ID, DRAFT, stranger), { code: 'SPICE_DRAFT_NOT_FOUND' });
  for (const role of ['user', 'admin']) await assert.rejects(service.list(ID, { ...ACTOR, role }), { code: 'FORBIDDEN' });
  const { createApp } = require('../src/app'); const app = createApp();
  const users = require('../src/modules/users/user.repository'); const sessions = require('../src/modules/sessions/session.repository');
  const { signAccessToken } = require('../src/shared/security/access-token');
  t.mock.method(sessions, 'findActiveById', async () => ({ userId: ACTOR.actorId, revokedAt: null }));
  let role = 'user'; t.mock.method(users, 'findById', async () => ({ _id: ACTOR.actorId, role, status: 'active' }));
  const endpoints = [['get', ''], ['post', ''], ['get', `/${DRAFT}`], ['patch', `/${DRAFT}`], ['post', `/${DRAFT}/approve`], ['post', `/${DRAFT}/publish`]];
  for (role of ['user', 'admin']) {
    const token = signAccessToken({ userId: ACTOR.actorId, role, sessionId: DRAFT });
    for (const [method, suffix] of endpoints) {
      await request(app)[method](`/api/v1/recipes/${ID}/spice-drafts${suffix}`).expect(401);
      await request(app)[method](`/api/v1/recipes/${ID}/spice-drafts${suffix}`).set('Authorization', `Bearer ${token}`).send({}).expect(403);
    }
  }
  role = 'moderator'; const token = signAccessToken({ userId: ACTOR.actorId, role, sessionId: DRAFT });
  const response = await request(app).get(`/api/v1/recipes/${ID}/spice-drafts/${DRAFT}`).set('Authorization', `Bearer ${token}`).expect(200);
  assert.equal(response.body.data.spiceDraft.status, 'approved'); assert.equal(response.headers['cache-control'], 'private, no-store');
  const base = `/api/v1/recipes/${ID}/spice-drafts`;
  const saved = await request(app).post(base).set('Authorization', `Bearer ${token}`).send(saveBody(store.recipe)).expect(201);
  const edited = await request(app).patch(`${base}/${DRAFT}`).set('Authorization', `Bearer ${token}`)
    .send({ ...saveBody(store.recipe), expectedVersion: saved.body.data.spiceDraft.version }).expect(200);
  const accepted = await request(app).post(`${base}/${DRAFT}/approve`).set('Authorization', `Bearer ${token}`)
    .send(approval(edited.body.data.spiceDraft)).expect(200);
  assert.equal(store.recipe.cooking.spiceAlternatives.length, 0);
  const body = publication(accepted.body.data.spiceDraft);
  await request(app).post(`${base}/${DRAFT}/publish`).set('Authorization', `Bearer ${token}`)
    .send({ ...body, confirmPublication: false }).expect(400);
  const released = await request(app).post(`${base}/${DRAFT}/publish`).set('Authorization', `Bearer ${token}`).send(body).expect(200);
  assert.equal(released.body.data.recipe.cooking.spiceAlternatives[0].spiceLevel, 'mild');
  assert.equal(released.body.data.spiceDraft.status, 'published');
  const list = await request(app).get(base).set('Authorization', `Bearer ${token}`).expect(200);
  assert.equal(list.body.data.spiceDrafts[0].status, 'published');
  role = 'user';
  const consumerToken = signAccessToken({ userId: ACTOR.actorId, role, sessionId: DRAFT });
  const publicResult = await request(app).get(`/api/v1/recipes/${ID}`).set('Authorization', `Bearer ${consumerToken}`).expect(200);
  assert.equal(publicResult.body.data.recipe.cooking.spiceAlternatives[0].spiceLevel, 'mild');
  assert.equal(JSON.stringify(publicResult.body.data).includes('reviewDigest'), false);
});
