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
:root{color-scheme:light dark;--sage:#4a5d4e;--sage-deeper:#3c4b3f;--on-sage:#faf9f6;--cream:#faf9f6;--paper:#fff;--hairline:#dad3c4;--ink:#2a2f28;--muted:#5c665f;--error:#a3261a;--ok:#2f6b3f;--serif:"Playfair Display",Georgia,"Times New Roman",serif}
@media (prefers-color-scheme:dark){:root{--cream:#1e211d;--paper:#2f342b;--hairline:#3a392f;--ink:#f2efe6;--muted:#b4bbb2;--error:#ff9c91;--ok:#8fd3a0}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--cream);color:var(--ink);font:16px/1.5 "Work Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:440px;padding:36px 28px;background:var(--paper);border:1px solid var(--hairline);border-radius:20px;box-shadow:0 8px 28px rgba(42,47,40,.08);text-align:center}
.brand{margin:0 0 20px;color:var(--sage);font:700 1.6rem/1.2 var(--serif);letter-spacing:.01em}
@media (prefers-color-scheme:dark){.brand{color:#a9c4b0}}
h1{margin:0 0 10px;font:600 1.75rem/1.25 var(--serif)}
p{margin:0 0 22px;color:var(--muted)}
button,a.action{display:inline-block;width:100%;padding:15px 24px;border:0;border-radius:14px;background:var(--sage);color:var(--on-sage);font:inherit;font-weight:600;text-align:center;text-decoration:none;cursor:pointer}
button:hover,a.action:hover{background:var(--sage-deeper)}
#hint{margin:16px 0 0;font-size:.9rem}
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

  var hint = document.getElementById('hint');
  openApp.addEventListener('click', function () {
    hint.hidden = true;
    setTimeout(function () { if (!document.hidden) hint.hidden = false; }, 1500);
  });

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
<a id="open" class="action" href="wecooked://login" hidden>Open WeCooked</a>
<p id="hint" hidden>If the app did not open, switch to WeCooked on this phone and log in. The link only works on a device with the app installed.</p>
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
