'use strict';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'staff-audit1-s3-mongo-test-secret-at-least-32-chars';
if (process.env.STAFF_AUDIT1_S3_MONGO_QA !== '1') {
  require('node:test')('S3 isolated replica-set route suite', {
    skip: 'Explicit STAFF_AUDIT1_S3_MONGO_QA=1 and the loopback replica-set URI are required',
  }, () => {});
  return;
}
process.env.MONGODB_URI = require('./helpers/staff-audit1-s3-mongo-target').isolatedTarget();

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const request = require('supertest');
const { createApp } = require('../src/app');
const User = require('../src/modules/users/user.model');
const Session = require('../src/modules/sessions/session.model');
const AuditLog = require('../src/modules/audit/audit-log.model');
const auditService = require('../src/modules/audit/audit.service');
const Ingredient = require('../src/modules/ingredients/ingredient.model');
const Recipe = require('../src/modules/recipes/recipe.model');
const RecipeSpiceDraft = require('../src/modules/recipes/recipe-spice-draft.model');
const Substitution = require('../src/modules/substitutions/substitution.model');
const { signAccessToken } = require('../src/shared/security/access-token');
const { isolatedTarget, DATABASE } = require('./helpers/staff-audit1-s3-mongo-target');

const app = createApp();
const moderatorId = new mongoose.Types.ObjectId();
const sessionId = new mongoose.Types.ObjectId();
const seedIngredientIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
const createdIngredientIds = [];
const createdRecipeIds = [];
const createdSpiceDraftIds = [];
const createdSubstitutionIds = [];
const token = signAccessToken({ userId: String(moderatorId), sessionId: String(sessionId), role: 'moderator' });
const api = (method, path) => request(app)[method](path).set('Authorization', `Bearer ${token}`);

