import { RECIPE_UNITS, unitLabel } from '../src/api/recipeOptions';
import {
  cookModeIngredientChecklist,
  formatFriendlyQuantity,
  formatQuantity,
  ingredientPrimaryLine,
  scaleQuantity,
} from '../src/utils/recipe';

const fs = require('fs');
const path = require('path');

const readScreen = (name) => fs.readFileSync(path.join(__dirname, '../src/screens', name), 'utf8');

function sourceRegion(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from === -1 || to === -1 || to <= from) {
    throw new Error(`recipeUnitContract: could not locate ${start} source region`);
  }
  return source.slice(from, to);
}

const recipeDetailSource = readScreen('RecipeDetailScreen.js');
const shoppingListSource = readScreen('ShoppingListScreen.js');
const recipeUtilSource = fs.readFileSync(path.join(__dirname, '../src/utils/recipe.js'), 'utf8');

describe('canonical Recipe unit contract', () => {
  const expected = ['g', 'kg', 'lb', 'oz', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'piece', 'clove', 'slice', 'can', 'pack', 'bunch', 'pinch', 'toTaste'];

  it('keeps the exact backend-aligned 17-value order and pound/ounce labels', () => {
    expect(RECIPE_UNITS).toEqual(expected);
    expect(unitLabel('lb')).toBe('lb');
    expect(unitLabel('oz')).toBe('oz');
  });

  it.each([
    ['lb', 0.75, '0.75 lb Spaghetti'],
    ['oz', 8, '8 oz Pancit Canton Noodles'],
  ])('renders %s unchanged in Recipe Detail helpers', (unit, quantity, expectedLine) => {
    expect(ingredientPrimaryLine({ ingredient: { name: expectedLine.split(' ').slice(2).join(' ') }, quantity, unit })).toBe(expectedLine);
  });

  it.each([
    ['lb', 0.75, '0.75'],
    ['oz', 8, '8'],
  ])('preserves %s quantities through the production display primitives', (unit, quantity, expectedQuantity) => {
    expect(formatQuantity(scaleQuantity(quantity, 4, 4))).toBe(expectedQuantity);
    expect(formatQuantity(quantity)).toBe(expectedQuantity);
    expect(unitLabel(unit)).toBe(unit);
  });

  it('connects the canonical formatter to the actual Recipe Detail quantity render path', () => {
    const formatter = sourceRegion(
      recipeDetailSource,
      'function ingredientDisplayRow(entry, opts) {',
      'function ApiRecipeDetail('
    );
    const dataPath = sourceRegion(
      recipeDetailSource,
      'const ingredientRows = useMemo(',
      'const recipeContext = useMemo('
    );
    const renderPath = sourceRegion(
      recipeDetailSource,
      '{ingredientRows.length === 0 ? (',
      'style={styles.ddNutritionCard}'
    );

    expect(formatter).toMatch(/scaleQuantity\(entry\.quantity, opts\.selectedServings, opts\.baseServings\)/);
    expect(formatter).toMatch(/const qty = formatFriendlyQuantity\(quantity\)/);
    const fractionWrapper = sourceRegion(
      recipeUtilSource,
      'export function formatFriendlyQuantity(value) {',
      '\n}'
    );
    expect(fractionWrapper).toMatch(/const formatted = formatQuantity\(value\)/);
    expect(fractionWrapper).toMatch(/if \(!closest \|\| closest\.difference > tolerance\) return formatted/);
    expect(formatter).toMatch(/const unit = entry\.unit \? unitLabel\(entry\.unit\) : ''/);
    expect(formatter).toMatch(/qtyText = \[qty, unit\]\.filter\(Boolean\)\.join\(' '\)/);
    expect(formatter).not.toMatch(/entry\.unit\s*===\s*['"](?:lb|oz)['"]/);
    expect(dataPath).toMatch(/\(selectedIngredients \|\| \[\]\)[\s\S]*\.map\(\(entry\) => ingredientDisplayRow\(entry, \{ selectedServings: servings, baseServings \}\)\)/);
    expect(renderPath).toMatch(/ingredientRows\.map\(\(row, i\) =>/);
    expect(renderPath).toMatch(/\{row\.qtyText \? <QuantityText text=\{row\.qtyText\} style=\{styles\.ddIngredientQty\} fractionStyle=\{styles\.ddIngredientFraction\} \/> : null\}/);
  });

  it.each([
    [0.75, 'lb', 4, 4, '3/4 lb', '0.75'],
    [8, 'oz', 4, 4, '8 oz', '8'],
    [0.5, 'oz', 4, 4, '1/2 oz', '0.5'],
    [1.2, 'lb', 4, 5, '1 1/2 lb', '1.5'],
    [1, 'cup', 4, 5, '1 1/4 cup', '1.25'],
    [2, 'kg', 4, 5, '2 1/2 kg', '2.5'],
    [1 / 3, 'cup', 4, 8, '2/3 cup', '0.667'],
    [0.181, 'lb', 4, 4, '0.181 lb', '0.181'],
  ])('formats the production fraction path for %s %s at %s to %s servings without altering numeric data',
    (quantity, unit, baseServings, selectedServings, shown, canonical) => {
      const formatter = sourceRegion(recipeDetailSource,
        'function ingredientDisplayRow(entry, opts) {', 'function ApiRecipeDetail(');
      // Evaluate the actual screen-local pure helpers with the real canonical
      // primitives; do not duplicate or mock their fraction/scaling arithmetic.
      const displayRow = new Function('formatFriendlyQuantity', 'scaleQuantity', 'unitLabel',
        `${formatter}\nreturn ingredientDisplayRow;`)(formatFriendlyQuantity, scaleQuantity, unitLabel);
      const entry = { ingredient: { id: 'ingredient', name: 'Ingredient' }, quantity, unit };
      const before = JSON.stringify(entry);
      expect(displayRow(entry, { baseServings, selectedServings }).qtyText).toBe(shown);
      expect(formatQuantity(scaleQuantity(quantity, selectedServings, baseServings))).toBe(canonical);
      expect(cookModeIngredientChecklist({ servings: baseServings, ingredients: [entry] }, selectedServings))
        .toEqual([{ name: 'Ingredient', qty: shown }]);
      expect(JSON.stringify(entry)).toBe(before);
    });

  it('connects the canonical formatter to the actual Shopping List quantity render path', () => {
    const formatter = sourceRegion(
      shoppingListSource,
      'function itemAmountText(item) {',
      'function ItemRow('
    );
    const rowPath = sourceRegion(
      shoppingListSource,
      'function ItemRow(',
      'export default function ShoppingListScreen('
    );

    expect(formatter).toMatch(/const quantity = formatFriendlyQuantity\(item\.quantity\)/);
    expect(formatter).toMatch(/const unit = item\.unit \? unitLabel\(item\.unit\) : ''/);
    expect(formatter).toMatch(/return \[quantity, unit\]\.filter\(Boolean\)\.join\(' '\) \|\| null/);
    expect(formatter).not.toMatch(/item\.unit\s*===\s*['"](?:lb|oz)['"]/);
    expect(rowPath).toMatch(/const amount = itemAmountText\(item\)/);
    expect(rowPath).toMatch(/\{amount \? <Text style=\{styles\.qty\}>\{amount\}<\/Text> : null\}/);
  });

  it.each([['lb', 0.75, '3/4 lb'], ['oz', 8, '8 oz']])('renders %s in Cook Mode with the same friendly fractions and no conversion', (unit, quantity, shown) => {
    const recipe = { servings: 4, ingredients: [{ ingredient: { name: 'Ingredient' }, quantity, unit }] };
    expect(cookModeIngredientChecklist(recipe, 4)).toEqual([{ name: 'Ingredient', qty: shown }]);
  });

  it('keeps lb/oz available to the shared manual Shopping List picker mirror', () => {
    expect(RECIPE_UNITS.slice(2, 4)).toEqual(['lb', 'oz']);
  });
});
