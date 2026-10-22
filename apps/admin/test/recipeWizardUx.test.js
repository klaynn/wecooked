import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root: adminRoot, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});
const { default: RecipeAuthoringSteps } = await server.ssrLoadModule('/src/recipeAuthoring/RecipeAuthoringSteps.jsx');
test.after(async () => { await server.close(); });

function detailsMarkup(formPatch = {}, fieldErrors = {}) {
  return renderToStaticMarkup(React.createElement(RecipeAuthoringSteps, {
    authoring: {
      state: {
        currentStep: 'details', fieldErrors, recipeId: null,
        form: {
          difficulty: '', prepTimeMinutes: '', cookTimeHours: '', cookTimeMinutePart: '', servings: '',
          region: '', category: '', dietaryTags: [], nutrition: null, servingTimePolicy: null, cooking: null,
          ...formPatch,
        },
      },
      change: () => {}, busy: false,
    },
    canUploadRecipeImage: false, onAuthorityLost: () => {},
  }));
}

const pressed = (markup, group) => {
  const section = markup.match(new RegExp(`role="group" aria-label="${group}">([\\s\\S]*?)</div>`))?.[1] || '';
  return [...section.matchAll(/<button[^>]*aria-pressed="true"[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
};

test('essentials come first and show the saved choices as selected chips', () => {
  const markup = detailsMarkup({
    difficulty: 'medium', prepTimeMinutes: '15', cookTimeHours: '1', cookTimeMinutePart: '30',
    servings: '4', region: 'calabarzon', category: 'dinner', dietaryTags: ['vegan'],
  });
  assert.deepEqual(pressed(markup, 'Difficulty'), ['Medium']);
  assert.deepEqual(pressed(markup, 'Category'), ['Dinner']);
  assert.match(markup, /<option value="calabarzon" selected="">CALABARZON<\/option>/);
  assert.deepEqual(pressed(markup, 'Prep time presets'), ['15 min']);
  assert.deepEqual(pressed(markup, 'Cooking time presets'), ['1.5 hr']);
  assert.match(markup, /<input type="checkbox" checked=""[^>]*\/><span>Vegan<\/span>/);
  assert.match(markup, /aria-label="Fewer servings"/);
  assert.match(markup, /aria-label="More servings"/);
  // The essentials appear before the optional extras.
  assert.ok(markup.indexOf('aria-label="Essentials"') < markup.indexOf('Optional extras'));
});

test('technical extras start collapsed with a plain status, and open themselves when they have an error', () => {
  const collapsed = detailsMarkup();
  assert.match(collapsed, /<summary><span>Serving time<\/span><em>Automatic estimate<\/em>/);
  assert.match(collapsed, /<summary><span>Nutrition per serving<\/span><em>Not added<\/em>/);
  assert.doesNotMatch(collapsed, /<details class="wc-adv" open/);

  const withNutritionError = detailsMarkup(
    { nutrition: { caloriesKcal: '', proteinGrams: '', carbohydrateGrams: '', fatGrams: '', sugarGrams: '', fiberGrams: '' }, nutritionSource: { kind: 'manual', label: '', url: '' } },
    { 'nutrition.caloriesKcal': 'Enter calories.' },
  );
  assert.match(withNutritionError, /<details class="wc-adv" open=""><summary><span>Nutrition per serving<\/span><em>Added<\/em>/);
});

test('a field error on a chip group marks the group invalid and shows the message', () => {
  const markup = detailsMarkup({}, { category: 'Choose a supported category.' });
  assert.match(markup, /<fieldset class="wc-choice" aria-invalid="true"[^>]*><legend>Category<\/legend>/);
  assert.match(markup, /Choose a supported category\./);
});

test('every approved option is offered and nothing is selected for an empty recipe', () => {
  const markup = detailsMarkup();
  assert.match(markup, /<option value="" selected="">Not specified<\/option>/);
  assert.equal(pressed(markup, 'Category').length, 0);
  assert.equal(pressed(markup, 'Difficulty').length, 0);
});
