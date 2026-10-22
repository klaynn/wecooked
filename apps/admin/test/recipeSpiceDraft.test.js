import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { initialAuthoringState, hasUnsavedChanges } from '../src/recipeAuthoring/recipeAuthoringState.js';
import { buildStepPatch, publishBody, spiceDraftPayload } from '../src/recipeAuthoring/recipeAuthoringModel.js';
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
const require = createRequire(import.meta.url);
const drafts = require('../../api/src/modules/recipes/recipe-spice-draft.repository.js');
const recipes = require('../../api/src/modules/recipes/recipe.repository.js');
const ingredients = require('../../api/src/modules/ingredients/ingredient.service.js');
const backend = require('../../api/src/modules/recipes/recipe-spice-draft.service.js');
const userService = require('../../api/src/modules/users/user.service.js');
const { buildSpicePreview } = require('../../api/src/modules/recipes/recipe-spice-automation.service.js');
const { toStaffRecipe, toPublicRecipe } = require('../../api/src/modules/recipes/recipe.serializer.js');
const vite = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), configFile: false, logLevel: 'silent',
  server: { middlewareMode: true }, appType: 'custom', esbuild: { jsx: 'automatic' }, optimizeDeps: { noDiscovery: true }, ssr: { external: ['@wecooked/contracts'] } });
after(() => vite.close());
const { SpicePreview } = await vite.ssrLoadModule('/src/recipeAuthoring/RecipeAuthoringSteps.jsx');
const api = await vite.ssrLoadModule('/src/recipeApi.js');
const client = await vite.ssrLoadModule('/src/apiClient.js');
client.setAuthAdapter({ getAccessToken: () => 'synthetic-staff-token', refreshAccessToken: async () => false });
const ID = '507f1f77bcf86cd799439099', DRAFT = '507f1f77bcf86cd799439088', HEAT = '507f1f77bcf86cd799439011', OTHER = '507f1f77bcf86cd799439012';
const ACTOR = { actorId: '507f1f77bcf86cd799439001', role: 'moderator' };
const REV = '2026-10-17T01:00:00.000Z';
const clone = (value) => structuredClone(value);
function rawRecipe() {
  const row = (id, quantity) => ({ ingredientId: { _id: id, name: id === HEAT ? 'Chili' : 'Garlic', isActive: true }, quantity, unit: 'g', note: null, optional: false });
  return { _id: ID, __v: 1, title: 'Synthetic spice lifecycle recipe', isActive: true, publicationStatus: 'draft',
    updatedAt: new Date(REV), createdAt: new Date(REV), servings: 4, ingredients: [row(HEAT, 2), row(HEAT, 3), row(OTHER, 4)],
    instructions: ['Simmer.'], prepTimeMinutes: 0, cookTimeMinutes: 20,
    cooking: { schemaVersion: 1, defaultSpiceLevel: 'medium', spiceAlternatives: [], stepTimers: [] } };
}
function authorState(raw) {
  const recipe = toStaffRecipe(raw, { includeCooking: true });
  recipe.updatedAt = new Date(raw.updatedAt).toISOString();
  recipe.ingredients = recipe.ingredients.map((row, index) => ({ ...row, ingredient: { id: raw.ingredients[index].ingredientId._id, name: raw.ingredients[index].ingredientId.name } }));
  return { ...initialAuthoringState({ recipe }), currentStep: 'ingredients', status: 'idle' };
}
function harness(props) {
  const componentProps = { ...props, children: props.children || (({ renderHeatUsageControl }) => React.createElement('div', { className: 'wc-author-ingredient-list' },
    (props.state.form.ingredients || []).map((row, index) => React.createElement('article', { className: 'wc-author-ingredient-card', key: index }, renderHeatUsageControl(row, index))))) };
  const slots = []; let cursor = 0; const cleanups = [];
  const slot = (value) => { const index = cursor++; if (!slots[index]) slots[index] = { value }; return slots[index]; };
  const dispatcher = {
    useState(value) { const s = slot(typeof value === 'function' ? value() : value); return [s.value, (next) => { s.value = typeof next === 'function' ? next(s.value) : next; }]; },
    useRef(value) { return slot({ current: value }).value; },
    useEffect(fn, deps) { const s = slot(null); if (s.value === null) { s.value = deps; const cleanup = fn(); if (cleanup) cleanups.push(cleanup); } },
  };
  return { props: componentProps, render() { cursor = 0; const holder = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
    const previous = holder.current; holder.current = dispatcher; try { return SpicePreview(this.props); } finally { holder.current = previous; } },
  unmount() { cleanups.forEach((fn) => fn()); } };
}
function nodes(tree) { if (!tree || typeof tree !== 'object') return []; return [tree, ...React.Children.toArray(tree.props?.children).flatMap(nodes)]; }
function text(tree) { if (typeof tree === 'string' || typeof tree === 'number') return String(tree); return tree ? React.Children.toArray(tree.props?.children).map(text).join(' ').replace(/\s+/g, ' ') : ''; }
function button(h, value) { const result = nodes(h.render()).find((node) => node.type === 'button' && text(node) === value); assert.ok(result, `Missing button ${value}`); return result; }
function labeled(h, label) { const result = nodes(h.render()).find((node) => node.props?.['aria-label'] === label); assert.ok(result, `Missing ${label}`); return result; }
function checkText(h, label) { const wrapper = nodes(h.render()).find((node) => node.type === 'label' && text(node).includes(label)); assert.ok(wrapper, label);
  return nodes(wrapper).find((node) => node.type === 'input' && node.props.type === 'checkbox'); }
