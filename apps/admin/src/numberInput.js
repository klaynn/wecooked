// Strict number entry for quantities, times, servings, nutrition and ratios.
// Only plain digits are accepted: no sign ("-5", "+5", "---0000"), no exponent ("1e3"), no hex
// ("0x10"), and no padded zeros ("0005", "0000"). A leading ".5" or "0.5" is fine for decimals.

const PLAIN_INTEGER = /^(?:0|[1-9]\d*)$/;
const PLAIN_DECIMAL = /^(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)$/;

export function parsePlainInteger(value) {
  const text = String(value ?? '').trim();
  return PLAIN_INTEGER.test(text) ? Number(text) : Number.NaN;
}

export function parsePlainDecimal(value) {
  const text = String(value ?? '').trim();
  if (!PLAIN_DECIMAL.test(text)) return Number.NaN;
  const number = Number(text);
  return Number.isFinite(number) ? number : Number.NaN;
}

// True for text that starts like a signed or zero-padded number, so the message can say what is
// actually wrong instead of a generic range error.
export function hasNumberSignOrPadding(value) {
  return /^[\s]*[-+]|^\s*0\d/.test(String(value ?? ''));
}

export const PLAIN_NUMBER_HINT = 'Use digits only, with no minus sign or extra zeros.';
