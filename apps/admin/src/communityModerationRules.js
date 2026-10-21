import { FREE_TEXT_MIN, validateFreeText } from '@wecooked/contracts';

export const REMOVAL_REASON_MAX_CHARS = 500;

// The same reason rules the API enforces, so the form can explain a problem before sending.
// Returns the first problem or ''.
export function removalReasonProblem(reason) {
  const text = String(reason ?? '').trim();
  if (!text) return '';
  if (text.length < FREE_TEXT_MIN.rejectionReason) return `Write at least ${FREE_TEXT_MIN.rejectionReason} characters.`;
  if (text.length > REMOVAL_REASON_MAX_CHARS) return `Keep the reason to ${REMOVAL_REASON_MAX_CHARS} characters or fewer.`;
  return validateFreeText(text, { requireLetter: true, allowNewlines: true, quality: true, maxWord: 45 })[0] || '';
}