function choose(h, index = 0) {
  h.props.state = { ...h.props.state, spiceAutomation: { schemaVersion: 1, heatUsages: [{ usageIndex: index, ingredientId: HEAT }] } };
  h.props.view = 'review';
  h.render();
}
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
function environment(t, raw = rawRecipe()) {
  const store = { recipe: raw, draft: null, calls: [], writes: 0, error: null, hold: null, losePublish: false };
  const populate = (raw) => { const result = clone(raw); for (const row of [...result.ingredients, ...(result.cooking?.spiceAlternatives || []).flatMap((a) => a.ingredients)]) {
    if (typeof row.ingredientId === 'string') row.ingredientId = { _id: row.ingredientId, name: row.ingredientId === HEAT ? 'Chili' : 'Garlic', isActive: true };
  } return result; };
  t.mock.method(recipes, 'findByIdWithIngredients', async () => populate(store.recipe));
  t.mock.method(recipes, 'findRawById', async () => clone(store.recipe));
  t.mock.method(ingredients, 'findIngredientById', async (id) => ({ _id: id, isActive: true }));
  t.mock.method(drafts, 'create', async (data) => { store.draft = { ...clone(data), _id: DRAFT, createdAt: new Date(), updatedAt: new Date() }; return clone(store.draft); });
  t.mock.method(drafts, 'get', async () => clone(store.draft));
  t.mock.method(drafts, 'list', async () => store.draft ? [clone(store.draft)] : []);
  t.mock.method(drafts, 'replace', async (_recipe, _draft, _actor, version, fields) => {
    if (!store.draft || version !== store.draft.version || store.draft.status === 'published') return null;
    store.draft = { ...store.draft, ...clone(fields), version: version + 1, updatedAt: new Date() }; return clone(store.draft);
  });
  t.mock.method(drafts, 'transaction', async (work) => { const recipe = clone(store.recipe); const draft = clone(store.draft);
    try { return await work({ syntheticSession: true }); } catch (error) { store.recipe = recipe; store.draft = draft; throw error; } });
  t.mock.method(userService, 'buildPrivilegedAuditRow', (event, operation) => ({ _id: 'signed-row', event, operation }));
  t.mock.method(userService, 'runPrivilegedAuditInSession', async (args) => args.mutate(args.session, { _id: args.actorUserId, role: 'moderator' }));
  t.mock.method(recipes, 'updateById', async (_id, ops, options) => {
    if (options.expectedRevision !== store.recipe.__v) return null;
    assert.ok(options.session); store.writes++; store.recipe = populate({ ...store.recipe, ...ops.$set, __v: store.recipe.__v + 1, updatedAt: options.nextUpdatedAt }); return clone(store.recipe);
  });
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    store.calls.push({ url: String(url), method: options.method || 'GET', body, authorization: options.headers.Authorization });
    if (store.hold) await store.hold.promise;
    if (store.error) return new Response(JSON.stringify({ success: false, error: store.error }), { status: store.error.status || 409 });
    try {
      const path = new URL(url, 'http://offline.test').pathname; let data;
      if (path.endsWith('/spice-automation/preview')) data = { spiceSuggestions: buildSpicePreview(ID, store.recipe, body) };
      else if (path.endsWith('/approve')) data = { spiceDraft: await backend.approve(ID, DRAFT, body, ACTOR) };
      else if (path.endsWith('/publish')) {
        const result = await backend.publish(ID, DRAFT, body, ACTOR);
        if (store.losePublish) { store.losePublish = false; return new Response(JSON.stringify({ success: false, error: { code: 'SPICE_PUBLICATION_UNAVAILABLE', message: 'Synthetic lost commit acknowledgement. Reload to reconcile.' } }), { status: 503 }); }
        data = { spiceDraft: result.spiceDraft, recipe: toStaffRecipe(result.recipe, { includeCooking: true }) };
      }
      else if (path.endsWith(`/spice-drafts/${DRAFT}`)) data = { spiceDraft: options.method === 'PATCH'
        ? await backend.save(ID, DRAFT, body, ACTOR) : await backend.get(ID, DRAFT, ACTOR) };
      else if (path.endsWith('/spice-drafts')) data = options.method === 'POST'
        ? { spiceDraft: await backend.save(ID, null, body, ACTOR) } : { spiceDrafts: await backend.list(ID, ACTOR) };
      else if (path.endsWith(`/recipes/${ID}`)) data = { recipe: toStaffRecipe(store.recipe, { includeCooking: true }) };
      else assert.fail(`Unexpected request ${path}`);
      return new Response(JSON.stringify({ success: true, data }), { status: 200 });
    } catch (error) {
      return new Response(JSON.stringify({ success: false, error: { code: error.code, message: error.message } }), { status: error.statusCode || 500 });
    }
  };
  return store;
}
async function preview(h) { choose(h); await button(h, 'Generate Spice Suggestions').props.onClick(); }
async function save(h) { await button(h, 'Save Private Spice Draft').props.onClick(); }
async function approve(h) {
  for (const level of ['Mild', 'Hot', 'Extreme']) checkText(h, 'I reviewed ' + level).props.onChange({ target: { checked: true } });
  await button(h, 'Approve Reviewed Changes').props.onClick();
}
async function open(h) {
  h.props.view = 'review';
  await button(h, 'Find saved drafts').props.onClick();
  await button(h, 'Open saved draft').props.onClick();
}

