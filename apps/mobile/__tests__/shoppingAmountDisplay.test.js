import { INGREDIENT_CATEGORIES } from '@wecooked/contracts';
import { AMOUNT_HIDDEN_CATEGORIES, showsShoppingAmount } from '../src/utils/shoppingListGrouping';
import { formatFriendlyQuantity } from '../src/utils/recipe';

const fs = require('fs');
const path = require('path');

describe('shopping list amount visibility', () => {
  it('only lists real catalog categories', () => {
    for (const category of AMOUNT_HIDDEN_CATEGORIES) expect(INGREDIENT_CATEGORIES).toContain(category);
  });

  it.each(['spice', 'herb', 'condiment', 'pantry', 'beverage'])('hides the amount for %s', (category) => {
    expect(showsShoppingAmount({ type: 'ingredient', category })).toBe(false);
  });

  it.each(['produce', 'meat', 'seafood', 'dairy', 'egg', 'grain', 'legume', 'nutSeed',
    'oilFat', 'sweetener', 'baking', 'protein', 'soy'])('keeps the amount for %s', (category) => {
    expect(showsShoppingAmount({ type: 'ingredient', category })).toBe(true);
  });

  it('keeps the amount when the category is unavailable and never shows one for custom items', () => {
    expect(showsShoppingAmount({ type: 'ingredient', category: null })).toBe(true);
    expect(showsShoppingAmount({ type: 'custom', category: 'produce' })).toBe(false);
  });

  it('the screen gates the amount and the edit button on the same rule', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/screens/ShoppingListScreen.js'), 'utf8');
    expect(source).toMatch(/if \(!showsShoppingAmount\(item\)\) return null/);
    expect(source).toMatch(/item\.type === 'ingredient' && showsShoppingAmount\(item\)/);
  });
});

describe('formatFriendlyQuantity', () => {
  it.each([
    [1 / 3, '1/3'], [0.33, '1/3'], [0.67, '2/3'], [0.5, '1/2'], [0.25, '1/4'],
    [1.5, '1 1/2'], [2, '2'], [250, '250'], [0.4, '2/5'], [0.45, '0.45'], [0.181, '0.181'],
  ])('%s -> %s', (value, shown) => {
    expect(formatFriendlyQuantity(value)).toBe(shown);
  });

  it('returns null for missing or non-positive values', () => {
    expect(formatFriendlyQuantity(null)).toBeNull();
    expect(formatFriendlyQuantity(0)).toBeNull();
    expect(formatFriendlyQuantity(-1)).toBeNull();
  });

  it('the ingredients screen uses it', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/screens/RecipeIngredientsScreen.js'), 'utf8');
    expect(source).toMatch(/formatFriendlyQuantity\(entry\.quantity\)/);
  });
});
