import {
  collapseWhitespace,
  getBioError,
  getComposerHint,
  getEntryError,
  getNameError,
} from '../src/utils/textValidation';

describe('getNameError', () => {
  test.each([
    ['', 'Name is required.'],
    ['   ', 'Name is required.'],
    ['1234', 'Name must include at least one letter.'],
    ['!!!', 'Name must include at least one letter.'],
    ['<b>Ana</b>', 'Name contains characters that aren’t allowed.'],
    ['Ana\u0007', 'Name contains characters that aren’t allowed.'],
  ])('rejects %j', (value, message) => {
    expect(getNameError(value)).toBe(message);
  });

  test('rejects names over 100 characters', () => {
    expect(getNameError('a'.repeat(101))).toBe('Name must be 100 characters or fewer.');
  });

  test.each(['Ana', "Mary-Jane O'Neil", 'José Ñ', 'Juan dela Cruz Jr.', '李雷', 'Ana 2'])('accepts %j', (value) => {
    expect(getNameError(value)).toBeNull();
  });
});

describe('getEntryError', () => {
  test('rejects empty, symbol-only, markup and long entries', () => {
    expect(getEntryError('  ')).toBe('Preference entries cannot be empty.');
    expect(getEntryError('123')).toBe('Entries must include at least one letter.');
    expect(getEntryError('<script>')).toBe('Remove unsupported characters.');
    expect(getEntryError('a'.repeat(51))).toBe('Keep entries under 50 characters');
  });

  test('accepts ordinary entries', () => {
    expect(getEntryError('Low-FODMAP')).toBeNull();
    expect(getEntryError('No pork (religious)')).toBeNull();
  });
});

describe('getBioError', () => {
  test('enforces length and control characters, allows blank', () => {
    expect(getBioError('')).toBeNull();
    expect(getBioError('x'.repeat(501))).toBe('Bio must be 500 characters or fewer.');
    expect(getBioError('hi\u0000')).toBe('Bio contains characters that aren’t allowed.');
    expect(getBioError('Home cook from Cebu\nLove adobo')).toBeNull();
  });
});

describe('getComposerHint', () => {
  test('asks for a letter when the text is only digits or symbols, but allows emoji', () => {
    expect(getComposerHint('--000', { max: 100, label: 'Post' })).toBe('Post needs at least one letter.');
    expect(getComposerHint('😋', { max: 100, label: 'Post' })).toBeNull();
  });
  const opts = { max: 10, label: 'Comment' };
  test('is silent for empty and ordinary drafts', () => {
    expect(getComposerHint('', opts)).toBeNull();
    expect(getComposerHint('nice', opts)).toBeNull();
  });
  test('flags blank, control characters and the limit', () => {
    expect(getComposerHint('   ', opts)).toBe('Comment can’t be blank.');
    expect(getComposerHint('a\u0001', opts)).toBe('Comment contains characters that aren’t allowed.');
    expect(getComposerHint('x'.repeat(10), opts)).toBe('Character limit reached (10).');
  });
});

test('collapseWhitespace', () => {
  expect(collapseWhitespace('  a \n\t b  ')).toBe('a b');
  expect(collapseWhitespace(null)).toBe('');
});

describe('accountPreferences uses the shared entry rules', () => {
  const { addPreference, editPreference } = require('../src/account/accountPreferences');
  test('rejects symbol-only and markup entries, collapses spaces', () => {
    expect(addPreference([], '###').error).toBe('Entries must include at least one letter.');
    expect(addPreference([], '<b>').error).toBe('Remove unsupported characters.');
    expect(addPreference([], '  No   pork ')).toEqual({ values: ['No pork'], error: null });
    expect(editPreference(['Vegan'], 'Vegan', '!!').error).toBe('Entries must include at least one letter.');
  });
});