test('one multi-level private draft is reviewed as a whole and only explicit publish changes the Recipe', async (t) => {
  const store = environment(t); const current = authorState(store.recipe);
  const before = JSON.stringify(current); const published = [];
  const h = harness({ state: current, afterPublication: (recipe) => published.push(recipe) });
  await preview(h);
  assert.deepEqual(store.calls[0].body.targetLevels, ['mild', 'hot', 'extra_hot']);
  labeled(h, 'Temporary Mild quantity for usage 1').props.onChange({ target: { value: '1 1/2' } });
  labeled(h, 'Temporary Hot quantity for usage 1').props.onChange({ target: { value: '3.5' } });
  assert.equal(labeled(h, 'Temporary Mild quantity for usage 1').props.value, '1 1/2');
  assert.equal(labeled(h, 'Temporary Hot quantity for usage 1').props.value, '3.5');
  await save(h);
  assert.equal(store.draft.alternatives.length, 3);
  assert.deepEqual(store.draft.overrides, [
    { spiceLevel: 'hot', usageIndex: 0, quantity: 3.5 },
    { spiceLevel: 'mild', usageIndex: 0, quantity: 1.5 },
  ]);
  assert.equal(store.draft.alternatives.find((entry) => entry.spiceLevel === 'mild').ingredients[1].quantity, 3);
  assert.equal(store.draft.alternatives.find((entry) => entry.spiceLevel === 'hot').ingredients[2].quantity, 4);
  assert.equal(store.recipe.cooking.spiceAlternatives.length, 0);
  assert.equal(store.writes, 0);
  checkText(h, 'I reviewed Mild').props.onChange({ target: { checked: true } });
  assert.equal(button(h, 'Approve Reviewed Changes').props.disabled, true);
  for (const level of ['Hot', 'Extreme']) checkText(h, 'I reviewed ' + level).props.onChange({ target: { checked: true } });
  await button(h, 'Approve Reviewed Changes').props.onClick();
  assert.equal(store.draft.status, 'approved');
  assert.equal(store.writes, 0);
  assert.equal(labeled(h, 'Confirm Publish Spice Changes').props.checked, false);
  labeled(h, 'Confirm Publish Spice Changes').props.onChange({ target: { checked: true } });
  await button(h, 'Publish Spice Changes').props.onClick();
  assert.equal(store.writes, 1);
  assert.equal(store.draft.status, 'published');
  assert.equal(published.length, 1);
  assert.equal(published[0].publicationStatus, 'draft');
  assert.equal(toPublicRecipe(store.recipe, { includeCooking: true }).cooking.spiceAlternatives.length, 3);
  assert.equal(JSON.stringify(current), before);
  assert.equal(hasUnsavedChanges(current), false);
  for (const step of ['basics', 'ingredients', 'instructions', 'details']) {
    assert.deepEqual(buildStepPatch(current.saved, current.form, step), {});
  }
  assert.equal(Object.hasOwn(publishBody(REV), 'spiceDraft'), false);
  h.unmount();
});

