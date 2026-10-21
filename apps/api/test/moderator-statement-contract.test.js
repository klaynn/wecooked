const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MODERATOR_STATEMENT_MIN_CHARS,
  MODERATOR_STATEMENT_MAX_CHARS,
  MODERATOR_STATEMENT_MAX_PARAGRAPHS,
  MODERATOR_STATEMENT_ERROR_MESSAGES: MESSAGES,
  normalizeModeratorStatement,
  validateModeratorStatement,
} = require('@wecooked/contracts');

const GOOD = 'I have cooked Filipino home food for ten years and keep a small recipe notebook.';
const check = (value) => validateModeratorStatement(normalizeModeratorStatement(value));

test('the agreed limits are 30-500 characters and 3 paragraphs', () => {
  assert.equal(MODERATOR_STATEMENT_MIN_CHARS, 30);
  assert.equal(MODERATOR_STATEMENT_MAX_CHARS, 500);
  assert.equal(MODERATOR_STATEMENT_MAX_PARAGRAPHS, 3);
});

test('a normal plain-text answer, including several paragraphs and accents, is accepted', () => {
  assert.deepEqual(check(GOOD), []);
  assert.deepEqual(check(`${GOOD}\n\n${GOOD}\n\nMaraming salamat po, Señora José!`), []);
});

// Exactly n characters of ordinary-looking words, so the length rules are tested on their own.
function words(n) {
  let text = '';
  while (text.length < n) text += 'abcde ';
  return text.slice(0, n).replace(/ $/, 'a');
}

test('length is counted after normalisation and in code points, at both boundaries', () => {
  assert.deepEqual(check(words(30)), []);
  assert.deepEqual(check(words(29)), [MESSAGES.MIN]);
  assert.deepEqual(check(words(500)), []);
  assert.deepEqual(check(words(501)), [MESSAGES.MAX]);
  assert.deepEqual(check(`   ${words(29)}   `), [MESSAGES.MIN]);
  // 500 emoji are 500 characters, not 1000 UTF-16 units.
  assert.deepEqual(check('\u{1F372}\u{1F35A} '.repeat(166) + '\u{1F372}\u{1F35A}'), []);
  // A long run of one character is filler, not an answer.
  assert.deepEqual(check('a'.repeat(40)), [MESSAGES.QUALITY]);
  assert.deepEqual(check('--00000000'.padEnd(40, '0')), [MESSAGES.QUALITY]);
});

test('more than three paragraphs is refused; extra blank lines do not add paragraphs', () => {
  const four = ['One one one one one.', 'Two two two two two.', 'Three three three three.', 'Four four four four.'];
  assert.deepEqual(check(four.slice(0, 3).join('\n\n')), []);
  assert.deepEqual(check(four.join('\n\n')), [MESSAGES.PARAGRAPHS]);
  assert.deepEqual(check(`${four[0]}\n\n\n\n\n\n${four[1]}\n\n\n${four[2]}`), []);
});

test('markup characters are refused', () => {
  assert.deepEqual(check(`${GOOD} <script>alert(1)</script>`), [MESSAGES.MARKUP]);
  assert.deepEqual(check(`${GOOD} 3 > 2`), [MESSAGES.MARKUP]);
});

test('links in any common form are refused', () => {
  for (const link of ['https://example.org', 'http://example.org', 'HTTPS://X.IO', 'www.example.org',
    'ftp://example.org/file', 'javascript://x', 'see http now']) {
    assert.deepEqual(check(`${GOOD} ${link}`), [MESSAGES.LINKS], link);
  }
});

test('control, invisible and separator characters are refused, line breaks are not', () => {
  for (const code of [0x00, 0x07, 0x0b, 0x1b, 0x7f, 0x85, 0x200b, 0x200e, 0x2028, 0x2029, 0xfeff]) {
    assert.deepEqual(check(`${GOOD.slice(0, 10)}${String.fromCodePoint(code)}${GOOD.slice(10)}`), [MESSAGES.CONTROL], code.toString(16));
  }
  assert.deepEqual(check(`${GOOD}\n${GOOD}`), []);
  assert.deepEqual(check(`${GOOD}\r\n${GOOD}`), []);
});

test('normalisation unifies line endings, trims, and collapses blank-line runs', () => {
  assert.equal(normalizeModeratorStatement('  a  \r\n\r\n\r\n\r\nb  '), 'a\n\nb');
  assert.equal(normalizeModeratorStatement(undefined), '');
  assert.equal(normalizeModeratorStatement(null), '');
});

test('a non-string value is treated as empty rather than throwing', () => {
  assert.deepEqual(validateModeratorStatement(undefined), [MESSAGES.MIN]);
  assert.deepEqual(validateModeratorStatement(42), [MESSAGES.MIN]);
});
