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

module.exports = { freeTextRefinement, optionalFreeTextRefinement };