test('reopening a multi-level draft restores independent overrides and warnings; edits revoke approval', async (t) => {
  const raw = rawRecipe(); raw.ingredients[0].unit = 'piece'; raw.ingredients[0].quantity = 1;
  const store = environment(t, raw); const h = harness({ state: authorState(raw) });
  await preview(h);
  labeled(h, 'Temporary Mild quantity for usage 1').props.onChange({ target: { value: '0.25' } });
  labeled(h, 'Temporary Hot quantity for usage 1').props.onChange({ target: { value: '1.75' } });
  await save(h); await approve(h); h.unmount();
  const restored = harness({ state: authorState(raw) }); await open(restored);
  assert.equal(labeled(restored, 'Temporary Mild quantity for usage 1').props.value, '0.25');
  assert.equal(labeled(restored, 'Temporary Hot quantity for usage 1').props.value, '1.75');
  assert.match(text(restored.render()), /Fractional discrete-unit suggestion/);
  labeled(restored, 'Temporary Mild quantity for usage 1').props.onChange({ target: { value: '0.75' } });
  assert.equal(labeled(restored, 'Temporary Hot quantity for usage 1').props.value, '1.75');
  await button(restored, 'Update Private Spice Draft').props.onClick();
  assert.equal(store.draft.status, 'needs_review');
  assert.equal(store.draft.approval, null);
  assert.equal(store.draft.overrides.find((entry) => entry.spiceLevel === 'mild').quantity, 0.75);
  assert.equal(store.draft.overrides.find((entry) => entry.spiceLevel === 'hot').quantity, 1.75);
  const patch = store.calls.find((call) => call.method === 'PATCH');
  assert.equal(patch.body.expectedVersion, 1);
  restored.unmount();
});

test('late save response cannot replace a newer recipe revision or an unmounted panel', async (t) => {
  for (const scenario of ['revision', 'recipe', 'unmount']) {
    const store = environment(t); const h = harness({ state: authorState(store.recipe) });
    await preview(h); store.hold = deferred();
    const pending = button(h, 'Save Private Spice Draft').props.onClick();
    if (scenario === 'revision') h.props.state = { ...h.props.state, updatedAt: '2026-10-18T01:00:00.000Z' };
    if (scenario === 'recipe') h.props = { ...h.props, state: { ...h.props.state, recipeId: OTHER }, expectedRecipeId: OTHER };
    if (scenario === 'unmount') h.unmount(); else h.render();
    store.hold.resolve(); store.hold = null; await pending;
    assert.doesNotMatch(text(h.render()), /Saved privately — not visible to users/);
    if (scenario !== 'unmount') h.unmount();
  }
});

test('stale recipe and private draft conflicts never publish and retain review work', async (t) => {
  const store = environment(t); const h = harness({ state: authorState(store.recipe) });
  await preview(h);
  labeled(h, 'Temporary Mild quantity for usage 1').props.onChange({ target: { value: '0.75' } });
  await save(h); await approve(h);
  store.recipe.__v++;
  store.recipe.updatedAt = new Date('2026-10-18T01:00:00Z');
  labeled(h, 'Confirm Publish Spice Changes').props.onChange({ target: { checked: true } });
  await button(h, 'Publish Spice Changes').props.onClick();
  assert.equal(store.writes, 0);
  assert.equal(store.recipe.cooking.spiceAlternatives.length, 0);
  assert.match(text(h.render()), /reconciliation|stale|changed/i);
  h.unmount();
  const fresh = harness({ state: authorState(store.recipe) }); await open(fresh);
  assert.match(text(fresh.render()), /stale/i);
  fresh.unmount();
});

