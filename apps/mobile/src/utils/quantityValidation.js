// Client-side sanity limits for shopping quantities. The API only requires a
// finite number > 0; these keep obvious typos ("55555 tbsp") from being saved.
// Limits are per unit because 500 g is normal and 500 tbsp is not.
const LIMITS = {
  g: 5000, kg: 50, lb: 100, oz: 200,
  ml: 5000, l: 50,
  tsp: 100, tbsp: 100, cup: 50,
  piece: 200, clove: 100, slice: 100, can: 50, pack: 50, bunch: 50, pinch: 50,
};
const DEFAULT_LIMIT = 1000;
const MAX_DECIMALS = 2;
const NUMBER = /^\d*(?:[.,]\d*)?$/;

export function quantityLimitFor(unit) {
  return LIMITS[unit] ?? DEFAULT_LIMIT;
}

// Keeps only digits and one decimal separator while typing; caps decimals.
export function sanitizeQuantityInput(raw) {
  const text = String(raw == null ? '' : raw).replace(/[^0-9.,]/g, '');
  const first = text.search(/[.,]/);
  const cleaned = first === -1 ? text
    : text.slice(0, first + 1) + text.slice(first + 1).replace(/[.,]/g, '');
  const [whole, fraction] = cleaned.split(/[.,]/);
  return fraction === undefined ? whole.slice(0, 6) : `${whole.slice(0, 6)}.${fraction.slice(0, MAX_DECIMALS)}`;
}

// -> { value: number|null, error: string|null }. An empty field has no error
// text yet (the caller decides whether "required" applies).
export function validateQuantity(raw, unit) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return { value: null, error: null };
  if (!NUMBER.test(text) || text === '.' || text === ',') {
    return { value: null, error: 'Enter a number, like 2 or 0.5.' };
  }
  const normalized = text.replace(',', '.');
  const [, fraction = ''] = normalized.split('.');
  if (fraction.length > MAX_DECIMALS) {
    return { value: null, error: `Use at most ${MAX_DECIMALS} decimal places.` };
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) {
    return { value: null, error: 'Enter a quantity greater than zero.' };
  }
  const limit = quantityLimitFor(unit);
  if (value > limit) {
    return { value: null, error: `That's a lot for ${unit || 'this unit'}. Keep it at ${limit} or less.` };
  }
  return { value, error: null };
}
