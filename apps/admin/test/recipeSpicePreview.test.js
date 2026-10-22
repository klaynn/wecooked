import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { createServer } from 'vite';
import { formFromRecipe, buildStepPatch, publishBody, spicePreviewSnapshot, spicePreviewBlockReason, spicePreviewDisplayRows, spiceDraftPayload } from '../src/recipeAuthoring/recipeAuthoringModel.js';
import { initialAuthoringState, recipeAuthoringReducer, hasUnsavedChanges } from '../src/recipeAuthoring/recipeAuthoringState.js';

const require = createRequire(import.meta.url);
const { buildSpicePreview } = require('../../api/src/modules/recipes/recipe-spice-automation.service.js');
const vite = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), configFile: false, logLevel: 'silent',
  server: { middlewareMode: true }, appType: 'custom', esbuild: { jsx: 'automatic' }, optimizeDeps: { noDiscovery: true }, ssr: { external: ['@wecooked/contracts'] } });
after(() => vite.close());
const { SpicePreview, default: RecipeAuthoringSteps } = await vite.ssrLoadModule('/src/recipeAuthoring/RecipeAuthoringSteps.jsx');
const api = await vite.ssrLoadModule('/src/recipeApi.js');
const client = await vite.ssrLoadModule('/src/apiClient.js');
client.setAuthAdapter({ getAccessToken: () => 'moderator-test-token', refreshAccessToken: async () => false });
const ID = '507f1f77bcf86cd799439099', HEAT = '507f1f77bcf86cd799439011', OTHER = '507f1f77bcf86cd799439012';
const REVISION = '2026-10-17T01:00:00.000Z';
function rawRecipe() {
  const ingredient = (id, name) => ({ _id: id, name, isActive: true });
  return { _id: ID, title: 'Synthetic preview recipe', isActive: true, publicationStatus: 'draft', updatedAt: new Date(REVISION), servings: 4,
    ingredients: [
      { ingredientId: ingredient(HEAT, 'Chili'), quantity: 2, unit: 'g', note: 'sauce', optional: false },
      { ingredientId: ingredient(HEAT, 'Chili'), quantity: 3, unit: 'g', note: 'garnish', optional: true },
      { ingredientId: ingredient(OTHER, 'Garlic'), quantity: 4, unit: 'clove', note: 'aroma', optional: false },
    ], instructions: ['Simmer.'], cooking: { schemaVersion: 1, defaultSpiceLevel: 'medium', spiceAlternatives: [], stepTimers: [] } };
}
function staffRecipe(raw = rawRecipe()) {
  const usage = (entry) => ({ ...entry, ingredient: { id: entry.ingredientId._id, name: entry.ingredientId.name }, ingredientId: entry.ingredientId._id });
  return { ...raw, id: raw._id, updatedAt: raw.updatedAt.toISOString(), ingredients: raw.ingredients.map(usage),
    cooking: raw.cooking == null ? null : { ...raw.cooking, spiceAlternatives: raw.cooking.spiceAlternatives.map((entry) => ({ ...entry, ingredients: entry.ingredients.map(usage) })) } };
}
function state(raw = rawRecipe()) { return { ...initialAuthoringState({ recipe: staffRecipe(raw) }), currentStep: 'ingredients', status: 'idle' }; }
function body(extra = {}) { return { schemaVersion: 1, policyVersion: 'spice-suggestions-v1', expectedUpdatedAt: REVISION,
  baseSpiceLevel: 'medium', heatUsages: [{ usageIndex: 0, ingredientId: HEAT }], targetLevels: ['mild'], ...extra }; }
