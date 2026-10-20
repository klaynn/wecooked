const crypto = require('node:crypto');

/**
 * A self-contained web page for the emailed verification link, so verifying never depends
 * on the mobile app's deep link (a custom-scheme link is blank in a desktop browser, in
 * many mail apps and in Expo Go). It works on any device; the user then signs in to the app.
 *
 * Security properties:
 *   - The token travels in the URL fragment (`#token=...`), which browsers never send to a
 *     server, so it is not in access logs or Referer headers. The server never reads it and
 *     nothing about the request is reflected into the page.
 *   - Verification needs a click. A mail scanner that fetches the link (or even renders it)
 *     cannot use up the one-time token.
 *   - The page calls the existing public POST /api/v1/auth/verify-email, so rate limiting and
 *     the generic invalid-token error are unchanged.
 *   - A strict CSP allows only this page's own script and style (by hash) and same-origin
 *     requests.
 */

const STYLE = `
:root{color-scheme:light dark;--sage:#4a5d4e;--cream:#faf9f6;--ink:#1f2a22;--muted:#5b675e;--error:#a3261a;--ok:#2f6b3f}
@media (prefers-color-scheme:dark){:root{--cream:#121a16;--ink:#eef2ee;--muted:#a9b5ac;--sage:#8fb097;--error:#ff9c91;--ok:#8fd3a0}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--cream);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:420px;text-align:center}
.brand{margin:0 0 24px;color:var(--sage);font-size:1.25rem;font-weight:800;letter-spacing:.02em}
h1{margin:0 0 8px;font-size:1.5rem}
p{margin:0 0 20px;color:var(--muted)}
button,a.action{display:inline-block;min-width:200px;padding:14px 24px;border:0;border-radius:8px;background:var(--sage);color:#fff;font:inherit;font-weight:700;text-decoration:none;cursor:pointer}
@media (prefers-color-scheme:dark){button,a.action{color:#10170f}}
button:disabled{opacity:.6;cursor:default}
#status{min-height:1.5em;margin:0 0 20px;font-weight:600}
#status.error{color:var(--error)}
#status.ok{color:var(--ok)}
[hidden]{display:none!important}
`;

const SCRIPT = `
(function () {
  var TOKEN = /^[A-Za-z0-9_-]{43}$/;
  var status = document.getElementById('status');
  var button = document.getElementById('verify');
  var openApp = document.getElementById('open');
  var intro = document.getElementById('intro');
  var raw = (location.hash || '').replace(/^#/, '') || (location.search || '').replace(/^\\?/, '');
  var token = new URLSearchParams(raw).get('token') || '';
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);

  function say(kind, message) { status.className = kind; status.textContent = message; }

  if (!TOKEN.test(token)) {
    say('error', 'This link is not valid. Open the WeCooked app and request a new verification email.');
    return;
  }
  button.hidden = false;

  button.addEventListener('click', function () {
    button.disabled = true;
    say('', 'Verifying\\u2026');
    fetch('/api/v1/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token }),
      credentials: 'omit',
      cache: 'no-store'
    }).then(function (response) {
      return response.json().then(function (body) { return { ok: response.ok, status: response.status, body: body }; });
    }).then(function (result) {
      if (result.ok && result.body && result.body.success === true) {
        token = '';
        button.hidden = true;
        intro.hidden = true;
        openApp.hidden = false;
        say('ok', 'Your email is verified. Return to the WeCooked app and log in.');
      } else if (result.status === 429) {
        button.disabled = false;
        say('error', 'Too many attempts. Wait a few minutes and try again.');
      } else {
        button.hidden = true;
        say('error', 'This link is invalid or has expired. Open the WeCooked app and request a new verification email.');
      }
    }).catch(function () {
      button.disabled = false;
      say('error', 'Could not reach WeCooked. Check your connection and try again.');
    });
  });
})();
`;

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
<title>Verify your email - WeCooked</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<p class="brand">WeCooked</p>
<h1>Verify your email</h1>
<p id="intro">Confirm your email address to finish setting up your account.</p>
<div id="status" role="status" aria-live="polite"></div>
<button id="verify" type="button" hidden>Verify my email</button>
<a id="open" class="action" href="wecooked://" hidden>Open WeCooked</a>
<noscript><p>This page needs JavaScript to verify your email.</p></noscript>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;

function verifyEmailPage(req, res) {
  // Overrides the app-wide helmet policy, which would block this page's inline script.
  res.set({
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  res.type('html').send(HTML);
}

module.exports = { verifyEmailPage, CONTENT_SECURITY_POLICY, HTML, SCRIPT, STYLE };
