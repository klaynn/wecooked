const PASSWORD_MIN_CHARS = 8;
const PASSWORD_MAX_UTF8_BYTES = 72;
const PASSWORD_ALLOWED_SPECIAL_CHARS = '!@#$%&*?_-.';
const EMAIL_MAX_CHARS = 254;

const INGREDIENT_CATEGORIES = Object.freeze([
  'produce',
  'meat',
  'seafood',
  'dairy',
  'egg',
  'grain',
  'legume',
  'nutSeed',
  'herb',
  'spice',
  'oilFat',
  'sweetener',
  'baking',
  'condiment',
  'beverage',
  'protein',
  'pantry',
  'soy',
]);

const INGREDIENT_CATEGORY_LABELS = Object.freeze({
  produce: 'Produce',
  meat: 'Meat',
  seafood: 'Seafood',
  dairy: 'Dairy',
  egg: 'Egg',
  grain: 'Grain',
  legume: 'Legume',
  nutSeed: 'Nut / seed',
  herb: 'Herb',
  spice: 'Spice',
  oilFat: 'Oil / fat',
  sweetener: 'Sweetener',
  baking: 'Baking',
  condiment: 'Condiment',
  beverage: 'Beverage',
  protein: 'Protein',
  pantry: 'Pantry',
  soy: 'Soy',
});