const defer = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
const ok = (value) => new Response(JSON.stringify({ success: true, data: { spiceSuggestions: value } }), { status: 200 });
function mockBackend(t, raw = rawRecipe()) {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; }); const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url, options }); return ok(buildSpicePreview(ID, raw, JSON.parse(options.body))); };
  return calls;
}
function harness(props, Component = SpicePreview) {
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
    const old = holder.current; holder.current = dispatcher; try { return Component(this.props); } finally { holder.current = old; } },
  unmount() { cleanups.forEach((fn) => fn()); } };
}
function nodes(tree) { if (!tree || typeof tree !== 'object') return []; return [tree, ...React.Children.toArray(tree.props?.children).flatMap(nodes)]; }
function text(tree) { if (typeof tree === 'string' || typeof tree === 'number') return String(tree); return tree ? React.Children.toArray(tree.props?.children).map(text).join(' ').replace(/\s+/g, ' ') : ''; }
const label = (h, value) => { const node = nodes(h.render()).find((node) => node.props?.['aria-label'] === value); assert.ok(node, `Missing control ${value}`); return node; };
const button = (h, value = 'Generate Spice Suggestions') => { const node = nodes(h.render()).find((node) => node.type === 'button' && text(node) === value); assert.ok(node, `Missing button ${value}`); return node; };
const heatLabel = (index) => `Adjust with Spice Level — Chili, usage ${index + 1}`;
const choose = (h, _target = 'mild', index = 0) => {
  h.props.state = { ...h.props.state, spiceAutomation: { schemaVersion: 1, heatUsages: [{ usageIndex: index, ingredientId: HEAT }] } };
  h.props.view = 'review';
  h.render();
};
const selectLevel = (h, target) => {
  const usageIndex = target === 'hot' ? 1 : 0;
  h.props.state = { ...h.props.state, spiceAutomation: { schemaVersion: 1, heatUsages: [{ usageIndex, ingredientId: HEAT }] } };
  h.render();
};

test('one staff request generates every unprotected non-base level for a specific duplicate use', async (t) => {
  const calls = mockBackend(t);
  const current = state();
  const before = JSON.stringify(current);
  const h = harness({ state: current });
  choose(h, 'hot', 1);
  await button(h).props.onClick();
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, new RegExp('/recipes/' + ID + '/spice-automation/preview$'));
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer moderator-test-token');
  assert.deepEqual(JSON.parse(calls[0].options.body), body({
    heatUsages: [{ usageIndex: 1, ingredientId: HEAT }],
    targetLevels: ['mild', 'hot', 'extra_hot'],
  }));
  assert.match(text(h.render()), /Mild.*Hot.*Extreme/);
  assert.equal(label(h, 'Temporary Hot quantity for usage 2').props.value, '4.5');
  label(h, 'Temporary Mild quantity for usage 2').props.onChange({ target: { value: '1 1/2' } });
  label(h, 'Temporary Hot quantity for usage 2').props.onChange({ target: { value: '5' } });
  assert.equal(label(h, 'Temporary Mild quantity for usage 2').props.value, '1 1/2');
  assert.equal(label(h, 'Temporary Hot quantity for usage 2').props.value, '5');
  assert.equal(label(h, 'Temporary Extreme quantity for usage 2').props.value, '6');
  assert.equal(JSON.stringify(current), before);
  assert.equal(hasUnsavedChanges(current), false);
  for (const step of ['basics', 'ingredients', 'instructions', 'details']) {
    assert.deepEqual(buildStepPatch(current.saved, current.form, step), {});
  }
  assert.equal(Object.hasOwn(publishBody(REVISION), 'spiceSuggestions'), false);
  h.unmount();
});

test('nested adjustments create separate overrides for level and usage and reject unsafe quantities', () => {
  const input = body({ targetLevels: ['mild', 'hot', 'extra_hot'] });
  const result = buildSpicePreview(ID, rawRecipe(), input);
  const payload = spiceDraftPayload(input, result, {
    mild: { 0: '1 1/2' }, hot: { 0: '3.5' },
  });
  assert.deepEqual(payload.overrides, [
    { spiceLevel: 'hot', usageIndex: 0, quantity: 3.5 },
    { spiceLevel: 'mild', usageIndex: 0, quantity: 1.5 },
  ]);
  assert.equal(spiceDraftPayload(input, result, { hot: { 0: '0' } }), null);
  assert.equal(spiceDraftPayload(input, result, { hot: { 2: '4' } }), null);
  assert.equal(spiceDraftPayload(input, result, { none: { 0: '1' } }), null);
});

