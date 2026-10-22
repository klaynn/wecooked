// Turns an audit record into plain language for the Audit Logs viewer.
// Pure and display-only: it reads the approved record fields and the optional
// actorName / targetName the API looks up, never raw metadata.

const ROLE_LABELS = Object.freeze({ admin: 'Admin', moderator: 'Moderator', user: 'User' });

export const EVENT_CATEGORIES = Object.freeze([
  { id: 'accounts', label: 'Sign-in and accounts', match: /^(auth|account|session)\./ },
  { id: 'community', label: 'Community', match: /^community\./ },
  { id: 'catalog', label: 'Recipes and ingredients', match: /^catalog\./ },
  { id: 'staff', label: 'Staff and users', match: /^(admin|staff)\./ },
  { id: 'security', label: 'Security', match: /^security\./ },
]);

export function eventCategory(eventType) {
  return EVENT_CATEGORIES.find((category) => category.match.test(eventType)) || null;
}

const REASON_LABELS = Object.freeze({
  SESSION_REVOCATION_FAILED: 'Their other sessions could not all be ended.',
  AUTH_REJECTED: 'The email or password was wrong.',
  TOKEN_REJECTED: 'The session was invalid or had expired.',
  CAPABILITY_DENIED: 'Their role does not allow this.',
  AUTH_UNVERIFIED: 'They were not signed in.',
  APPLICANT_EMAIL_UNVERIFIED: 'The applicant has not verified their email.',
  APPLICANT_NOT_ELIGIBLE: 'The applicant is no longer eligible.',
  APPLICANT_PASSWORD_REQUIRED: 'The applicant has no password set.',
  HAS_ACTIVE_DEPENDENCIES: 'It is still used by recipes or substitutions.',
});

const OUTCOME_LABELS = Object.freeze({
  success: 'Done',
  denied: 'Blocked',
  failure: 'Failed',
  partial_failure: 'Partly done',
});

const OPERATION_LABELS = Object.freeze({
  AUDIT_LOGS_LIST: 'view the audit log',
  ADMIN_USER_STATUS: 'change a user’s status',
  STAFF_APPLICATION_APPROVE: 'approve a moderator application',
  STAFF_APPLICATION_REJECT: 'reject a moderator application',
  STAFF_MODERATOR_DEMOTE: 'remove a moderator',
  CATALOG_RECIPE_WRITE: 'change a recipe',
  CATALOG_INGREDIENT_WRITE: 'change an ingredient',
  CATALOG_SUBSTITUTION_WRITE: 'change a substitution',
});

