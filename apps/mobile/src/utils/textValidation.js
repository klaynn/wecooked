// Client-side text rules shared by the mobile forms. The API remains the
// authority (it trims and length-checks); these only give earlier, clearer
// feedback and block obviously unusable input.

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const MARKUP_CHARS = /[<>]/;
const HAS_LETTER = /\p{L}/u;
// Posts, comments and reviews may be emoji-only, but not just digits or symbols.
const HAS_CONTENT = /[\p{L}\p{Extended_Pictographic}]/u;

export const NAME_MAX_LENGTH = 100;

export function collapseWhitespace(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

// Name: at least one letter, no control characters or angle brackets.
// Digits, emoji and common punctuation stay allowed so existing accounts can
// still save their profile.
export function getNameError(value, { label = 'Name' } = {}) {
  const name = collapseWhitespace(value);
  if (!name) return `${label} is required.`;
  if (name.length > NAME_MAX_LENGTH) return `${label} must be ${NAME_MAX_LENGTH} characters or fewer.`;
  if (CONTROL_CHARS.test(name) || MARKUP_CHARS.test(name)) return `${label} contains characters that aren’t allowed.`;
  if (!HAS_LETTER.test(name)) return `${label} must include at least one letter.`;
  return null;
}

// Short free-text list entries (dietary preferences, allergies).
export function getEntryError(value, { max = 50 } = {}) {
  const entry = collapseWhitespace(value);
  if (!entry) return 'Preference entries cannot be empty.';
  if (entry.length > max) return `Keep entries under ${max} characters`;
  if (CONTROL_CHARS.test(entry) || MARKUP_CHARS.test(entry)) return 'Remove unsupported characters.';
  if (!HAS_LETTER.test(entry)) return 'Entries must include at least one letter.';
  return null;
}

export function getBioError(value, { max = 500 } = {}) {
  const bio = String(value == null ? '' : value);
  if (bio.length > max) return `Bio must be ${max} characters or fewer.`;
  if (CONTROL_CHARS.test(bio)) return 'Bio contains characters that aren’t allowed.';
  return null;
}

// Live hint for a multi-line composer (post caption, comment, review).
// Returns null while the draft is empty, so a pristine field shows nothing.
export function getComposerHint(value, { max, label = 'Text' }) {
  const raw = String(value == null ? '' : value);
  if (raw.length === 0) return null;
  if (raw.trim().length === 0) return `${label} can’t be blank.`;
  if (CONTROL_CHARS.test(raw)) return `${label} contains characters that aren’t allowed.`;
  if (!HAS_CONTENT.test(raw)) return `${label} needs at least one letter.`;
  if (raw.length >= max) return `Character limit reached (${max}).`;
  return null;
}