test('heat usage selection uses a separate revision-checked save and distinguishes duplicate rows', async (t) => {
  const current = state(); const calls = []; let accepted = null;
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ success: true, data: { recipe: {
      ...staffRecipe(), updatedAt: '2026-10-17T01:00:00.001Z',
      spiceAutomation: { schemaVersion: 1, heatUsages: [{ usageIndex: 1, ingredientId: HEAT }] },
    } } }), { status: 200 });
  };
  const h = harness({ state: current, onHeatUsagesSaved: (recipe) => { accepted = recipe; } });
  label(h, heatLabel(1)).props.onChange({ target: { checked: true } });
  await button(h).props.onClick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.method, 'PATCH');
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    schemaVersion: 1, expectedUpdatedAt: REVISION,
    heatUsages: [{ usageIndex: 1, ingredientId: HEAT }],
  });
  assert.deepEqual(accepted.spiceAutomation.heatUsages, [{ usageIndex: 1, ingredientId: HEAT }]);
  h.unmount();
});

test('zero-selection view is compact and generation has an explicit state transition', async (t) => {
  const calls = mockBackend(t);
  const current = state();
  const h = harness({ state: current });
  assert.match(text(h.render()), /Does this recipe have different spice levels/);
  assert.doesNotMatch(text(h.render()), /Status not refreshed|Select one level|Target spice level/);
  const plainReview = harness({ state: current, view: 'review',
    children: React.createElement('p', null, 'Review the Recipe') });
  assert.match(text(plainReview.render()), /Review the Recipe/);
  assert.doesNotMatch(text(plainReview.render()), /Awaiting suggestions|Save and publish Spice Levels/);
  plainReview.unmount();
  h.props.state = { ...current, spiceAutomation: {
    schemaVersion: 1, heatUsages: [{ usageIndex: 0, ingredientId: HEAT }],
  } };
  assert.equal(button(h).props.disabled, false);
  await button(h).props.onClick();
  assert.equal(calls.length, 1, 'saved ticks go straight to the preview');
  const requested = recipeAuthoringReducer(current, { type: 'REQUEST_SPICE_GENERATION' });
  assert.equal(requested.currentStep, 'ingredients');
  assert.equal(requested.spiceGenerateRequested, true);
  assert.equal(recipeAuthoringReducer(requested, { type: 'SPICE_GENERATION_STARTED' }).spiceGenerateRequested, false);
  h.unmount();
});

test('Ingredients Generate transition requests all levels on Review without a second click', async (t) => {
  const calls = mockBackend(t);
  const current = state();
  current.spiceAutomation = { schemaVersion: 1,
    heatUsages: [{ usageIndex: 0, ingredientId: HEAT }] };
  let started = 0;
  const h = harness({ state: current, view: 'review', generateRequested: true,
    onGenerationStarted: () => { started += 1; } });
  h.render();
  await Promise.resolve();
  assert.equal(started, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].options.body).targetLevels, ['mild', 'hot', 'extra_hot']);
  assert.match(text(h.render()), /Mild.*Hot.*Extreme/);
  h.unmount();
});

test('protected authored levels are shown but excluded from the batch request', async (t) => {
  const raw = rawRecipe();
  raw.cooking.spiceAlternatives = [{ spiceLevel: 'hot', ingredients: [raw.ingredients[2]] }];
  const calls = mockBackend(t, raw);
  const h = harness({ state: state(raw) }); choose(h);
  await button(h).props.onClick();
  assert.deepEqual(JSON.parse(calls[0].options.body).targetLevels, ['mild', 'extra_hot']);
  assert.match(text(h.render()), /Set by you/);
  assert.match(text(h.render()), /Mild.*Hot.*Extreme/);
  assert.equal(nodes(h.render()).some((node) => node.props?.['aria-label']
    === 'Temporary Hot quantity for usage 1'), false);
  h.unmount();
});