function titleCase(value) {
  if (typeof value !== 'string' || value === '') return '';
  return value.split(/[._]/).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

export function reasonText(code) {
  if (!code) return '';
  return REASON_LABELS[code] || titleCase(code.toLowerCase());
}

export function outcomeText(outcome) {
  return OUTCOME_LABELS[outcome] || titleCase(outcome);
}

export function roleText(role) {
  return ROLE_LABELS[role] || '';
}

function quoted(name) {
  return `“${name}”`;
}

// How the thing acted on reads in a sentence.
function targetPhrase(record) {
  const name = record.targetName;
  switch (record.targetType) {
    case 'user': return name || 'a user';
    case 'recipe': return name ? `the recipe ${quoted(name)}` : 'a recipe';
    case 'ingredient': return name ? `the ingredient ${quoted(name)}` : 'an ingredient';
    case 'substitution': return name ? `the substitution ${quoted(name)}` : 'a substitution';
    case 'moderator_application': return name ? `${name}’s moderator application` : 'a moderator application';
    case 'community_post': return 'a community post';
    case 'community_comment': return 'a comment';
    case 'session': return 'a session';
    default: return 'an item';
  }
}

function possessiveUser(record) {
  return record.targetName ? `${record.targetName}’s` : 'a user’s';
}

function catalogVerbs(noun) {
  return {
    created: (t) => `created ${t}`,
    draft_created: (t) => `started a draft of ${t}`,
    updated: (t) => `edited ${t}`,
    published: (t) => `published ${t}`,
    archived: (t) => `archived ${t}`,
    restored: (t) => `restored ${t}`,
    archive_refused: (t) => `tried to archive ${t}, but it was blocked`,
    noun,
  };
}

// Events whose actor is not a signed-in person read as a complete sentence.
const ANONYMOUS_SENTENCES = Object.freeze({
  'auth.login.failed': 'Someone failed to sign in.',
  'auth.social_login.failed': 'Someone failed to sign in with Google.',
  'session.refresh_rejected': 'A session refresh was rejected.',
  'account.password_reset_requested': 'Someone requested a password reset.',
  'security.authorization.denied': 'Someone who was not signed in tried a restricted action.',
});

const SENTENCES = {
  'auth.login.succeeded': () => 'signed in',
  'auth.social_login.succeeded': () => 'signed in with Google',
  'account.registered': () => 'created an account',
  'account.reactivated': () => 'reactivated their account',
  'account.deactivated': () => 'deactivated their account',
  'account.password_changed': () => 'changed their password',
  'account.password_reset': () => 'reset their password',
  'account.email_change_requested': () => 'asked to change their email',
  'account.email_change_cancelled': () => 'cancelled an email change',
  'account.email_change_completed': () => 'confirmed a new email address',
  'session.created': () => 'started a new session',
  'session.rotated': () => 'refreshed their session',
  'session.revoked': () => 'signed out',
  'session.all_revoked': () => 'signed out of every device',
  'session.cleanup_failed': (r) => `had a problem ending sessions for ${r.targetName || 'a user'}`,
  'community.post.created': () => 'shared a community post',
  'community.post.deleted': () => 'deleted a community post',
  'community.comment.created': () => 'commented on a post',
  'community.comment.deleted': () => 'deleted a comment',
  'community.post.removed': () => 'removed a community post',
  'community.post.restored': () => 'restored a community post',
  'community.comment.removed': () => 'removed a comment',
  'community.comment.restored': () => 'restored a comment',
  'community.reports.dismissed': () => 'dismissed the reports on a community post',
  'staff.application.submitted': () => 'applied to become a moderator',
  'staff.application.submission_backfilled': () => 'recorded an earlier moderator application that was missing from the log',
  'catalog.recipe_image.uploaded': () => 'uploaded a recipe image',
  'catalog.recipe.submitted_for_review': () => 'submitted a recipe for review',
  'catalog.recipe.review_approved': () => 'approved a recipe for publication',
  'catalog.recipe.review_rejected': () => 'sent a recipe back for changes',
  'admin.user.status_changed': (r) => {
    const status = r.metadata?.toStatus;
    if (status === 'suspended') return `suspended ${r.targetName ? `${r.targetName}’s` : 'a user’s'} account`;
    if (status === 'active') return `reactivated ${possessiveUser(r)} account`;
    return `changed ${possessiveUser(r)} account status`;
  },
  'admin.staff.moderator_approved': (r) => `approved ${r.targetName || 'a user'} as a moderator`,
  'admin.staff.application_rejected': (r) => `rejected ${targetPhrase(r)}`,
  'admin.staff.moderator_demoted': (r) => `removed ${r.targetName || 'a user'} as a moderator`,
  'admin.staff.application_approval_refused': (r) => `tried to approve ${targetPhrase(r)}, but it was blocked`,
  'security.audit_log.read': () => 'viewed the audit log',
  'security.authorization.denied': (r) => {
    const operation = OPERATION_LABELS[r.metadata?.operationCode];
    return operation ? `tried to ${operation}, but is not allowed to` : 'tried something they are not allowed to do';
  },
};
for (const noun of ['recipe', 'ingredient', 'substitution']) {
  const verbs = catalogVerbs(noun);
  for (const action of ['created', 'draft_created', 'updated', 'published', 'archived', 'restored', 'archive_refused']) {
    if (action === 'draft_created' && noun !== 'recipe') continue;
    if (action === 'published' && noun !== 'recipe') continue;
    if (action === 'archive_refused' && noun !== 'ingredient') continue;
    SENTENCES[`catalog.${noun}.${action}`] = (r) => verbs[action](targetPhrase(r));
  }
}

Object.freeze(SENTENCES);

function actorLabel(record) {
  if (record.actorKind === 'anonymous' || !record.actorUserId) return null;
  return record.actorName || ({ admin: 'An admin', moderator: 'A moderator', user: 'A user' }[record.actorRole] || 'Someone');
}

// { actor, role, text, reason, tone } — actor is null for anonymous events, in
// which case `text` is already a full sentence.
export function describeRecord(record) {
  const actor = actorLabel(record);
  const build = SENTENCES[record.eventType];
  let text;
  if (actor === null) {
    text = ANONYMOUS_SENTENCES[record.eventType]
      || (build ? `Someone not signed in ${build(record)}.` : titleCase(record.eventType));
  } else {
    text = build ? build(record) : titleCase(record.eventType);
  }
  const tone = record.outcome === 'success' ? 'ok' : record.outcome === 'partial_failure' ? 'warn' : 'bad';
  return {
    actor,
    role: actor && record.actorName ? roleText(record.actorRole) : '',
    text,
    reason: reasonText(record.reasonCode),
    tone,
  };
}

// "Today, 2:30 PM" · "Yesterday, 9:05 AM" · "Oct 19, 2026, 2:30 PM"
export function friendlyTime(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(date);
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const daysAgo = Math.round((dayStart(now) - dayStart(date)) / 86400000);
  if (daysAgo === 0) return `Today, ${clock}`;
  if (daysAgo === 1) return `Yesterday, ${clock}`;
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
  return `${day}, ${clock}`;
}

// Short names for the "What happened" filter, grouped by EVENT_CATEGORIES.
export const EVENT_LABELS = Object.freeze({
  'auth.login.succeeded': 'Signed in',
  'auth.login.failed': 'Failed sign-in',
  'auth.social_login.succeeded': 'Signed in with Google',
  'auth.social_login.failed': 'Failed Google sign-in',
  'account.registered': 'Account created',
  'account.reactivated': 'Account reactivated',
  'account.deactivated': 'Account deactivated',
  'account.password_changed': 'Password changed',
  'account.password_reset': 'Password reset',
  'account.password_reset_requested': 'Password reset requested',
  'account.email_change_requested': 'Email change requested',
  'account.email_change_cancelled': 'Email change cancelled',
  'account.email_change_completed': 'Email change confirmed',
  'session.created': 'Session started',
  'session.rotated': 'Session refreshed',
  'session.revoked': 'Signed out',
  'session.refresh_rejected': 'Session refresh rejected',
  'session.all_revoked': 'Signed out everywhere',
  'session.cleanup_failed': 'Session cleanup problem',
  'community.post.created': 'Post shared',
  'community.post.deleted': 'Post deleted',
  'community.comment.created': 'Comment added',
  'community.comment.deleted': 'Comment deleted',
  'community.post.removed': 'Post removed by admin',
  'community.post.restored': 'Post restored by admin',
  'community.comment.removed': 'Comment removed by admin',
  'community.comment.restored': 'Comment restored by admin',
  'community.reports.dismissed': 'Reports dismissed',
  'catalog.recipe.created': 'Recipe created',
  'catalog.recipe.draft_created': 'Recipe draft started',
  'catalog.recipe.updated': 'Recipe edited',
  'catalog.recipe.published': 'Recipe published',
  'catalog.recipe.archived': 'Recipe archived',
  'catalog.recipe.restored': 'Recipe restored',
  'catalog.recipe_image.uploaded': 'Recipe image uploaded',
  'catalog.recipe.submitted_for_review': 'Recipe submitted for review',
  'catalog.recipe.review_approved': 'Recipe review approved',
  'catalog.recipe.review_rejected': 'Recipe review rejected',
  'catalog.ingredient.created': 'Ingredient created',
  'catalog.ingredient.updated': 'Ingredient edited',
  'catalog.ingredient.archived': 'Ingredient archived',
  'catalog.ingredient.restored': 'Ingredient restored',
  'catalog.ingredient.archive_refused': 'Ingredient archive blocked',
  'catalog.substitution.created': 'Substitution created',
  'catalog.substitution.updated': 'Substitution edited',
  'catalog.substitution.archived': 'Substitution archived',
  'catalog.substitution.restored': 'Substitution restored',
  'admin.user.status_changed': 'User suspended or reactivated',
  'admin.staff.moderator_approved': 'Moderator approved',
  'admin.staff.application_rejected': 'Moderator application rejected',
  'admin.staff.application_approval_refused': 'Moderator approval blocked',
  'admin.staff.moderator_demoted': 'Moderator removed',
  'staff.application.submitted': 'Moderator application submitted',
  'staff.application.submission_backfilled': 'Moderator application recorded late',
  'security.authorization.denied': 'Access denied',
  'security.audit_log.read': 'Audit log viewed',
});

export const TARGET_LABELS = Object.freeze({
  user: 'User',
  session: 'Session',
  community_post: 'Community post',
  community_comment: 'Comment',
  recipe: 'Recipe',
  ingredient: 'Ingredient',
  substitution: 'Substitution',
  moderator_application: 'Moderator application',
});

export function eventLabel(eventType) {
  return EVENT_LABELS[eventType] || titleCase(eventType);
}
