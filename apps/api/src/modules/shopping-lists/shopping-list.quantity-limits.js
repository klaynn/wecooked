// Per-unit ceilings for a quantity typed into one shopping-list request.
// 500 g is normal, 500 tbsp is not. Merged totals from several recipes may grow
// past a single-entry limit, so this is checked on the request, not the sum.
// Keep in step with apps/mobile/src/utils/quantityValidation.js.
const LIMITS = {
  g: 5000, kg: 50, lb: 100, oz: 200,
  ml: 5000, l: 50,
  tsp: 100, tbsp: 100, cup: 50,
  piece: 200, clove: 100, slice: 100, can: 50, pack: 50, bunch: 50, pinch: 50,
};
const DEFAULT_LIMIT = 1000;

function quantityLimitFor(unit) {
  return LIMITS[unit] ?? DEFAULT_LIMIT;
}

function exceedsQuantityLimit(quantity, unit) {
  return typeof quantity === 'number' && unit !== 'toTaste' && quantity > quantityLimitFor(unit);
}

module.exports = { quantityLimitFor, exceedsQuantityLimit };