test('unsupported toTaste and discrete warnings are shown without invented quantities', async (t) => {
  const raw = rawRecipe(); raw.ingredients[0].unit = 'toTaste'; delete raw.ingredients[0].quantity;
  mockBackend(t, raw);
  const h = harness({ state: state(raw) }); choose(h); await button(h).props.onClick();
  assert.match(text(h.render()), /These spice levels can’t be built yet/);
  assert.match(text(h.render()), /Chili is “to taste”, so there is no amount to scale/);
  assert.match(text(h.render()), /Fix the problems under “Amounts for each level” first/);
  assert.equal(button(h, 'Review & publish spice levels').props.disabled, true);
  assert.equal(button(h, 'Save Private Spice Draft').props.disabled, true);
  assert.equal(nodes(h.render()).some((node) => node.props?.['aria-label']
    === 'Temporary Mild quantity for usage 1'), false);
  h.unmount();
  const discrete = rawRecipe(); discrete.ingredients[0].unit = 'piece'; discrete.ingredients[0].quantity = 1;
  mockBackend(t, discrete);
  const d = harness({ state: state(discrete) }); choose(d); await button(d).props.onClick();
  assert.match(text(d.render()), /Fractional discrete-unit suggestion/);
  assert.equal(label(d, 'Temporary Mild quantity for usage 1').props.value, '0.5');
  d.unmount();
});

test('relevant unsaved edits and changed row identity block preview without saving', async (t) => {
  const calls = mockBackend(t); const original = state();
  for (const [field, value] of [
    ['ingredients', [...original.form.ingredients].reverse()],
    ['servings', '5'], ['instructions', ['Bake.']],
    ['cooking', { ...original.form.cooking, defaultSpiceLevel: 'hot' }],
  ]) {
    const next = recipeAuthoringReducer(original, { type: 'CHANGE', field, value });
    const h = harness({ state: { ...next, spiceAutomation: {
      schemaVersion: 1, heatUsages: [{ usageIndex: 0, ingredientId: HEAT }],
    } }, view: 'review' });
    assert.match(text(h.render()), /Save or discard|Ingredient rows changed|not saved yet/);
    assert.equal(nodes(h.render()).some((node) => node.type === 'button'
      && text(node) === 'Generate Spice Suggestions' && !node.props.disabled), false);
    h.unmount();
  }
  assert.equal(calls.length, 0);
  assert.equal(spicePreviewBlockReason({ ...original, recipeId: null }),
    'Save this recipe before requesting a spice preview.');
  const changed = { ...original.form, ingredients: [...original.form.ingredients].reverse() };
  assert.notEqual(spicePreviewSnapshot(changed), spicePreviewSnapshot(original.saved));
});

test('late preview results cannot restore a replaced recipe, revision or selection', async (t) => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  for (const replacement of ['revision', 'recipe', 'selection', 'unmount']) {
    const pending = defer();
    globalThis.fetch = () => pending.promise;
    const h = harness({ state: state() }); choose(h);
    const request = button(h).props.onClick();
    if (replacement === 'revision') h.props.state = { ...h.props.state, updatedAt: '2026-10-17T02:00:00.000Z' };
    if (replacement === 'recipe') h.props.expectedRecipeId = OTHER;
    if (replacement === 'selection') selectLevel(h, 'hot');
    h.render(); if (replacement === 'unmount') h.unmount();
    pending.resolve(ok(buildSpicePreview(ID, rawRecipe(),
      body({ targetLevels: ['mild', 'hot', 'extra_hot'] }))));
    await request;
    assert.doesNotMatch(text(h.render()), /Suggested: 1 g/);
    if (replacement !== 'unmount') h.unmount();
  }
});

test('preview errors can retry; authorization loss is reported and no draft is saved', async (t) => {
  const calls = mockBackend(t); const backendFetch = globalThis.fetch; let offline = true;
  globalThis.fetch = (...args) => {
    if (offline) { offline = false; return Promise.reject(new Error('Offline')); }
    return backendFetch(...args);
  };
  const h = harness({ state: state() }); choose(h);
  await button(h).props.onClick();
  assert.match(text(h.render()), /Check your connection/);
  await button(h, 'Retry suggestions').props.onClick();
  assert.equal(calls.length, 1);
  button(h, 'Discard suggestions').props.onClick();
  h.unmount();
  for (const status of [401, 403]) {
    let lost = 0;
    globalThis.fetch = async () => new Response(JSON.stringify({
      success: false, error: { code: 'FORBIDDEN', message: 'No access' },
    }), { status });
    const view = harness({ state: state(), onAuthorityLost: () => { lost += 1; } });
    choose(view); await button(view).props.onClick();
    assert.equal(lost, 1);
    assert.match(text(view.render()), status === 401 ? /session expired/ : /access is unavailable/);
    view.unmount();
  }
});