const RECIPE_REGIONS = Object.freeze([
  'national-capital-region', 'cordillera-administrative-region', 'ilocos-region',
  'cagayan-valley', 'central-luzon', 'calabarzon', 'mimaropa-region',
  'bicol-region', 'western-visayas', 'negros-island-region', 'central-visayas',
  'eastern-visayas', 'zamboanga-peninsula', 'northern-mindanao', 'davao-region',
  'soccsksargen', 'caraga', 'bangsamoro-autonomous-region-in-muslim-mindanao',
]);
const RECIPE_REGION_LABELS = Object.freeze({
  'national-capital-region': 'National Capital Region (NCR)',
  'cordillera-administrative-region': 'Cordillera Administrative Region (CAR)',
  'ilocos-region': 'Ilocos Region',
  'cagayan-valley': 'Cagayan Valley',
  'central-luzon': 'Central Luzon',
  calabarzon: 'CALABARZON',
  'mimaropa-region': 'MIMAROPA Region',
  'bicol-region': 'Bicol Region',
  'western-visayas': 'Western Visayas',
  'negros-island-region': 'Negros Island Region (NIR)',
  'central-visayas': 'Central Visayas',
  'eastern-visayas': 'Eastern Visayas',
  'zamboanga-peninsula': 'Zamboanga Peninsula',
  'northern-mindanao': 'Northern Mindanao',
  'davao-region': 'Davao Region',
  soccsksargen: 'SOCCSKSARGEN',
  caraga: 'Caraga',
  'bangsamoro-autonomous-region-in-muslim-mindanao': 'Bangsamoro Autonomous Region in Muslim Mindanao (BARMM)',
});
const RECIPE_CATEGORIES = Object.freeze(['breakfast', 'lunch', 'dinner', 'snack']);
const RECIPE_CATEGORY_LABELS = Object.freeze({ breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' });
const RECIPE_DIETARY_TAGS = Object.freeze(['vegetarian', 'vegan', 'pescatarian', 'glutenFree', 'dairyFree', 'nutFree']);
const RECIPE_DIETARY_TAG_LABELS = Object.freeze({
  vegetarian: 'Vegetarian', vegan: 'Vegan', pescatarian: 'Pescatarian',
  glutenFree: 'Gluten-free', dairyFree: 'Dairy-free', nutFree: 'Nut-free',
});

const UPPERCASE_LETTER_PATTERN = /\p{Lu}/u;
const LOWERCASE_LETTER_PATTERN = /\p{Ll}/u;
const ASCII_DIGIT_PATTERN = /[0-9]/;
const APPROVED_SPECIAL_PATTERN = /[!@#$%&*?_.-]/;
const SUPPORTED_PASSWORD_PATTERN = /^[\p{L}0-9!@#$%&*?_.-]+$/u;

const NEW_PASSWORD_ERROR_MESSAGES = Object.freeze({
  MIN_CHARS: `Password must contain at least ${PASSWORD_MIN_CHARS} characters.`,
  UPPERCASE: 'Password must contain at least one uppercase letter.',
  LOWERCASE: 'Password must contain at least one lowercase letter.',
  DIGIT: 'Password must contain at least one number.',
  SPECIAL: `Password must contain at least one of: ${PASSWORD_ALLOWED_SPECIAL_CHARS
    .split('')
    .join(' ')}.`,
  UNSUPPORTED: 'Password contains unsupported characters.',
  MAX_BYTES: `Password must be ${PASSWORD_MAX_UTF8_BYTES} UTF-8 bytes or fewer.`,
});

// The same rules as validateNewPassword, as plain data, for clients that cannot import this
// package (the API's web password-reset page embeds them). Regex sources are meant to be
// compiled with the 'u' flag.
const NEW_PASSWORD_RULES = Object.freeze({
  minChars: PASSWORD_MIN_CHARS,
  maxBytes: PASSWORD_MAX_UTF8_BYTES,
  uppercase: UPPERCASE_LETTER_PATTERN.source,
  lowercase: LOWERCASE_LETTER_PATTERN.source,
  digit: ASCII_DIGIT_PATTERN.source,
  special: APPROVED_SPECIAL_PATTERN.source,
  supported: SUPPORTED_PASSWORD_PATTERN.source,
});

// Dependency-free and consistent with UTF-8 encoders: lone UTF-16 surrogates
// count as the three-byte replacement character, while valid surrogate pairs
// count as one four-byte Unicode code point.
function utf8ByteLength(value) {
  let bytes = 0;

  for (let index = 0; index < value.length; index += 1) {
    const codePoint = value.codePointAt(index);
    if (codePoint <= 0x7f) {
      bytes += 1;
    } else if (codePoint <= 0x7ff) {
      bytes += 2;
    } else if (codePoint <= 0xffff) {
      bytes += 3;
    } else {
      bytes += 4;
      index += 1;
    }
  }

  return bytes;
}

function validateNewPassword(password) {
  const errors = [];

  if (Array.from(password).length < PASSWORD_MIN_CHARS) {
    errors.push(NEW_PASSWORD_ERROR_MESSAGES.MIN_CHARS);
  }
  if (!UPPERCASE_LETTER_PATTERN.test(password)) {
    errors.push(NEW_PASSWORD_ERROR_MESSAGES.UPPERCASE);
  }
  if (!LOWERCASE_LETTER_PATTERN.test(password)) {
    errors.push(NEW_PASSWORD_ERROR_MESSAGES.LOWERCASE);
  }
  if (!ASCII_DIGIT_PATTERN.test(password)) {
    errors.push(NEW_PASSWORD_ERROR_MESSAGES.DIGIT);
  }
  if (!APPROVED_SPECIAL_PATTERN.test(password)) {
    errors.push(NEW_PASSWORD_ERROR_MESSAGES.SPECIAL);
  }
  if (!SUPPORTED_PASSWORD_PATTERN.test(password)) {
    errors.push(NEW_PASSWORD_ERROR_MESSAGES.UNSUPPORTED);
  }
  if (utf8ByteLength(password) > PASSWORD_MAX_UTF8_BYTES) {
    errors.push(NEW_PASSWORD_ERROR_MESSAGES.MAX_BYTES);
  }

  return errors;
}

// Moderator application. One short plain-text answer, kept deliberately small:
// it is the only free text the applicant supplies, so it is bounded, link-free
// and markup-free. The API and the admin form share these rules.
const MODERATOR_STATEMENT_MIN_CHARS = 30;
const MODERATOR_STATEMENT_MAX_CHARS = 500;
const MODERATOR_STATEMENT_MAX_PARAGRAPHS = 3;
const MODERATOR_GUIDELINES_VERSION = '2026-10-v1';
// A newly approved moderator's recipes need admin review until this many have been approved.
const MODERATOR_PROBATION_APPROVED_RECIPES = 10;
const RECIPE_REVIEW_REJECTION_MAX_CHARS = 500;
// An applicant's free-text answer is erased this many days after the decision on it.
const MODERATOR_STATEMENT_RETENTION_DAYS = 90;
const MODERATOR_STATEMENT_ERROR_MESSAGES = Object.freeze({
  MIN: `Write at least ${MODERATOR_STATEMENT_MIN_CHARS} characters.`,
  MAX: `Keep it to ${MODERATOR_STATEMENT_MAX_CHARS} characters or fewer.`,
  PARAGRAPHS: `Use at most ${MODERATOR_STATEMENT_MAX_PARAGRAPHS} paragraphs.`,
  MARKUP: 'Remove the < and > characters. Plain text only.',
  LINKS: 'Remove links. Describe your experience in your own words.',
  CONTROL: 'Remove unsupported characters.',
});

// Normalises line endings, trims, trims each line's trailing spaces and
// collapses runs of blank lines to one blank line.
function normalizeModeratorStatement(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Control, invisible and line/paragraph-separator code points are refused;
// the line feed is the only control character allowed (it separates lines).
function hasUnsupportedStatementCharacter(text) {
  for (const character of text) {
    const code = character.codePointAt(0);
    if (code === 10) continue;
    if (code < 32 || (code >= 127 && code <= 159)) return true;
    if ((code >= 0x200b && code <= 0x200f) || code === 0x2028 || code === 0x2029 || code === 0xfeff) {
      return true;
    }
  }
  return false;
}

// Returns a list of messages for a statement (empty list means acceptable).
// Expects normalizeModeratorStatement output.
function validateModeratorStatement(value) {
  const errors = [];
  const text = typeof value === 'string' ? value : '';
  const length = [...text].length;
  if (length < MODERATOR_STATEMENT_MIN_CHARS) errors.push(MODERATOR_STATEMENT_ERROR_MESSAGES.MIN);
  if (length > MODERATOR_STATEMENT_MAX_CHARS) errors.push(MODERATOR_STATEMENT_ERROR_MESSAGES.MAX);
  if (text.split(/\n\s*\n/).filter((part) => part.trim()).length > MODERATOR_STATEMENT_MAX_PARAGRAPHS) {
    errors.push(MODERATOR_STATEMENT_ERROR_MESSAGES.PARAGRAPHS);
  }
  if (/[<>]/.test(text)) errors.push(MODERATOR_STATEMENT_ERROR_MESSAGES.MARKUP);
  if (/(?:[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\bhttps?\b)/i.test(text)) {
    errors.push(MODERATOR_STATEMENT_ERROR_MESSAGES.LINKS);
  }
  if (hasUnsupportedStatementCharacter(text)) errors.push(MODERATOR_STATEMENT_ERROR_MESSAGES.CONTROL);
  return errors;
}

module.exports = {
  PASSWORD_MIN_CHARS,
  PASSWORD_MAX_UTF8_BYTES,
  PASSWORD_ALLOWED_SPECIAL_CHARS,
  EMAIL_MAX_CHARS,
  MODERATOR_STATEMENT_MIN_CHARS,
  MODERATOR_STATEMENT_MAX_CHARS,
  MODERATOR_STATEMENT_MAX_PARAGRAPHS,
  MODERATOR_GUIDELINES_VERSION,
  MODERATOR_PROBATION_APPROVED_RECIPES,
  RECIPE_REVIEW_REJECTION_MAX_CHARS,
  MODERATOR_STATEMENT_RETENTION_DAYS,
  MODERATOR_STATEMENT_ERROR_MESSAGES,
  normalizeModeratorStatement,
  validateModeratorStatement,
  INGREDIENT_CATEGORIES,
  INGREDIENT_CATEGORY_LABELS,
  RECIPE_REGIONS,
  RECIPE_REGION_LABELS,
  RECIPE_CATEGORIES,
  RECIPE_CATEGORY_LABELS,
  RECIPE_DIETARY_TAGS,
  RECIPE_DIETARY_TAG_LABELS,
  NEW_PASSWORD_ERROR_MESSAGES,
  NEW_PASSWORD_RULES,
  utf8ByteLength,
  validateNewPassword,
};