test('protected authored alternatives are excluded; unsupported quantities block the whole private draft', async (t) => {
  const raw = rawRecipe();
  raw.cooking.spiceAlternatives = [{ spiceLevel: 'hot', ingredients: clone(raw.ingredients) }];
  const protectedStore = environment(t, raw); const protectedPanel = harness({ state: authorState(raw) });
  await preview(protectedPanel);
  assert.deepEqual(protectedStore.calls[0].body.targetLevels, ['mild', 'extra_hot']);
  assert.match(text(protectedPanel.render()), /Set by you/);
  assert.equal(protectedPanel.props.state.form.cooking.spiceAlternatives.length, 1);
  protectedPanel.unmount();
  const unsupportedRecipe = rawRecipe(); unsupportedRecipe.ingredients[0].unit = 'toTaste';
  delete unsupportedRecipe.ingredients[0].quantity;
  const unsupportedStore = environment(t, unsupportedRecipe);
  const unsupported = harness({ state: authorState(unsupportedRecipe) }); await preview(unsupported);
  assert.equal(button(unsupported, 'Save Private Spice Draft').props.disabled, true);
  assert.equal(unsupportedStore.draft, null);
  unsupported.unmount();
});

test('lost publication acknowledgement reopens the committed receipt without another Recipe write', async (t) => {
  const store = environment(t); const refreshed = [];
  const h = harness({ state: authorState(store.recipe), afterPublication: (recipe) => refreshed.push(recipe) });
  await preview(h); await save(h); await approve(h);
  labeled(h, 'Confirm Publish Spice Changes').props.onChange({ target: { checked: true } });
  store.losePublish = true;
  await button(h, 'Publish Spice Changes').props.onClick();
  assert.equal(store.writes, 1);
  assert.match(text(h.render()), /needs confirmation from the server/);
  await open(h);
  assert.equal(store.draft.status, 'published');
  assert.equal(store.writes, 1);
  assert.equal(refreshed.length, 1);
  h.unmount();
});

test('authorization errors retain per-level edits and never bypass the private save gate', async (t) => {
  const store = environment(t); let lost = 0;
  const h = harness({ state: authorState(store.recipe), onAuthorityLost: () => { lost++; } });
  await preview(h);
  labeled(h, 'Temporary Mild quantity for usage 1').props.onChange({ target: { value: '0.125' } });
  store.error = { code: 'FORBIDDEN', message: 'Staff access is unavailable.', status: 403 };
  await save(h);
  assert.equal(lost, 1);
  assert.equal(labeled(h, 'Temporary Mild quantity for usage 1').props.value, '0.125');
  assert.equal(store.writes, 0);
  store.error = null;
  await save(h);
  assert.equal(store.draft.overrides.find((entry) => entry.spiceLevel === 'mild').quantity, 0.125);
  h.unmount();
});

test('private DTO identities and model overrides remain strictly validated', async (t) => {
  const store = environment(t); const h = harness({ state: authorState(store.recipe) });
  await preview(h); await save(h);
  const record = await backend.get(ID, DRAFT, ACTOR);
  for (const patch of [
    { recipeId: OTHER }, { version: -1 }, { status: 'approved' },
    { reviewDigest: 'bad' }, { stale: 'false' },
  ]) assert.throws(() => api.parseRecipeSpiceDraft({ ...record, ...patch }, ID, DRAFT));
  assert.throws(() => api.parseRecipeSpiceDraft(record, ID, OTHER));
  assert.equal(spiceDraftPayload(record.previewInput, record.preview, { mild: { 0: '0' } }), null);
  assert.equal(spiceDraftPayload(record.previewInput, record.preview, { mild: { 1: '4' } }), null);
  h.unmount();
});

test('Review & publish saves, approves and publishes in one confirmed action', async (t) => {
  const store = environment(t); const current = authorState(store.recipe); const published = [];
  const h = harness({ state: current, afterPublication: (recipe) => published.push(recipe) });
  await preview(h);
  assert.equal(button(h, 'Review & publish spice levels').props.disabled, false);
  button(h, 'Review & publish spice levels').props.onClick();
  assert.equal(store.writes, 0);
  assert.equal(button(h, 'Publish spice levels').props.disabled, true, 'needs the review confirmation first');
  checkText(h, 'I checked every level').props.onChange({ target: { checked: true } });
  await button(h, 'Publish spice levels').props.onClick();
  assert.equal(store.draft.status, 'published');
  assert.equal(store.writes, 1);
  assert.equal(published.length, 1);
  assert.equal(toPublicRecipe(store.recipe, { includeCooking: true }).cooking.spiceAlternatives.length, 3);
});
