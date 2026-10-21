import { quantityLimitFor, sanitizeQuantityInput, validateQuantity } from '../src/utils/quantityValidation';

describe('validateQuantity', () => {
  it.each([
    ['2', 'cup', 2], ['0.5', 'cup', 0.5], ['0,5', 'kg', 0.5], ['.5', 'tsp', 0.5], ['250', 'g', 250],
    [' 3 ', 'piece', 3], ['5000', 'g', 5000], ['50', 'kg', 50],
  ])('accepts %j %s', (raw, unit, value) => {
    expect(validateQuantity(raw, unit)).toEqual({ value, error: null });
  });

  it('rejects the 55555 typo for every unit', () => {
    for (const unit of ['g', 'kg', 'lb', 'oz', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'piece', 'clove', 'slice', 'can', 'pack', 'bunch', 'pinch']) {
      expect(validateQuantity('55555', unit).value).toBeNull();
      expect(validateQuantity('55555', unit).error).toMatch(/Keep it at/);
    }
  });

  it.each([
    ['5001', 'g'], ['51', 'kg'], ['101', 'tbsp'], ['201', 'piece'],
  ])('enforces the per-unit ceiling for %s %s', (raw, unit) => {
    expect(validateQuantity(raw, unit).error).toMatch(new RegExp(`Keep it at ${quantityLimitFor(unit)} or less`));
  });

  it.each([['abc'], ['1e3'], ['-2'], ['1.2.3'], ['--000'], ['.'], ['2 3']])('rejects non-numbers like %j', (raw) => {
    expect(validateQuantity(raw, 'g').value).toBeNull();
    expect(validateQuantity(raw, 'g').error).toBe('Enter a number, like 2 or 0.5.');
  });

  it('rejects zero and too many decimals', () => {
    expect(validateQuantity('0', 'g').error).toBe('Enter a quantity greater than zero.');
    expect(validateQuantity('0.00', 'g').error).toBe('Enter a quantity greater than zero.');
    expect(validateQuantity('1.234', 'g').error).toBe('Use at most 2 decimal places.');
  });

  it('treats an empty field as no value without an error', () => {
    expect(validateQuantity('', 'g')).toEqual({ value: null, error: null });
    expect(validateQuantity(null, 'g')).toEqual({ value: null, error: null });
  });
});

describe('sanitizeQuantityInput', () => {
  it.each([
    ['12abc', '12'], ['1.2.3', '1.23'], ['1,5', '1.5'], ['1.239', '1.23'], ['-5', '5'], ['1234567', '123456'], ['', ''],
  ])('%j -> %j', (raw, expected) => {
    expect(sanitizeQuantityInput(raw)).toBe(expected);
  });
});
