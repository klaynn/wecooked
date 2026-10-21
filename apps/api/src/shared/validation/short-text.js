const { freeTextRefinement } = require('./free-text');

// Short single-line labels typed by people (display names, dietary entries):
// no control characters or line breaks, at least one letter, no angle brackets.
// Mirrors apps/mobile/src/utils/textValidation.js so both sides agree.
const letterRule = freeTextRefinement({ requireLetter: true });

function shortTextRefinement(value, context) {
  letterRule(value, context);
  if (/[<>]/.test(value)) {
    context.addIssue({ code: 'custom', message: 'Remove unsupported characters.' });
  }
}

module.exports = { shortTextRefinement };
