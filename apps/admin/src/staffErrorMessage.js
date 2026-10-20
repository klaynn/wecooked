import { ApiError } from './apiClient.js';

const STAFF_ERROR_MESSAGES = Object.freeze({
  AUTH_INVALID_CREDENTIALS: 'Invalid email or password.',
  PROBATION_REVIEW_REQUIRED: 'New moderators submit recipes for admin review instead of publishing.',
  PROBATION_RESTRICTED: 'This is not available while you are on probation.',
  RECIPE_REVIEW_PENDING: 'This recipe is waiting for admin review. Only the admin can approve it or send it back.',
  RECIPE_AUTHOR_ON_PROBATION: 'This recipe was started by a moderator on probation, so an admin has to approve it. Ask the author to submit it for review.',
  RECIPE_REVIEW_ALREADY_PENDING: 'This recipe is already waiting for review.',
  RECIPE_REVIEW_NOT_PENDING: 'This recipe is no longer waiting for review. Refresh the queue.',
  RECIPE_REVIEW_SUBMITTER_INACTIVE: 'The moderator who submitted this recipe is no longer active. Request changes instead.',
  MFA_ENROLLMENT_REQUIRED: 'Two-factor sign-in is required for staff accounts. Reload the portal to set it up.',
  RATE_LIMIT_EXCEEDED: 'Too many attempts. Please wait a while and try again.',
  MODERATOR_APPLICATION_DETAILS_INVALID: 'Check your answer and accept the guidelines, then try again.',
  AUTH_EMAIL_NOT_VERIFIED: 'Verify your email before signing in. Check your inbox for the verification link.',
  AUTH_PASSWORD_CHANGE_UNAVAILABLE: 'Password change is not available for this account.',
  AUTH_PASSWORD_RESET_TOKEN_INVALID:
    'This reset link is invalid, expired, or has already been used.',
  MODERATOR_APPLICATION_PASSWORD_REQUIRED:
    'A WeCooked password is required to apply. Provider-only accounts are not eligible yet.',
  MODERATOR_APPLICATION_NOT_ELIGIBLE:
    'This account is not currently eligible to apply for Moderator access.',
  MODERATOR_APPLICATION_ALREADY_PENDING:
    'A Moderator application is already pending. Refresh your status to continue.',
  MODERATOR_APPLICATION_REAPPLY_COOLDOWN:
    'Your previous Moderator application was recently reviewed. You can apply again after the 24-hour reapplication cooldown.',
  MODERATOR_APPLICATION_HISTORY_INVALID:
    "We can't process another Moderator application right now. Please try again later or contact an administrator.",
  MODERATOR_APPLICATION_EMAIL_UNVERIFIED:
    'The applicant must verify their email before approval.',
  MODERATOR_APPLICATION_NOT_PENDING:
    'This application is no longer pending. The list has been refreshed.',
  MODERATOR_TARGET_INVALID:
    'This person is no longer a current Moderator. The list has been refreshed.',
});

export function staffFieldErrors(error, allowedFields = []) {
  if (!(error instanceof ApiError)) return {};

  const allowed = new Set(allowedFields);
  const accountErrorField = {
    AUTH_CURRENT_PASSWORD_INVALID: 'currentPassword',
    NEW_PASSWORD_SAME_AS_CURRENT: 'newPassword',
  }[error.code];
  if (accountErrorField && allowed.has(accountErrorField)) {
    return { [accountErrorField]: [error.message] };
  }
  if (error.code !== 'VALIDATION_ERROR') return {};

  const fieldErrors = {};
  for (const detail of error.details) {
    const field = typeof detail?.field === 'string' ? detail.field : '';
    const message = typeof detail?.message === 'string' ? detail.message.trim() : '';
    if (!allowed.has(field) || !message) continue;
    if (!fieldErrors[field]) fieldErrors[field] = [];
    if (!fieldErrors[field].includes(message)) fieldErrors[field].push(message);
  }
  return fieldErrors;
}

export function staffErrorMessage(error, fallback = 'Something went wrong. Please try again.') {
  if (!(error instanceof ApiError)) return fallback;
  if (STAFF_ERROR_MESSAGES[error.code]) return STAFF_ERROR_MESSAGES[error.code];
  if (error.isUnauthorized) return 'Your session has expired. Please sign in again.';
  if (error.isForbidden) return 'Your account no longer has permission to do that.';
  return error.message || fallback;
}
