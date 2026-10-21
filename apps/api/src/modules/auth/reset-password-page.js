const crypto = require('node:crypto');
const { NEW_PASSWORD_RULES } = require('@wecooked/contracts');
const { PASSWORD_RESET_TOKEN_PATTERN } = require('../../shared/security/password-reset-token');
const { STYLE: BASE_STYLE } = require('./verify-email-page');

/**
 * A self-contained web page for the emailed password-reset link, so resetting a password
 * never depends on the mobile app's deep link (blank in a desktop browser, many mail apps
 * and Expo Go). The user sets a new password here and then logs in to the app.
 *
 * Same security properties as the verification page: the token travels in the URL fragment
 * (never sent to a server or logged), the server reads and reflects nothing from the
 * request, the page calls the existing public POST /api/v1/auth/reset-password (so rate
 * limiting, password policy and the generic invalid-token error are unchanged), and a strict
 * CSP allows only this page's own script and style, by hash, plus same-origin requests.
 * The password lives only in the two inputs and is cleared on success.
 *
 * The password rules shown here come from @wecooked/contracts as data, so they cannot drift
 * from the API's; the API stays authoritative and its message is shown if it disagrees.
 */

const EXTRA_STYLE = `
form{text-align:left}
label{display:block;margin:0 0 6px;font-weight:600}
input[type=password],input[type=text]{width:100%;margin:0 0 12px;padding:12px 14px;border:1px solid var(--hairline);border-radius:12px;background:var(--cream);color:var(--ink);font:inherit}
input:focus-visible,button:focus-visible,a.action:focus-visible{outline:3px solid var(--sage);outline-offset:2px}
ul#rules{margin:0 0 16px;padding:0;list-style:none;color:var(--muted);font-size:.9rem}
ul#rules li{padding:2px 0 2px 24px;position:relative}
ul#rules li::before{content:"\\25CB";position:absolute;left:0}
ul#rules li.met{color:var(--ok)}
ul#rules li.met::before{content:"\\2713"}
#problem{min-height:1.4em;margin:0 0 12px;color:var(--error);font-size:.9rem;font-weight:600}
.show{display:flex;align-items:center;gap:8px;margin:0 0 20px;font-weight:400}
button[type=submit]{width:100%}
`;

const STYLE = BASE_STYLE + EXTRA_STYLE;

