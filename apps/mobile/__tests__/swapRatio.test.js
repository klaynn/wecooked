import { computeSwapAmount, formatSwapRatio, isValidRatio } from '../src/utils/swapRatio';
import { ingredientIconName, FALLBACK_INGREDIENT_ICON } from '../src/utils/ingredientIcon';

describe('computeSwapAmount', () => {
  it('applies substituteAmount / sourceAmount in the original unit', () => {
    expect(computeSwapAmount({ quantity: 2, unit: 'tbsp' }, { sourceAmount: 1, substituteAmount: 0.75 })).toEqual({ quantity: '1.5', unit: 'tbsp' });
    expect(computeSwapAmount({ quantity: 1, unit: 'cup' }, { sourceAmount: 2, substituteAmount: 1 })).toEqual({ quantity: '0.5', unit: 'cup' });
    expect(computeSwapAmount({ quantity: 3, unit: 'piece' }, { sourceAmount: 1, substituteAmount: 1 })).toEqual({ quantity: '3', unit: 'piece' });
  });
  it.each([
    [{ quantity: null, unit: 'g' }], [{ quantity: 0, unit: 'g' }], [{ quantity: 2, unit: 'toTaste' }],
    [{ quantity: 2, unit: null }], [undefined],
  ])('returns null without a measurable original %j', (original) => {
    expect(computeSwapAmount(original, { sourceAmount: 1, substituteAmount: 1 })).toBeNull();
  });
  it('returns null for an invalid ratio or an amount that rounds to nothing', () => {
    expect(computeSwapAmount({ quantity: 1, unit: 'g' }, { sourceAmount: 0, substituteAmount: 1 })).toBeNull();
    expect(computeSwapAmount({ quantity: 1, unit: 'g' }, undefined)).toBeNull();
    expect(computeSwapAmount({ quantity: 0.001, unit: 'g' }, { sourceAmount: 100, substituteAmount: 1 })).toBeNull();
  });
});

describe('formatSwapRatio', () => {
  it('reads naturally', () => {
    expect(formatSwapRatio({ sourceAmount: 1, substituteAmount: 1 })).toBe('Use 1 : 1');
    expect(formatSwapRatio({ sourceAmount: 1, substituteAmount: 0.75 })).toBe('Use 3/4 for every 1');
    expect(formatSwapRatio({ sourceAmount: 2, substituteAmount: 3 })).toBe('Use 3 for every 2');
    expect(formatSwapRatio({ sourceAmount: 1, substituteAmount: 1.5 })).toBe('Use 1 1/2 for every 1');
    expect(formatSwapRatio(null)).toBe('');
    expect(isValidRatio({ sourceAmount: 1, substituteAmount: NaN })).toBe(false);
  });
});

describe('ingredientIconName', () => {
  it.each([
    ['Large Egg', undefined, 'egg-outline'], ['Buttermilk', undefined, 'cup-water'], ['Unsalted Butter', undefined, 'cheese'],
    ['Olive Oil', undefined, 'bottle-tonic-outline'], ['Brown Sugar', undefined, 'spoon-sugar'], ['Sea Salt', undefined, 'shaker-outline'],
    ['Mystery', 'spice', 'chili-mild-outline'], ['Mystery', undefined, FALLBACK_INGREDIENT_ICON],
  ])('%s (%s) -> %s', (name, category, icon) => {
    expect(ingredientIconName(name, category)).toBe(icon);
  });
});

describe('listedAmount', () => {
  const { listedAmount } = require('../src/utils/listedAmount');
  const items = [
    { ingredientId: 'AAAAAAAAAAAAAAAAAAAAAAAA', unit: 'tbsp', quantity: 1.5 },
    { ingredientId: 'aaaaaaaaaaaaaaaaaaaaaaaa', unit: 'tbsp', quantity: 1 },
    { ingredientId: 'aaaaaaaaaaaaaaaaaaaaaaaa', unit: 'cup', quantity: 2 },
    { type: 'custom', label: 'Foil' },
  ];
  it('totals the same ingredient in the same unit, case-insensitively', () => {
    expect(listedAmount(items, 'aaaaaaaaaaaaaaaaaaaaaaaa', 'tbsp')).toEqual({ listed: true, quantity: 2.5, unit: 'tbsp' });
  });
  it('reports listed without a total when only other units exist, and not listed when absent', () => {
    expect(listedAmount(items, 'aaaaaaaaaaaaaaaaaaaaaaaa', 'g')).toEqual({ listed: true, quantity: null, unit: 'g' });
    expect(listedAmount(items, 'bbbbbbbbbbbbbbbbbbbbbbbb', 'tbsp')).toEqual({ listed: false, quantity: null, unit: 'tbsp' });
    expect(listedAmount(undefined, 'aaaaaaaaaaaaaaaaaaaaaaaa', 'tbsp').listed).toBe(false);
  });
});