test('client rejects malformed preview DTOs and ordinary Recipe payloads exclude suggestions', async (t) => {
  const calls = mockBackend(t); const valid = buildSpicePreview(ID, rawRecipe(), body());
  for (const change of [
    { recipeId: OTHER }, { recipeUpdatedAt: '2026-10-17T02:00:00Z' },
    { schemaVersion: 2 }, { persistenceAllowed: true }, { candidates: [] },
  ]) assert.throws(() => api.parseRecipeSpicePreview({ ...valid, ...change }, ID, body()),
    { code: 'RECIPE_SPICE_PREVIEW_MALFORMED' });
  await assert.rejects(api.previewRecipeSpiceSuggestions(ID, { ...body(), overrides: [] }),
    { code: 'RECIPE_SPICE_PREVIEW_MALFORMED' });
  assert.equal(calls.length, 0);
  const current = state();
  assert.deepEqual(buildStepPatch(current.saved, current.form, 'ingredients'), {});
  assert.equal(Object.hasOwn(publishBody(REVISION), 'spiceSuggestions'), false);
});

test('legacy None stays outside ordinary flame choices while its backend omission remains exact', () => {
  const current = state();
  const h = harness({ state: current });
  assert.doesNotMatch(text(h.render()), /Status not refreshed/);
  h.props.view = 'review'; choose(h);
  assert.doesNotMatch(text(h.render()), /None.*Awaiting suggestions/);
  const result = buildSpicePreview(ID, rawRecipe(), body({ targetLevels: ['none'] }));
  const rows = spicePreviewDisplayRows(current.saved, result.candidates[0]);
  assert.equal(rows[0].kind, 'removed');
  assert.equal(rows[1].proposed.quantity, 3);
  assert.equal(rows[2].proposed.quantity, 4);
  h.unmount();
});

test('normal Review hides legacy maintenance until explicitly opened', () => {
  const current = state();
  const tree = RecipeAuthoringSteps({ authoring: {
    state: { ...current, currentStep: 'review' }, change() {}, dispatch() {}, busy: false,
  }, canUploadRecipeImage: false });
  assert.ok(nodes(tree).some((node) => node.type === SpicePreview));
  const reviewElement = nodes(tree).find((node) => node.type?.name === 'RecipeReview');
  assert.ok(reviewElement);
  assert.equal(reviewElement.props.onManageExistingCooking instanceof Function, true);
});

test('spice section starts behind a Yes/No question and shows four baseline buttons once answered Yes', () => {
  const raw = rawRecipe(); raw.cooking = null;
  const h = harness({ state: state(raw), change: () => {} });
  const first = text(h.render());
  assert.match(first, /Does this recipe have different spice levels/);
  assert.doesNotMatch(first, /How spicy is the recipe as written/);
  assert.equal(nodes(h.render()).some((node) => node.props?.className === 'wc-heat-usage-control'), false);
  button(h, 'Yes, mild to extreme').props.onClick();
  const second = text(h.render());
  assert.match(second, /How spicy is the recipe as written/);
  for (const level of ['Mild', 'Medium', 'Hot', 'Extreme']) button(h, level);
  assert.match(second, /Spicier or milder with this ingredient/);
  assert.match(second, /Usually adds heat/);
  h.unmount();
});

