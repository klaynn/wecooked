import { RECIPE_UNITS } from '../api/recipeOptions';

// Amount the cook intends to use for a swapped ingredient. Typed by the user
// and unverified: the catalog supplies no equivalent amount. Units come from
// the canonical measurement set, minus the quantity-less "toTaste".
export const SWAP_AMOUNT_UNITS = RECIPE_UNITS.filter((unit) => unit !== 'toTaste');
export const SWAP_AMOUNT_ERROR = 'Enter a positive amount and choose a unit, or use guidance only.';

const DECIMAL = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

export function isValidSwapAmount(quantity, unit) {
  const text = typeof quantity === 'string' ? quantity.trim() : '';
  return DECIMAL.test(text) && text.length <= 24 && Number(text) > 0 && Number.isFinite(Number(text))
    && SWAP_AMOUNT_UNITS.includes(unit);
}
