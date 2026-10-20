process.env.NODE_ENV = 'test';
process.env.PORT = '4045';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vm = require('node:vm');
const request = require('supertest');
const { validateNewPassword, NEW_PASSWORD_RULES } = require('@wecooked/contracts');

const { createApp } = require('../src/app');
const page = require('../src/modules/auth/reset-password-page');

const app = createApp();
const TOKEN = 'B'.repeat(43);
const GOOD = 'Correct-Horse9';
const sha = (text) => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;

test('the reset page is served as no-store HTML with its own strict policy', async () => {
  const response = await request(app).get('/reset-password');
  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /text\/html/);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['referrer-policy'], 'no-referrer');
  assert.match(response.headers['x-robots-tag'], /noindex/);
  assert.match(response.text, /Choose a new password/);
  assert.match(response.text, /autocomplete="new-password"/);
});

test('the policy allows exactly the page\'s own script and style by hash, and nothing external', async () => {
  const response = await request(app).get('/reset-password');
  const csp = response.headers['content-security-policy'];
  const script = response.text.match(/<script>([\s\S]*?)<\/script>/)[1];
  const style = response.text.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.ok(csp.includes(`script-src ${sha(script)}`));
  assert.ok(csp.includes(`style-src ${sha(style)}`));
  for (const directive of ["default-src 'none'", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]) {
    assert.ok(csp.includes(directive), directive);
  }
  assert.equal(csp.includes('unsafe-inline'), false);
  assert.equal(/<(script|link|img|iframe)[^>]+(src|href)=["']https?:/i.test(response.text), false);
});

test('nothing in the request is reflected, the server never reads the token, and only GET is served', async () => {
  const plain = await request(app).get('/reset-password');
  const withToken = await request(app).get(`/reset-password?token=${TOKEN}&x=<script>alert(1)</script>`);
  assert.equal(withToken.text, plain.text);
  assert.equal(withToken.text.includes(TOKEN), false);
  assert.equal((await request(app).post('/reset-password').send({ token: TOKEN })).status, 404);
});

test('the page embeds the shared password rules as data, and the form posts to the existing endpoint', () => {
  assert.ok(page.SCRIPT.includes(JSON.stringify(NEW_PASSWORD_RULES)));
  assert.ok(page.SCRIPT.includes("'/api/v1/auth/reset-password'"));
  assert.ok(page.SCRIPT.includes("credentials: 'omit'"));
});

// ---- the page's script, run against a minimal fake browser ----------------------------

function runPage({ hash = '', search = '', fetchImpl = async () => { throw new Error('unexpected fetch'); } } = {}) {
  const element = (extra = {}) => ({
    hidden: false, disabled: false, className: '', textContent: '', value: '', type: 'password', checked: false,
    listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; }, ...extra,
  });
  const ids = ['form', 'status', 'intro', 'open', 'pw', 'pw2', 'show', 'submit', 'problem',
    'rule-min', 'rule-upper', 'rule-lower', 'rule-digit', 'rule-special'];
  const elements = Object.fromEntries(ids.map((id) => [id, element()]));
  elements.form.hidden = true;
  elements.open.hidden = true;
  elements.submit.disabled = true;
  const replaced = [];
  const fetches = [];
  const sandbox = {
    document: { getElementById: (id) => elements[id] },
    location: { hash, search, pathname: '/reset-password' },
    history: { replaceState: (...args) => replaced.push(args) },
    URLSearchParams, TextEncoder, JSON,
    fetch: (...args) => { fetches.push(args); return fetchImpl(...args); },
  };
  vm.runInNewContext(page.SCRIPT, sandbox);
  const type = (password, confirm = password) => {
    elements.pw.value = password;
    elements.pw2.value = confirm;
    elements.pw.listeners.input();
  };
  const submit = () => elements.form.listeners.submit({ preventDefault() {} });
  return { elements, replaced, fetches, type, submit };
}

const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const settle = async () => { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)); };

test('a link with no valid token shows an error, no form, and never calls the server', () => {
  for (const hash of ['', '#token=', '#token=short', `#token=${'!'.repeat(43)}`, `#other=${TOKEN}`]) {
    const { elements, fetches } = runPage({ hash });
    assert.equal(elements.form.hidden, true, hash);
    assert.equal(elements.status.className, 'error', hash);
    assert.match(elements.status.textContent, /not valid/);
    assert.equal(fetches.length, 0);
  }
});

test('a valid link clears the token from the address bar and shows a disabled form', () => {
  const { elements, replaced } = runPage({ hash: `#token=${TOKEN}` });
  assert.deepEqual(replaced, [[null, '', '/reset-password']]);
  assert.equal(elements.form.hidden, false);
  assert.equal(elements.submit.disabled, true);
  const query = runPage({ search: `?token=${TOKEN}` });
  assert.equal(query.elements.form.hidden, false);
  assert.deepEqual(query.replaced, [[null, '', '/reset-password']]);
});

test('the page applies exactly the same password rules as the API', () => {
  const samples = [
    '', 'a', 'Abcdef1', 'Abcdef1!', 'abcdefg1!', 'ABCDEFG1!', 'Abcdefgh!', 'Abcdefg12', 'Abcdef1!x',
    GOOD, 'Zażółć9!gęślą', 'ÄÖÜäöü9!', 'пароль1!Пароль', 'Abc def1!', 'Abc\tdef1!', 'Abcdef1!​',
    'Abcdef1!\u{1F600}', 'Abcdef1;', 'Abcdef1!"', "Abcdef1!'", 'A1!' + 'a'.repeat(69), 'A1!' + 'a'.repeat(70),
    'A1!' + 'é'.repeat(35), 'A1!' + 'é'.repeat(34), '!@#$%&*?_.-Aa1', 'Aa1-----', 'Aa1 aaaaa!',
  ];
  const run = runPage({ hash: `#token=${TOKEN}` });
  for (const sample of samples) {
    run.type(sample);
    const valid = validateNewPassword(sample).length === 0;
    assert.equal(!run.elements.submit.disabled, valid, JSON.stringify(sample));
  }
});

