import test from 'node:test';
import assert from 'node:assert/strict';
import { hasNumberSignOrPadding, parsePlainDecimal, parsePlainInteger } from '../src/numberInput.js';
import {
  emptyRecipeForm, parseIngredientQuantity, validateStep,
} from '../src/recipeAuthoring/recipeAuthoringModel.js';

const JUNK = ['---0000', '--00000000', '-0', '-5', '+5', '0000', '0005', '1e3', '0x10', 'Infinity', '1,5', ' - ', '5-', '--'];

test('plain integers and decimals accept normal digits only', () => {
  for (const good of ['0', '7', '120', ' 45 ']) assert.ok(Number.isInteger(parsePlainInteger(good)), good);
  for (const good of ['0', '0.5', '.5', '12.75', '3']) assert.ok(Number.isFinite(parsePlainDecimal(good)), good);
  for (const bad of JUNK) {
    assert.ok(Number.isNaN(parsePlainInteger(bad)), `integer ${bad}`);
    assert.ok(Number.isNaN(parsePlainDecimal(bad)), `decimal ${bad}`);
  }
  assert.equal(hasNumberSignOrPadding('---0000'), true);
  assert.equal(hasNumberSignOrPadding('0005'), true);
  assert.equal(hasNumberSignOrPadding('abc'), false);
});

test('ingredient quantity rejects negatives, dashes and padded zeros', () => {
  for (const bad of ['---0000', '-1', '-0', '+1', '0000', '0005', '1e3']) assert.equal(parseIngredientQuantity(bad), null, bad);
  assert.equal(parseIngredientQuantity('2'), 2);
  assert.equal(parseIngredientQuantity('1 1/2'), 1.5);
  assert.equal(parseIngredientQuantity('.5'), 0.5);
});

test('servings, times and nutrition refuse negatives and dash filler with a clear hint', () => {
  const form = emptyRecipeForm();
  for (const bad of ['---0000', '-1', '-0', '0005']) {
    form.servings = bad;
    assert.match(validateStep(form, 'details').servings, /whole number/i, bad);
  }
  form.servings = '---0000';
  assert.match(validateStep(form, 'details').servings, /no minus sign/i);
  form.servings = '4';
  assert.equal(validateStep(form, 'details').servings, undefined);
  form.prepTimeMinutes = '-0';
  assert.ok(validateStep(form, 'details').prepTimeMinutes);

  const nutrition = { caloriesKcal: '---0000', proteinGrams: '-0', carbohydrateGrams: '12.5', fatGrams: '0005', sugarGrams: '1e2', fiberGrams: '3' };
  const withNutrition = { ...emptyRecipeForm(), nutrition, nutritionSource: { label: 'USDA', url: '' } };
  const errors = validateStep(withNutrition, 'details');
  assert.ok(errors['nutrition.caloriesKcal'] && errors['nutrition.proteinGrams'] && errors['nutrition.fatGrams'] && errors['nutrition.sugarGrams']);
  assert.equal(errors['nutrition.carbohydrateGrams'], undefined);
  assert.equal(errors['nutrition.fiberGrams'], undefined);
});