test('a recipe that already has spice levels cannot switch the section off and explains the locked baseline', () => {
  const raw = rawRecipe();
  raw.cooking.spiceAlternatives = [{ spiceLevel: 'mild', ingredients: [{ ingredientId: { _id: HEAT, name: 'Chili', isActive: true }, quantity: 1, unit: 'g', note: '', optional: false }] }];
  const h = harness({ state: state(raw), change: () => {} });
  assert.equal(button(h, 'No, one heat level').props.disabled, true);
  assert.match(text(h.render()), /already has spice versions, so its baseline is fixed/);
  assert.equal(button(h, 'Hot').props.disabled, true);
  h.unmount();
});

test('a baseline that is not saved yet says so, explains each greyed-out control, and offers Save baseline', () => {
  const raw = rawRecipe(); raw.cooking = null;
  let saves = 0;
  const h = harness({ state: state(raw), change: () => {}, onSaveRecipe: () => { saves += 1; } });
  button(h, 'Yes, mild to extreme').props.onClick();
  // The moderator picks Hot: a local edit only, not saved.
  h.props.state = { ...h.props.state, form: { ...h.props.state.form,
    cooking: { schemaVersion: 1, defaultSpiceLevel: 'hot', spiceAlternatives: [], stepTimers: [] } } };
  const out = text(h.render());
  assert.match(out, /Hot is chosen but not saved yet/);
  assert.match(out, /These tick boxes unlock once the baseline above is saved/);
  assert.match(out, /Save the baseline first/, 'each disabled tick box says why');
  assert.doesNotMatch(out, /Save or discard ingredient, serving, instruction and cooking edits/, 'no vague duplicate message');
  assert.equal(label(h, heatLabel(0)).props.disabled, true);
  assert.equal(button(h).props.disabled, true);
  button(h, 'Save baseline').props.onClick();
  assert.equal(saves, 1);
  h.unmount();
});

test('the baseline prompt is gone once it is saved, and the screen confirms what was saved', () => {
  const h = harness({ state: state(), change: () => {}, onSaveRecipe: () => {} });
  const out = text(h.render());
  assert.match(out, /Saved: Medium/);
  assert.doesNotMatch(out, /not saved yet/);
  assert.equal(nodes(h.render()).some((node) => node.type === 'button' && text(node) === 'Save baseline'), false);
  assert.equal(label(h, heatLabel(0)).props.disabled, false);
  h.unmount();
});

test('the four numbered sections mark the one you are on from what is saved', () => {
  const current = (h) => text(nodes(h.render()).find((node) => node.type === 'section' && node.props['aria-current'] === 'step'));
  // No baseline saved yet.
  const raw = rawRecipe(); raw.cooking = null;
  const fresh = harness({ state: state(raw), change: () => {} });
  button(fresh, 'Yes, mild to extreme').props.onClick();
  assert.match(text(fresh.render()), /How spicy.*Which ingredients.*Amounts for each level.*Publish/);
  assert.match(current(fresh), /How spicy/);
  fresh.unmount();
  // Baseline saved, nothing ticked.
  const noMarks = harness({ state: state(), change: () => {} });
  assert.match(current(noMarks), /Which ingredients/);
  noMarks.unmount();
  // Baseline saved and a heat ingredient saved: next is checking amounts.
  const marked = harness({ state: { ...state(), spiceAutomation: { schemaVersion: 1, heatUsages: [{ usageIndex: 0, ingredientId: HEAT }] } }, change: () => {} });
  assert.match(current(marked), /Amounts for each level/);
  marked.unmount();
});

test('the spice section explains the idea in plain words with an example', () => {
  const raw = rawRecipe(); raw.cooking = null;
  const h = harness({ state: state(raw), change: () => {} });
  const out = text(h.render());
  assert.match(out, /Cooks can choose how spicy the dish is/);
  assert.match(out, /Example: a Medium recipe uses 2 chilies/);
  assert.doesNotMatch(out, /heat usage|authored alternative|protected/i);
  h.unmount();
});