test.before(async () => {
  const uri = isolatedTarget();
  assert.equal(new URL(uri).pathname.slice(1), DATABASE);
  await mongoose.connect(uri, { autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.equal(hello.setName, 'wc_acceptance', 'Single-node replica set is required.');
  await Promise.all([User.createIndexes(), Session.createIndexes(), AuditLog.createIndexes(),
    Ingredient.createIndexes(), Recipe.createIndexes(), Substitution.createIndexes()]);
  await User.create({ _id: moderatorId, name: 'S3 Mongo Acceptance',
    email: `s3-${moderatorId}@example.invalid`, passwordHash: 'test-only-hash',
    role: 'moderator', status: 'active', sessionGeneration: 0 });
  await Session.create({ _id: sessionId, userId: moderatorId,
    refreshTokenHash: crypto.randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000), securityGeneration: 0 });
  await Ingredient.create([
    { _id: seedIngredientIds[0], name: 'S3 QA Chicken', normalizedName: 's3 qa chicken', category: 'protein' },
    { _id: seedIngredientIds[1], name: 'S3 QA Garlic', normalizedName: 's3 qa garlic', category: 'produce' },
  ]);
});

test.after(async () => {
  if (mongoose.connection.readyState !== 1) return;
  await Promise.all([
    Substitution.deleteMany({ _id: { $in: createdSubstitutionIds } }),
    RecipeSpiceDraft.deleteMany({ _id: { $in: createdSpiceDraftIds } }),
    Recipe.deleteMany({ _id: { $in: createdRecipeIds } }),
    Ingredient.deleteMany({ _id: { $in: [...seedIngredientIds, ...createdIngredientIds] } }),
    AuditLog.deleteMany({ actorUserId: moderatorId }),
    Session.deleteMany({ _id: sessionId }), User.deleteMany({ _id: moderatorId }),
  ]);
  await mongoose.disconnect();
});

async function createSpiceRecipe() {
  const unique = crypto.randomUUID();
  const response = await api('post', '/api/v1/recipes').send({
    confirmFilipinoCuisine: true, title: `S3 Spice QA ${unique}`,
    description: `A focused isolated Mongo acceptance recipe ${unique}.`, difficulty: 'easy',
    prepTimeMinutes: 15, cookTimeMinutes: 30, servings: 2,
    ingredients: [
      { ingredientId: String(seedIngredientIds[0]), quantity: 1, unit: 'kg', optional: false },
      { ingredientId: String(seedIngredientIds[1]), quantity: 1, unit: 'clove', optional: false },
    ],
    instructions: [`Prepare ingredients ${unique}.`, `Cook until done ${unique}.`], dietaryTags: [], imageUrl: null,
    cooking: { schemaVersion: 1, defaultSpiceLevel: 'medium', spiceAlternatives: [], stepTimers: [] },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  const id = new mongoose.Types.ObjectId(response.body.data.recipe.id);
  createdRecipeIds.push(id);
  return Recipe.findById(id).select('+spiceAutomation').lean();
}

async function createApprovedSpiceDraft(recipe) {
  const recipeId = String(recipe._id);
  const base = `/api/v1/recipes/${recipeId}/spice-drafts`;
  const previewInput = { schemaVersion: 1, policyVersion: 'spice-suggestions-v1',
    expectedUpdatedAt: new Date(recipe.updatedAt).toISOString(), baseSpiceLevel: 'medium',
    heatUsages: [{ usageIndex: 0, ingredientId: String(seedIngredientIds[0]) }], targetLevels: ['mild'] };
  const preview = await api('post', `/api/v1/recipes/${recipeId}/spice-automation/preview`).send(previewInput);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const saved = await api('post', base).send({ previewInput,
    previewDigest: preview.body.data.spiceSuggestions.previewDigest, overrides: [] });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const draft = saved.body.data.spiceDraft;
  createdSpiceDraftIds.push(new mongoose.Types.ObjectId(draft.id));
  const approved = await api('post', `${base}/${draft.id}/approve`).send({ expectedVersion: draft.version,
    reviewDigest: draft.reviewDigest, reviewedLevels: draft.alternatives.map((entry) => entry.spiceLevel),
    acknowledgeWarnings: true });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  return { recipeId, draftId: draft.id, draft: approved.body.data.spiceDraft,
    publishBody: { expectedVersion: approved.body.data.spiceDraft.version,
      reviewDigest: approved.body.data.spiceDraft.reviewDigest, confirmPublication: true } };
}

async function assertSignedRecipeUpdate(recipeId, expectedCount) {
  const rows = await AuditLog.find({ actorUserId: moderatorId,
    eventType: 'catalog.recipe.updated', targetType: 'recipe', targetId: recipeId }).sort({ _id: 1 }).lean();
  assert.equal(rows.length, expectedCount);
  for (const row of rows) {
    assert.equal(auditService.verifyV2(row), true);
    assert.equal(String(row.actorUserId), String(moderatorId));
    assert.equal(String(row.actorSessionId), String(sessionId));
    assert.equal(row.actorRole, 'moderator');
    assert.equal(String(row.targetId), String(recipeId));
    assert.deepEqual(row.metadata, {});
  }
  return rows;
}

async function enableFailCommand(t, data) {
  try {
    await mongoose.connection.db.admin().command({ configureFailPoint: 'failCommand', mode: { times: 1 }, data });
  } catch (error) {
    t.skip(`Mongo failCommand failpoint unavailable; physical fault assertion NOT RUN (${error.codeName || error.code || 'unsupported'}).`);
    return false;
  }
  return true;
}

async function disableFailCommand() {
  await mongoose.connection.db.admin().command({ configureFailPoint: 'failCommand', mode: 'off' });
}

test('S3 route creates Ingredient and commits its signed audit row', async () => {
  const name = `S3 Create ${crypto.randomUUID()}`;
  const response = await api('post', '/api/v1/ingredients').send({ name, category: 'pantry' });
  assert.equal(response.status, 201);
  assert.equal(response.body.data.ingredient.name, name);
  const id = response.body.data.ingredient.id;
  createdIngredientIds.push(new mongoose.Types.ObjectId(id));
  const row = await AuditLog.findOne({ actorUserId: moderatorId, eventType: 'catalog.ingredient.created', targetId: id }).lean();
  assert.ok(row);
  assert.equal(row.integrity.version, 1);
  assert.equal(auditService.verifyV2(row), true);
});

test('S3 route updates Ingredient and commits its signed audit row', async () => {
  const name = `S3 Update ${crypto.randomUUID()}`;
  const ingredient = await Ingredient.create({ name: `S3 Before ${crypto.randomUUID()}`,
    normalizedName: `s3 before ${crypto.randomUUID()}`, category: 'pantry' });
  createdIngredientIds.push(ingredient._id);
  const response = await api('patch', `/api/v1/ingredients/${ingredient._id}`).send({ name });
  assert.equal(response.status, 200);
  assert.equal(response.body.data.ingredient.name, name);
  const row = await AuditLog.findOne({ actorUserId: moderatorId, eventType: 'catalog.ingredient.updated', targetId: ingredient._id }).lean();
  assert.ok(row);
  assert.equal(row.integrity.version, 1);
  assert.equal(auditService.verifyV2(row), true);
});

test('S3 route archives an unused Ingredient through the transaction and CAS', async () => {
  const ingredient = await Ingredient.create({ name: `S3 Archive ${crypto.randomUUID()}`,
    normalizedName: `s3 archive ${crypto.randomUUID()}`, category: 'pantry' });
  createdIngredientIds.push(ingredient._id);
  const response = await api('delete', `/api/v1/ingredients/${ingredient._id}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.ingredient.isActive, false);
  assert.equal(await Ingredient.countDocuments({ _id: ingredient._id, isActive: false }), 1);
  const row = await AuditLog.findOne({ actorUserId: moderatorId, eventType: 'catalog.ingredient.archived', targetId: ingredient._id }).lean();
  assert.ok(row);
  assert.equal(row.integrity.version, 1);
  assert.equal(auditService.verifyV2(row), true);
});

test('S3 route creates Substitution with its signed audit row', async () => {
  const response = await api('post', '/api/v1/substitutions').send({
    sourceIngredientId: String(seedIngredientIds[0]), substituteIngredientId: String(seedIngredientIds[1]),
    ratio: { sourceAmount: 1, substituteAmount: 0.75 }, contexts: ['baking'],
  });
  assert.equal(response.status, 201);
  const id = response.body.data.substitution.id;
  createdSubstitutionIds.push(new mongoose.Types.ObjectId(id));
  const row = await AuditLog.findOne({ actorUserId: moderatorId, eventType: 'catalog.substitution.created', targetId: id }).lean();
  assert.ok(row);
  assert.equal(row.integrity.version, 1);
  assert.equal(auditService.verifyV2(row), true);
});

test('S3 route creates a Recipe from active Ingredients with its signed audit row', async () => {
  const response = await api('post', '/api/v1/recipes').send({
    confirmFilipinoCuisine: true, title: `S3 QA Recipe ${crypto.randomUUID()}`,
    description: 'A focused isolated Mongo acceptance recipe.', difficulty: 'easy',
    prepTimeMinutes: 15, cookTimeMinutes: 30, servings: 2,
    ingredients: [
      { ingredientId: String(seedIngredientIds[0]), quantity: 1, unit: 'kg', optional: false },
      { ingredientId: String(seedIngredientIds[1]), quantity: 1, unit: 'clove', optional: false },
    ],
    instructions: ['Prepare ingredients.', 'Cook until done.'], dietaryTags: [], imageUrl: null,
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  const id = response.body.data.recipe.id;
  createdRecipeIds.push(new mongoose.Types.ObjectId(id));
  const row = await AuditLog.findOne({ actorUserId: moderatorId,
    eventType: 'catalog.recipe.created', targetId: id }).lean();
  assert.ok(row);
  assert.equal(row.integrity.version, 1);
  assert.equal(auditService.verifyV2(row), true);
});

test('S3 physical spice publication commits one Recipe write, receipt and signed row; receipt retry is idempotent', async () => {
  const recipe = await createSpiceRecipe();
  const { recipeId, draftId, publishBody } = await createApprovedSpiceDraft(recipe);
  const beforeRevision = recipe.__v;
  const first = await api('post', `/api/v1/recipes/${recipeId}/spice-drafts/${draftId}/publish`).send(publishBody);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const retry = await api('post', `/api/v1/recipes/${recipeId}/spice-drafts/${draftId}/publish`).send(publishBody);
  assert.equal(retry.status, 200, JSON.stringify(retry.body));

  const savedRecipe = await Recipe.findById(recipeId).select('+spiceAutomation').lean();
  const savedDraft = await RecipeSpiceDraft.findById(draftId).lean();
  assert.deepEqual(retry.body.data.spiceDraft.publication, savedDraft.publication,
    'identical retry must return the persisted publication receipt');
  assert.equal(savedDraft.publication.actorId, String(moderatorId));
  assert.ok(Number.isFinite(Date.parse(savedDraft.publication.publishedAt)));
  assert.equal(savedRecipe.__v, beforeRevision + 1);
  assert.equal(savedRecipe.cooking.spiceAlternatives.filter((entry) => entry.spiceLevel === 'mild').length, 1);
  assert.equal(savedDraft.status, 'published');
  assert.equal(savedDraft.publication.inputVersion, publishBody.expectedVersion);
  assert.equal(savedDraft.publication.reviewDigest, publishBody.reviewDigest);
  assert.equal(savedDraft.publication.recipeVersion, savedRecipe.__v);
  assert.equal(new Date(savedDraft.publication.recipeUpdatedAt).toISOString(), savedRecipe.updatedAt.toISOString());
  await assertSignedRecipeUpdate(recipeId, 1);
});

test('S3 physical concurrent identical spice publication commits one revision, receipt and audit event', async () => {
  const recipe = await createSpiceRecipe();
  const { recipeId, draftId, publishBody } = await createApprovedSpiceDraft(recipe);
  const beforeRevision = recipe.__v;
  const path = `/api/v1/recipes/${recipeId}/spice-drafts/${draftId}/publish`;
  const responses = await Promise.all([api('post', path).send(publishBody), api('post', path).send(publishBody)]);
  assert.ok(responses.some((response) => response.status === 200), JSON.stringify(responses.map((x) => x.body)));
  assert.ok(responses.every((response) => [200, 409, 503].includes(response.status)),
    JSON.stringify(responses.map((x) => x.body)));
  const savedRecipe = await Recipe.findById(recipeId).select('+spiceAutomation').lean();
  const savedDraft = await RecipeSpiceDraft.findById(draftId).lean();
  assert.equal(savedRecipe.__v, beforeRevision + 1);
  assert.equal(savedDraft.status, 'published');
  assert.equal(savedDraft.publication.recipeVersion, savedRecipe.__v);
  await assertSignedRecipeUpdate(recipeId, 1);
});

test('S3 physical Recipe CAS loss leaves no spice publication receipt or audit event', async () => {
  const recipe = await createSpiceRecipe();
  const { recipeId, draftId, publishBody } = await createApprovedSpiceDraft(recipe);
  const changed = await api('patch', `/api/v1/recipes/${recipeId}`).send({
    expectedUpdatedAt: recipe.updatedAt.toISOString(), description: 'Changed before stale spice publication.',
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const publish = await api('post', `/api/v1/recipes/${recipeId}/spice-drafts/${draftId}/publish`).send(publishBody);
  assert.equal(publish.status, 409, JSON.stringify(publish.body));
  const savedDraft = await RecipeSpiceDraft.findById(draftId).lean();
  assert.notEqual(savedDraft.status, 'published');
  assert.equal(savedDraft.publication, null);
  await assertSignedRecipeUpdate(recipeId, 1);
});

test('S3 physical stale draft version leaves Recipe, publication receipt and audit event unchanged', async () => {
  const recipe = await createSpiceRecipe();
  const { recipeId, draftId, publishBody } = await createApprovedSpiceDraft(recipe);
  await RecipeSpiceDraft.updateOne({ _id: draftId }, { $inc: { version: 1 } });
  const beforeRecipe = await Recipe.findById(recipeId).select('+spiceAutomation').lean();
  const response = await api('post', `/api/v1/recipes/${recipeId}/spice-drafts/${draftId}/publish`).send(publishBody);
  assert.equal(response.status, 409, JSON.stringify(response.body));
  const afterRecipe = await Recipe.findById(recipeId).select('+spiceAutomation').lean();
  const savedDraft = await RecipeSpiceDraft.findById(draftId).lean();
  assert.equal(afterRecipe.__v, beforeRecipe.__v);
  assert.deepEqual(afterRecipe.cooking, beforeRecipe.cooking);
  assert.equal(savedDraft.status, 'approved');
  assert.equal(savedDraft.publication, null);
  await assertSignedRecipeUpdate(recipeId, 0);
});

test('S3 physical Recipe transient transaction error retries the callback and commits one publication', async (t) => {
  const recipe = await createSpiceRecipe();
  const { recipeId, draftId, publishBody } = await createApprovedSpiceDraft(recipe);
  const originalStartSession = mongoose.startSession.bind(mongoose);
  let callbackCalls = 0;
  t.mock.method(mongoose, 'startSession', async (...args) => {
    const session = await originalStartSession(...args);
    const withTransaction = session.withTransaction.bind(session);
    session.withTransaction = (callback, ...transactionArgs) => withTransaction(async (...callbackArgs) => {
      callbackCalls += 1;
      return callback(...callbackArgs);
    }, ...transactionArgs);
    return session;
  });
  if (!await enableFailCommand(t, { failCommands: ['findAndModify'], errorCode: 112,
    errorLabels: ['TransientTransactionError'] })) return;
  try {
    const response = await api('post', `/api/v1/recipes/${recipeId}/spice-drafts/${draftId}/publish`).send(publishBody);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.ok(callbackCalls >= 2, `expected transaction callback retry; observed ${callbackCalls} callback call(s)`);
    const savedRecipe = await Recipe.findById(recipeId).lean();
    const savedDraft = await RecipeSpiceDraft.findById(draftId).lean();
    assert.equal(savedRecipe.__v, recipe.__v + 1);
    assert.equal(savedDraft.status, 'published');
    await assertSignedRecipeUpdate(recipeId, 1);
  } finally { await disableFailCommand(); }
});

test('S3 physical audit insert failure rolls back Recipe and spice publication receipt', async (t) => {
  const recipe = await createSpiceRecipe();
  const { recipeId, draftId, publishBody } = await createApprovedSpiceDraft(recipe);
  const beforeRecipe = await Recipe.findById(recipeId).select('+spiceAutomation').lean();
  const beforeDraft = await RecipeSpiceDraft.findById(draftId).lean();
  if (!await enableFailCommand(t, { failCommands: ['insert'], errorCode: 91 })) return;
  try {
    const response = await api('post', `/api/v1/recipes/${recipeId}/spice-drafts/${draftId}/publish`).send(publishBody);
    assert.equal(response.status, 503, JSON.stringify(response.body));
    const afterRecipe = await Recipe.findById(recipeId).select('+spiceAutomation').lean();
    const afterDraft = await RecipeSpiceDraft.findById(draftId).lean();
    assert.equal(afterRecipe.__v, beforeRecipe.__v);
    assert.deepEqual(afterRecipe.cooking, beforeRecipe.cooking);
    assert.equal(afterDraft.status, beforeDraft.status);
    assert.equal(afterDraft.publication, beforeDraft.publication);
    await assertSignedRecipeUpdate(recipeId, 0);
  } finally { await disableFailCommand(); }
});

test('S3 physical UnknownTransactionCommitResult retries commit without replaying callback or claiming lost acknowledgement', async (t) => {
  const recipe = await createSpiceRecipe();
  const { recipeId, draftId, publishBody } = await createApprovedSpiceDraft(recipe);
  const originalStartSession = mongoose.startSession.bind(mongoose);
  let callbackCalls = 0;
  let commitAttempts = 0;
  t.mock.method(mongoose, 'startSession', async (...args) => {
    const session = await originalStartSession(...args);
    const withTransaction = session.withTransaction.bind(session);
    session.withTransaction = (callback, ...transactionArgs) => withTransaction(async (...callbackArgs) => {
      callbackCalls += 1;
      return callback(...callbackArgs);
    }, ...transactionArgs);
    const commitTransaction = session.commitTransaction.bind(session);
    session.commitTransaction = async (...commitArgs) => {
      commitAttempts += 1;
      return commitTransaction(...commitArgs);
    };
    return session;
  });
  if (!await enableFailCommand(t, { failCommands: ['commitTransaction'], errorCode: 91,
    errorLabels: ['UnknownTransactionCommitResult'] })) return;
  try {
    const beforeRecipe = await Recipe.findById(recipeId).select('+spiceAutomation').lean();
    const beforeDraft = await RecipeSpiceDraft.findById(draftId).lean();
    const response = await api('post', `/api/v1/recipes/${recipeId}/spice-drafts/${draftId}/publish`).send(publishBody);
    assert.equal(response.status, 503, JSON.stringify(response.body));
    assert.equal(response.body.error.code, 'SPICE_PUBLICATION_UNAVAILABLE');
    assert.ok(commitAttempts >= 2, `expected commit retry; observed ${commitAttempts} commit attempt(s)`);
    assert.equal(callbackCalls, 1, `commit retry must not replay transaction callback; observed ${callbackCalls}`);
    const savedRecipe = await Recipe.findById(recipeId).select('+spiceAutomation').lean();
    const savedDraft = await RecipeSpiceDraft.findById(draftId).lean();
    assert.equal(savedRecipe.__v, beforeRecipe.__v);
    assert.deepEqual(savedRecipe.cooking, beforeRecipe.cooking);
    assert.equal(savedDraft.status, beforeDraft.status);
    assert.deepEqual(savedDraft.publication, beforeDraft.publication);
    await assertSignedRecipeUpdate(recipeId, 0);
  } finally { await disableFailCommand(); }
});

test('S3 physical private heat-usage update commits one signed Recipe event and stale CAS leaves no second event', async () => {
  const recipe = await createSpiceRecipe();
  const route = `/api/v1/recipes/${recipe._id}/spice-automation`;
  const body = { schemaVersion: 1, expectedUpdatedAt: recipe.updatedAt.toISOString(),
    heatUsages: [{ usageIndex: 0, ingredientId: String(seedIngredientIds[0]) }] };
  const response = await api('patch', route).send(body);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const saved = await Recipe.findById(recipe._id).select('+spiceAutomation').lean();
  assert.deepEqual(saved.spiceAutomation.heatUsages.map((entry) => ({ ...entry,
    ingredientId: String(entry.ingredientId) })), body.heatUsages);
  await assertSignedRecipeUpdate(recipe._id, 1);

  const stale = await api('patch', route).send(body);
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  const afterStale = await Recipe.findById(recipe._id).select('+spiceAutomation').lean();
  assert.deepEqual(afterStale.spiceAutomation.heatUsages.map((entry) => ({ ...entry,
    ingredientId: String(entry.ingredientId) })), body.heatUsages);
  await assertSignedRecipeUpdate(recipe._id, 1);
});

test('S3 physical heat-usage audit failure leaves private Recipe data unchanged', async (t) => {
  const recipe = await createSpiceRecipe();
  const before = await Recipe.findById(recipe._id).select('+spiceAutomation').lean();
  const body = { schemaVersion: 1, expectedUpdatedAt: recipe.updatedAt.toISOString(),
    heatUsages: [{ usageIndex: 0, ingredientId: String(seedIngredientIds[0]) }] };
  if (!await enableFailCommand(t, { failCommands: ['insert'], errorCode: 91 })) return;
  try {
    const response = await api('patch', `/api/v1/recipes/${recipe._id}/spice-automation`).send(body);
    assert.equal(response.status, 503, JSON.stringify(response.body));
    const after = await Recipe.findById(recipe._id).select('+spiceAutomation').lean();
    assert.equal(after.__v, before.__v);
    assert.deepEqual(after.spiceAutomation, before.spiceAutomation);
    await assertSignedRecipeUpdate(recipe._id, 0);
  } finally { await disableFailCommand(); }
});

test('S3 physical session-generation failure cannot persist private heat usage', async () => {
  const recipe = await createSpiceRecipe();
  const before = await Recipe.findById(recipe._id).select('+spiceAutomation').lean();
  const body = { schemaVersion: 1, expectedUpdatedAt: recipe.updatedAt.toISOString(),
    heatUsages: [{ usageIndex: 0, ingredientId: String(seedIngredientIds[0]) }] };
  await User.updateOne({ _id: moderatorId }, { $inc: { sessionGeneration: 1 } });
  try {
    const response = await api('patch', `/api/v1/recipes/${recipe._id}/spice-automation`).send(body);
    assert.equal(response.status, 401, JSON.stringify(response.body));
    const after = await Recipe.findById(recipe._id).select('+spiceAutomation').lean();
    assert.equal(after.__v, before.__v);
    assert.deepEqual(after.spiceAutomation, before.spiceAutomation);
    await assertSignedRecipeUpdate(recipe._id, 0);
  } finally { await User.updateOne({ _id: moderatorId }, { $set: { sessionGeneration: 0 } }); }
});
