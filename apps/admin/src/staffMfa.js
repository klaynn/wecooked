// Pure helpers for the staff two-factor enrollment screens.

const CODE_PATTERN = /^[0-9]{6}$/;

// The backend reports an enrollment commit it could not confirm with these
// codes (contract: MFA_COMMIT_UNKNOWN -> fresh login, no replay). The local
// session is discarded and the next sign-in decides which factor state is real.
const UNCERTAIN_OUTCOME_CODES = new Set(['MFA_COMMIT_UNKNOWN', 'MFA_STATE_CHANGED']);

// Authenticator apps show codes as "123 456"; accept that and plain digits.
export function normalizeMfaCode(value) {
  return String(value ?? '').replace(/[\s-]/g, '');
}

export function validateMfaCode(value) {
  return CODE_PATTERN.test(normalizeMfaCode(value))
    ? []
    : ['Enter the 6-digit code from your authenticator app.'];
}

// Groups the base32 setup key in fours so it is easier to read and type.
export function formatSetupKey(key) {
  return String(key ?? '').replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
}

export function isUncertainMfaOutcome(error) {
  return Boolean(error?.isNetworkError)
    || (Number.isInteger(error?.status) && error.status >= 500)
    || UNCERTAIN_OUTCOME_CODES.has(error?.code);
}

// True when this staff account must enroll before it can use the portal.
export function mfaGateRequired(staffData) {
  const mode = staffData?.mode;
  return (mode === 'admin' || mode === 'moderator')
    && staffData?.mfa?.required === true
    && staffData.mfa.enabled !== true;
}

export function mfaEnrollmentMessage(error, fallback = 'Setup could not be completed. Try again.') {
  switch (error?.code) {
    case 'MFA_RECENT_AUTH_REQUIRED':
      return 'For your security, sign out and sign in again, then set up two-factor within five minutes.';
    case 'MFA_ALREADY_ENABLED':
      return 'Two-factor sign-in is already on for this account.';
    case 'MFA_INVALID_PROOF':
    case 'VALIDATION_ERROR':
      return "That code wasn't accepted. Check your authenticator app and try again.";
    case 'MFA_RATE_LIMITED':
    case 'RATE_LIMIT_EXCEEDED':
      return 'Too many attempts. Please wait before trying again.';
    case 'MFA_CHALLENGE_EXPIRED':
    case 'MFA_TOKEN_CONSUMED':
      return 'This setup expired. Start again.';
    default:
      return fallback;
  }
}
