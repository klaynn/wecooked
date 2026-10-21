const crypto = require('node:crypto');
const { STYLE, SCRIPT: BASE_SCRIPT } = require('./verify-email-page');

/**
 * Web landing page for the emailed email-change link. Same design and security properties as
 * the verification page (token in the URL fragment, click required, strict hash-based CSP);
 * it only differs in copy and in calling POST /api/v1/auth/email-change/verify.
 */

const SCRIPT = BASE_SCRIPT
  .replace('/api/v1/auth/verify-email', '/api/v1/auth/email-change/verify')
  .replace('Open the WeCooked app and request a new verification email.', 'Open the WeCooked app and request the email change again.')
  .replace('This link is invalid or has expired. Open the WeCooked app and request a new verification email.', 'This link is invalid or has expired. Open the WeCooked app and request the email change again.')
  .replace('Your email is verified. Return to the WeCooked app and log in.', 'Your email was changed. Return to the WeCooked app and log in with your new address.');

const sha256 = (text) => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  `script-src ${sha256(SCRIPT)}`,
  `style-src ${sha256(STYLE)}`,
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Confirm your new email - WeCooked</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<p class="brand">WeCooked</p>
<h1>Confirm your new email</h1>
<p id="intro">Confirm this address to finish changing the email on your WeCooked account.</p>
<div id="status" role="status" aria-live="polite"></div>
<button id="verify" type="button" hidden>Confirm email change</button>
<a id="open" class="action" href="wecooked://" hidden>Open WeCooked</a>
<p id="hint" hidden>If the app did not open, switch to WeCooked on this phone and log in. The link only works on a device with the app installed.</p>
<noscript><p>This page needs JavaScript to confirm your email change.</p></noscript>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;

function verifyEmailChangePage(req, res) {
  res.set({
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  res.type('html').send(HTML);
}

module.exports = { verifyEmailChangePage, CONTENT_SECURITY_POLICY, HTML, SCRIPT };
