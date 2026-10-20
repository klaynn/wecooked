// Registration-time email domain policy. Applied only where a NEW address
// enters the system (register, email change) so an existing user is never
// locked out of login by a later blocklist edit. `email.com` is a real,
// accepted provider and is intentionally NOT listed.

// Placeholder / reserved domains that can never receive real mail.
const PLACEHOLDER_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'domain.com',
  'localhost',
]);

// RFC 2606 / 6761 reserved top-level labels.
const RESERVED_TLDS = new Set(['test', 'example', 'invalid', 'localhost', 'local']);

// Common throwaway-inbox providers. Not exhaustive by design; extend as abuse
// shows up.
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  '10minutemail.com',
  '10minutemail.net',
  'tempmail.com',
  'temp-mail.org',
  'temp-mail.io',
  'tempmail.net',
  'throwawaymail.com',
  'yopmail.com',
  'yopmail.net',
  'trashmail.com',
  'trashmail.net',
  'getnada.com',
  'nada.email',
  'maildrop.cc',
  'dispostable.com',
  'fakeinbox.com',
  'mintemail.com',
  'mailnesia.com',
  'mohmal.com',
  'emailondeck.com',
  'spamgourmet.com',
  'mytemp.email',
  'tmpmail.org',
  'burnermail.io',
  'discard.email',
  'moakt.com',
  'inboxkitten.com',
]);

const DOMAIN_LABEL_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/**
 * Returns a user-facing rejection message, or null when the address is
 * acceptable. Expects an already trimmed + lowercased, format-valid email.
 */
function getEmailDomainRejection(email) {
  const at = email.lastIndexOf('@');
  const domain = at === -1 ? '' : email.slice(at + 1);
  const labels = domain.split('.');

  if (
    labels.length < 2 ||
    labels.some((label) => !DOMAIN_LABEL_PATTERN.test(label)) ||
    labels[labels.length - 1].length < 2
  ) {
    return 'Enter a valid email address.';
  }
  if (PLACEHOLDER_DOMAINS.has(domain) || RESERVED_TLDS.has(labels[labels.length - 1])) {
    return 'Use a real email address you can receive mail at.';
  }
  // Match the domain itself or any subdomain of a disposable provider.
  for (let i = 0; i < labels.length - 1; i += 1) {
    if (DISPOSABLE_DOMAINS.has(labels.slice(i).join('.'))) {
      return 'Disposable email addresses are not allowed.';
    }
  }
  return null;
}

module.exports = { getEmailDomainRejection };