test('the review screen shows the same card: amounts, then publish', () => {
  const h = harness({ state: { ...state(), spiceAutomation: { schemaVersion: 1, heatUsages: [{ usageIndex: 0, ingredientId: HEAT }] } },
    view: 'review', change: () => {}, children: React.createElement('p', null, 'Review the Recipe') });
  const out = text(h.render());
  assert.match(out, /Amounts for each level.*Publish.*Cooks see nothing until you confirm/);
  const current = nodes(h.render()).find((node) => node.type === 'section' && node.props['aria-current'] === 'step');
  assert.match(text(current), /Amounts for each level/);
  h.unmount();
});

test('hot ingredients are ticked from a checklist inside the spice card', () => {
  const h = harness({ state: state(), change: () => {} });
  const checklist = nodes(h.render()).find((node) => node.type === 'ul' && node.props.className === 'wc-spice-checklist');
  assert.ok(checklist, 'checklist is part of the spice card');
  assert.match(text(checklist), /Chili/);
  h.unmount();
});

test('Generate shows the amounts table inside the same card, with one row per hot ingredient', async (t) => {
  mockBackend(t);
  const h = harness({ state: { ...state(), spiceAutomation: { schemaVersion: 1, heatUsages: [{ usageIndex: 0, ingredientId: HEAT }] } },
    change: () => {} });
  assert.equal(nodes(h.render()).some((node) => node.type === 'table'), false);
  await button(h).props.onClick();
  const out = h.render();
  const table = nodes(out).find((node) => node.type === 'table');
  assert.ok(table, 'amounts table appears');
  assert.equal(nodes(table).filter((node) => node.type === 'tr' && node.props.children).length, 2, 'header row and one ingredient row');
  assert.match(text(table), /Mild.*Medium.*Hot.*Extreme/);
  assert.ok(nodes(out).find((node) => node.type === 'ul' && node.props.className === 'wc-spice-checklist'), 'setup stays on the same screen');
  h.unmount();
});

test('when ticking waits on unsaved edits, one Save button appears beside the checklist', () => {
  let saves = 0;
  const original = state();
  const edited = recipeAuthoringReducer(original, { type: 'CHANGE', field: 'servings', value: '5' });
  const h = harness({ state: edited, change: () => {}, onSaveRecipe: () => { saves += 1; } });
  const out = text(h.render());
  assert.match(out, /You have edits that aren’t saved yet\. Tick the heat ingredients now/);
  // Ticking is allowed while edits are unsaved: the tick is kept and shown as checked.
  const box = () => { const list = nodes(h.render()).find((node) => node.type === 'ul' && node.props.className === 'wc-spice-checklist');
    return nodes(list).find((node) => node.type === 'input' && node.props.type === 'checkbox'); };
  assert.equal(box().props.disabled, false);
  assert.equal(box().props.checked, false);
  box().props.onChange({ target: { checked: true } });
  assert.equal(box().props.checked, true);
  button(h, 'Save edits and keep my ticks').props.onClick();
  assert.equal(saves, 1);
  h.unmount();
  // A clean recipe shows no such message and the boxes are live.
  const clean = harness({ state: state(), change: () => {}, onSaveRecipe: () => {} });
  assert.doesNotMatch(text(clean.render()), /aren’t saved yet/);
  assert.equal(label(clean, heatLabel(0)).props.disabled, false);
  clean.unmount();
});

test('a to-taste ingredient cannot be newly ticked, but an existing tick can be removed', () => {
  const checklistBox = (h) => {
    const list = nodes(h.render()).find((node) => node.type === 'ul' && node.props.className === 'wc-spice-checklist');
    return nodes(list).find((node) => node.type === 'input' && node.props.type === 'checkbox');
  };
  const raw = rawRecipe(); raw.ingredients[0].unit = 'toTaste'; delete raw.ingredients[0].quantity;
  const h = harness({ state: state(raw), change: () => {} });
  assert.equal(checklistBox(h).props.disabled, true);
  assert.match(text(h.render()), /“To taste” has no amount to scale/);
  const ticked = harness({ state: { ...state(raw), spiceAutomation: { schemaVersion: 1, heatUsages: [{ usageIndex: 0, ingredientId: HEAT }] } }, change: () => {} });
  assert.equal(checklistBox(ticked).props.disabled, false, 'an existing tick can still be unticked');
  h.unmount(); ticked.unmount();
});
