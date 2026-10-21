const { validateFreeText } = require('@wecooked/contracts');

// Zod refinement over the shared free-text rules. Apply after trim/length checks:
//   z.string().trim().min(1).max(n).superRefine(freeTextRefinement({ requireLetter: true }))
function freeTextRefinement(options) {
  return (value, context) => {
    for (const message of validateFreeText(value, options)) {
      context.addIssue({ code: 'custom', message });
    }
  };
}

// For optional text that may be empty (notes): checks only when something was typed.
function optionalFreeTextRefinement(options) {
  const check = freeTextRefinement(options);
  return (value, context) => {
    if (value) check(value, context);
  };
}

// Posts, comments and reviews: the shared social rule, plus real content (a letter
// or an emoji) so filler like "--000" is not a post. Newlines are allowed.
const socialRule = freeTextRefinement({ allowNewlines: true, quality: 'social' });
function socialTextRefinement(value, context) {
  socialRule(value, context);
  if (!/[\p{L}\p{Extended_Pictographic}]/u.test(value)) {
    context.addIssue({ code: 'custom', message: 'Write something with at least one letter.' });
  }
}

function optionalSocialTextRefinement(value, context) {
  if (value) socialTextRefinement(value, context);
}

module.exports = { freeTextRefinement, optionalFreeTextRefinement, socialTextRefinement, optionalSocialTextRefinement };
