import { SWAP_AMOUNT_UNITS } from './swapAmount';

// Catalog substitution ratio: "use `substituteAmount` parts of the substitute
// for every `sourceAmount` parts of the source". Both are positive finite
// numbers validated by the API; the parts share the original ingredient's unit.

export function isValidRatio(ratio) {
  return !!ratio && Number.isFinite(ratio.sourceAmount) && ratio.sourceAmount > 0
    && Number.isFinite(ratio.substituteAmount) && ratio.substituteAmount > 0;
}

function trim(value) {
  return String(Math.round(value * 1000) / 1000);
}

// Amount of the substitute to use for a known original amount, e.g. 2 tbsp of
// butter with a 1 : 0.75 ratio -> { quantity: '1.5', unit: 'tbsp' }. Returns
// null when the original has no measurable amount (to taste, unknown unit).
export function computeSwapAmount(original, ratio) {
  const quantity = Number(original?.quantity);
  if (!isValidRatio(ratio) || !Number.isFinite(quantity) || quantity <= 0
    || !SWAP_AMOUNT_UNITS.includes(original?.unit)) return null;
  const scaled = Math.round((quantity * ratio.substituteAmount / ratio.sourceAmount) * 1000) / 1000;
  if (!(scaled > 0) || scaled > 1e9) return null;
  return { quantity: trim(scaled), unit: original.unit };
}

function fraction(value) {
  const near = [[0.25, '1/4'], [1 / 3, '1/3'], [0.5, '1/2'], [2 / 3, '2/3'], [0.75, '3/4']]
    .find(([target]) => Math.abs(value - target) < 0.005);
  return near ? near[1] : null;
}

function friendly(value) {
  const whole = Math.floor(value);
  const part = fraction(value - whole);
  if (part) return whole > 0 ? `${whole} ${part}` : part;
  return trim(value);
}

// "1 : 0.75" -> readable "Use 3/4 for every 1". Equal amounts read "1 : 1".
export function formatSwapRatio(ratio) {
  if (!isValidRatio(ratio)) return '';
  if (ratio.sourceAmount === ratio.substituteAmount) return 'Use 1 : 1';
  return `Use ${friendly(ratio.substituteAmount)} for every ${friendly(ratio.sourceAmount)}`;
}