test('the checklist ticks as each requirement is met and explains unsupported or oversized passwords', () => {
  const { elements, type } = runPage({ hash: `#token=${TOKEN}` });
  const met = () => ['min', 'upper', 'lower', 'digit', 'special'].map((k) => elements[`rule-${k}`].className === 'met');
  type('');
  assert.deepEqual(met(), [false, false, false, false, false]);
  type('abcdefgh');
  assert.deepEqual(met(), [true, false, true, false, false]);
  type('Abcdefg1');
  assert.deepEqual(met(), [true, true, true, true, false]);
  type(GOOD);
  assert.deepEqual(met(), [true, true, true, true, true]);
  type('Abcdef1! ');
  assert.match(elements.problem.textContent, /only letters, numbers and these symbols/);
  type('A1!' + 'a'.repeat(70));
  assert.match(elements.problem.textContent, /too long/);
});

test('mismatched confirmation keeps the button off and says why', () => {
  const { elements, type } = runPage({ hash: `#token=${TOKEN}` });
  type(GOOD, 'Different-Horse9');
  assert.equal(elements.submit.disabled, true);
  assert.match(elements.problem.textContent, /do not match/);
  type(GOOD, GOOD);
  assert.equal(elements.submit.disabled, false);
  assert.equal(elements.problem.textContent, '');
});

test('"Show passwords" toggles both fields and nothing else', () => {
  const { elements } = runPage({ hash: `#token=${TOKEN}` });
  elements.show.checked = true; elements.show.listeners.change();
  assert.equal(elements.pw.type, 'text');
  assert.equal(elements.pw2.type, 'text');
  elements.show.checked = false; elements.show.listeners.change();
  assert.equal(elements.pw.type, 'password');
  assert.equal(elements.pw2.type, 'password');
});

test('submitting posts the token and new password once, then clears everything and points back to the app', async () => {
  const { elements, fetches, type, submit } = runPage({
    hash: `#token=${TOKEN}`, fetchImpl: reply(200, { success: true, data: { passwordReset: true } }),
  });
  type(GOOD);
  submit();
  assert.equal(elements.submit.disabled, true);
  await settle();
  assert.equal(fetches.length, 1);
  const [url, init] = fetches[0];
  assert.equal(url, '/api/v1/auth/reset-password');
  assert.equal(init.method, 'POST');
  assert.equal(init.credentials, 'omit');
  assert.deepEqual(JSON.parse(init.body), { token: TOKEN, newPassword: GOOD });
  assert.equal(elements.pw.value, '');
  assert.equal(elements.pw2.value, '');
  assert.equal(elements.form.hidden, true);
  assert.equal(elements.open.hidden, false);
  assert.equal(elements.status.className, 'ok');
  assert.match(elements.status.textContent, /password was updated.*log in/i);
});

test('an invalid submission never reaches the server', () => {
  const { fetches, type, submit } = runPage({ hash: `#token=${TOKEN}` });
  type('weak');
  submit();
  assert.equal(fetches.length, 0);
});

test('the API\'s own validation message is shown, and the user can fix and retry', async () => {
  const { elements, type, submit } = runPage({
    hash: `#token=${TOKEN}`,
    fetchImpl: reply(400, { success: false, error: { code: 'VALIDATION_ERROR', details: [{ field: 'newPassword', message: 'Password must contain at least one number.' }] } }),
  });
  type(GOOD);
  submit();
  await settle();
  assert.equal(elements.status.className, 'error');
  assert.equal(elements.status.textContent, 'Password must contain at least one number.');
  assert.equal(elements.submit.disabled, false);
  assert.equal(elements.form.hidden, false);
});

test('an invalid or expired token is reported generically, the form is removed and the password cleared', async () => {
  const { elements, type, submit } = runPage({
    hash: `#token=${TOKEN}`,
    fetchImpl: reply(400, { success: false, error: { code: 'AUTH_PASSWORD_RESET_TOKEN_INVALID', message: 'x' } }),
  });
  type(GOOD);
  submit();
  await settle();
  assert.equal(elements.form.hidden, true);
  assert.equal(elements.pw.value, '');
  assert.equal(elements.pw2.value, '');
  assert.match(elements.status.textContent, /invalid or has expired.*request a new password reset email/);
  assert.equal(elements.open.hidden, true);
});

test('rate limiting and network failures keep the form so the user can try again', async () => {
  let run = runPage({ hash: `#token=${TOKEN}`, fetchImpl: reply(429, { success: false }) });
  run.type(GOOD); run.submit(); await settle();
  assert.match(run.elements.status.textContent, /Too many attempts/);
  assert.equal(run.elements.submit.disabled, false);
  assert.equal(run.elements.form.hidden, false);
  assert.equal(run.elements.pw.value, GOOD, 'the typed password is kept so retrying is easy');

  run = runPage({ hash: `#token=${TOKEN}`, fetchImpl: async () => { throw new Error('offline'); } });
  run.type(GOOD); run.submit(); await settle();
  assert.match(run.elements.status.textContent, /Could not reach WeCooked/);
  assert.equal(run.elements.submit.disabled, false);
});
