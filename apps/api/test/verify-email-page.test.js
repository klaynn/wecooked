process.env.NODE_ENV = 'test';
process.env.PORT = '4044';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vm = require('node:vm');
const request = require('supertest');

const { createApp } = require('../src/app');
const page = require('../src/modules/auth/verify-email-page');

const app = createApp();
const TOKEN = 'A'.repeat(43);
const sha = (text) => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;

test('the verification page is served as no-store HTML with its own strict policy', async () => {
  const response = await request(app).get('/verify-email');
  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /text\/html/);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['referrer-policy'], 'no-referrer');
  assert.match(response.headers['x-robots-tag'], /noindex/);
  assert.match(response.text, /Verify your email/);
});

test('the policy allows exactly the page\'s own script and style, by hash, and nothing external', async () => {
  const response = await request(app).get('/verify-email');
  const csp = response.headers['content-security-policy'];
  const script = response.text.match(/<script>([\s\S]*?)<\/script>/)[1];
  const style = response.text.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.ok(csp.includes(`script-src ${sha(script)}`), 'script hash matches the served script');
  assert.ok(csp.includes(`style-src ${sha(style)}`), 'style hash matches the served style');
  for (const directive of ["default-src 'none'", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]) {
    assert.ok(csp.includes(directive), directive);
  }
  assert.equal(csp.includes('unsafe-inline'), false);
  assert.equal(csp.includes('*'), false);
  // No external script, stylesheet, image or frame is referenced.
  assert.equal(/<(script|link|img|iframe)[^>]+(src|href)=["']https?:/i.test(response.text), false);
});

test('nothing in the request is reflected into the page, and the server never reads the token', async () => {
  const plain = await request(app).get('/verify-email');
  const withToken = await request(app).get(`/verify-email?token=${TOKEN}&x=<script>alert(1)</script>`);
  assert.equal(withToken.status, 200);
  assert.equal(withToken.text, plain.text);
  assert.equal(withToken.text.includes(TOKEN), false);
});

test('the page is not part of the API namespace and does not accept other methods', async () => {
  const post = await request(app).post('/verify-email').send({ token: TOKEN });
  assert.equal(post.status, 404);
});

// ---- the page's script, run against a minimal fake browser ---------------------------

function runPage({ hash = '', search = '', fetchImpl } = {}) {
  const element = (extra = {}) => ({ hidden: true, disabled: false, className: '', textContent: '', listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; }, ...extra });
  const elements = {
    status: element({ hidden: false }), verify: element(), open: element(), intro: element({ hidden: false }),
  };
  const replaced = [];
  const fetches = [];
  const sandbox = {
    document: { getElementById: (id) => elements[id] },
    location: { hash, search, pathname: '/verify-email' },
    history: { replaceState: (...args) => replaced.push(args) },
    URLSearchParams,
    JSON,
    fetch: (...args) => { fetches.push(args); return fetchImpl(...args); },
  };
  vm.runInNewContext(page.SCRIPT, sandbox);
  return { elements, replaced, fetches };
}

const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a link with no valid token shows an error, offers no button, and never calls the server', () => {
  for (const hash of ['', '#', '#token=', '#token=short', `#token=${'!'.repeat(43)}`, `#other=${TOKEN}`]) {
    const { elements, fetches } = runPage({ hash, fetchImpl: reply(200, {}) });
    assert.equal(elements.verify.hidden, true, hash);
    assert.equal(elements.status.className, 'error', hash);
    assert.match(elements.status.textContent, /not valid/);
    assert.equal(fetches.length, 0);
  }
});

test('a valid link removes the token from the address bar and waits for a click', () => {
  const { elements, replaced, fetches } = runPage({ hash: `#token=${TOKEN}`, fetchImpl: reply(200, {}) });
  assert.deepEqual(replaced, [[null, '', '/verify-email']]);
  assert.equal(elements.verify.hidden, false);
  assert.equal(fetches.length, 0, 'opening the page alone (as a mail scanner would) never consumes the token');
});

test('the query-string form is accepted too, and is also cleared from the address bar', () => {
  const { elements, replaced } = runPage({ search: `?token=${TOKEN}`, fetchImpl: reply(200, {}) });
  assert.equal(elements.verify.hidden, false);
  assert.deepEqual(replaced, [[null, '', '/verify-email']]);
});

test('clicking verifies once through the public endpoint and then points the user back to the app', async () => {
  const { elements, fetches } = runPage({ hash: `#token=${TOKEN}`, fetchImpl: reply(200, { success: true, data: { emailVerified: true } }) });
  elements.verify.listeners.click();
  assert.equal(elements.verify.disabled, true);
  assert.equal(elements.status.textContent, 'Verifying…');
  await settle(); await settle();
  assert.equal(fetches.length, 1);
  const [url, init] = fetches[0];
  assert.equal(url, '/api/v1/auth/verify-email');
  assert.equal(init.method, 'POST');
  assert.equal(init.credentials, 'omit');
  assert.deepEqual(JSON.parse(init.body), { token: TOKEN });
  assert.equal(elements.status.className, 'ok');
  assert.match(elements.status.textContent, /verified.*log in/);
  assert.equal(elements.verify.hidden, true);
  assert.equal(elements.open.hidden, false);
});

test('an invalid or expired token is reported generically and cannot be retried', async () => {
  const { elements } = runPage({
    hash: `#token=${TOKEN}`,
    fetchImpl: reply(400, { success: false, error: { code: 'AUTH_EMAIL_VERIFICATION_TOKEN_INVALID', message: 'x' } }),
  });
  elements.verify.listeners.click();
  await settle(); await settle();
  assert.equal(elements.status.className, 'error');
  assert.match(elements.status.textContent, /invalid or has expired.*request a new verification email/);
  assert.equal(elements.verify.hidden, true);
  assert.equal(elements.open.hidden, true);
});

test('rate limiting and network failures leave the button available to try again', async () => {
  let { elements } = runPage({ hash: `#token=${TOKEN}`, fetchImpl: reply(429, { success: false }) });
  elements.verify.listeners.click();
  await settle(); await settle();
  assert.match(elements.status.textContent, /Too many attempts/);
  assert.equal(elements.verify.disabled, false);
  assert.equal(elements.verify.hidden, false);

  ({ elements } = runPage({ hash: `#token=${TOKEN}`, fetchImpl: async () => { throw new Error('offline'); } }));
  elements.verify.listeners.click();
  await settle(); await settle();
  assert.match(elements.status.textContent, /Could not reach WeCooked/);
  assert.equal(elements.verify.disabled, false);
});