const SCRIPT_TEMPLATE = `
(function () {
  var RULES = __RULES__;
  var TOKEN = new RegExp(__TOKEN__);
  var $ = function (id) { return document.getElementById(id); };
  var form = $('form'), status = $('status'), intro = $('intro'), openApp = $('open');
  var pw = $('pw'), pw2 = $('pw2'), show = $('show'), submit = $('submit'), problem = $('problem');
  var ruleItems = { min: $('rule-min'), upper: $('rule-upper'), lower: $('rule-lower'), digit: $('rule-digit'), special: $('rule-special') };
  var re = {
    upper: new RegExp(RULES.uppercase, 'u'), lower: new RegExp(RULES.lowercase, 'u'),
    digit: new RegExp(RULES.digit), special: new RegExp(RULES.special), supported: new RegExp(RULES.supported, 'u')
  };

  var raw = (location.hash || '').replace(/^#/, '') || (location.search || '').replace(/^\\?/, '');
  var token = new URLSearchParams(raw).get('token') || '';
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);

  var hint = $('hint');
  openApp.addEventListener('click', function () {
    hint.hidden = true;
    setTimeout(function () { if (!document.hidden) hint.hidden = false; }, 1500);
  });

  function say(kind, message) { status.className = kind; status.textContent = message; }

  if (!TOKEN.test(token)) {
    intro.hidden = true;
    say('error', 'This link is not valid. Open the WeCooked app and request a new password reset email.');
    return;
  }
  form.hidden = false;

  function evaluate(value) {
    return {
      min: Array.from(value).length >= RULES.minChars,
      upper: re.upper.test(value),
      lower: re.lower.test(value),
      digit: re.digit.test(value),
      special: re.special.test(value),
      supported: value.length === 0 || re.supported.test(value),
      bytes: new TextEncoder().encode(value).length <= RULES.maxBytes
    };
  }

  function refresh() {
    var value = pw.value, result = evaluate(value);
    Object.keys(ruleItems).forEach(function (key) { ruleItems[key].className = result[key] ? 'met' : ''; });
    var message = '';
    if (!result.supported) message = 'Use only letters, numbers and these symbols: ! @ # $ % & * ? _ . -';
    else if (!result.bytes) message = 'That password is too long. Please use a shorter one.';
    else if (pw2.value.length > 0 && pw2.value !== value) message = 'The two passwords do not match.';
    problem.textContent = message;
    var ready = value.length > 0 && result.min && result.upper && result.lower && result.digit && result.special
      && result.supported && result.bytes && pw2.value === value;
    submit.disabled = !ready;
    return ready;
  }

  pw.addEventListener('input', refresh);
  pw2.addEventListener('input', refresh);
  show.addEventListener('change', function () {
    pw.type = pw2.type = show.checked ? 'text' : 'password';
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (!refresh()) return;
    submit.disabled = true;
    say('', 'Updating your password\\u2026');
    fetch('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token, newPassword: pw.value }),
      credentials: 'omit',
      cache: 'no-store'
    }).then(function (response) {
      return response.json().then(function (body) { return { ok: response.ok, status: response.status, body: body }; });
    }).then(function (result) {
      var error = (result.body && result.body.error) || {};
      if (result.ok && result.body && result.body.success === true) {
        token = ''; pw.value = ''; pw2.value = '';
        form.hidden = true; intro.hidden = true; openApp.hidden = false;
        say('ok', 'Your password was updated. Log in to the WeCooked app with your new password.');
      } else if (result.status === 429) {
        submit.disabled = false;
        say('error', 'Too many attempts. Wait a few minutes and try again.');
      } else if (error.code === 'VALIDATION_ERROR') {
        submit.disabled = false;
        var first = error.details && error.details[0] && error.details[0].message;
        say('error', first || 'That password does not meet the requirements.');
      } else {
        pw.value = ''; pw2.value = '';
        form.hidden = true; intro.hidden = true;
        say('error', 'This link is invalid or has expired. Open the WeCooked app and request a new password reset email.');
      }
    }).catch(function () {
      submit.disabled = false;
      say('error', 'Could not reach WeCooked. Check your connection and try again.');
    });
  });
})();
`;

const SCRIPT = SCRIPT_TEMPLATE
  .replace('__RULES__', () => JSON.stringify(NEW_PASSWORD_RULES))
  .replace('__TOKEN__', () => JSON.stringify(PASSWORD_RESET_TOKEN_PATTERN.source));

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
<title>Reset your password - WeCooked</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<p class="brand">WeCooked</p>
<h1>Choose a new password</h1>
<p id="intro">Enter a new password for your WeCooked account.</p>
<form id="form" hidden novalidate>
<label for="pw">New password</label>
<input id="pw" type="password" autocomplete="new-password" autocapitalize="none" spellcheck="false">
<ul id="rules" aria-label="Password requirements">
<li id="rule-min">At least ${NEW_PASSWORD_RULES.minChars} characters</li>
<li id="rule-upper">One uppercase letter</li>
<li id="rule-lower">One lowercase letter</li>
<li id="rule-digit">One number</li>
<li id="rule-special">One symbol</li>
</ul>
<label for="pw2">Confirm new password</label>
<input id="pw2" type="password" autocomplete="new-password" autocapitalize="none" spellcheck="false">
<div id="problem" role="alert"></div>
<label class="show"><input id="show" type="checkbox"> Show passwords</label>
<button id="submit" type="submit" disabled>Update password</button>
</form>
<div id="status" role="status" aria-live="polite"></div>
<a id="open" class="action" href="wecooked://login" hidden>Open WeCooked</a>
<p id="hint" hidden>If the app did not open, switch to WeCooked on this phone and log in. The link only works on a device with the app installed.</p>
<noscript><p>This page needs JavaScript to reset your password.</p></noscript>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;

function resetPasswordPage(req, res) {
  // Overrides the app-wide helmet policy, which would block this page's inline script.
  res.set({
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  res.type('html').send(HTML);
}

module.exports = { resetPasswordPage, CONTENT_SECURITY_POLICY, HTML, SCRIPT, STYLE };
