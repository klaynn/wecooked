import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// Minimal mounted DOM fixture reused from recipeDraftReview.test.js. No new
// test dependencies or production reset/unlock hooks are needed.
class TestNode {
  constructor(nodeType, nodeName, ownerDocument, text = '') {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.tagName = nodeType === 1 ? nodeName : undefined;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this.nodeValue = text;
    this.attributes = new Map();
    this.style = { setProperty(name, value) { this[name] = value; } };
    this._listeners = new Map();
  }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get options() { return this.nodeName === 'SELECT' ? this.childNodes.filter((child) => child.nodeName === 'OPTION') : undefined; }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((child) => child.textContent).join(''); }
  set textContent(value) {
    if (this.nodeType === 3) this.nodeValue = String(value);
    else { this.childNodes = []; if (value !== '') this.appendChild(this.ownerDocument.createTextNode(String(value))); }
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    this.childNodes.push(child); child.parentNode = this; return child;
  }
  insertBefore(child, before) {
    if (child.parentNode) child.parentNode.removeChild(child);
    const index = this.childNodes.indexOf(before);
    if (index === -1) throw new Error('insertBefore target is not a child');
    this.childNodes.splice(index, 0, child); child.parentNode = this; return child;
  }
  removeChild(child) {
    const index = this.childNodes.indexOf(child);
    if (index === -1) throw new Error('removeChild target is not a child');
    this.childNodes.splice(index, 1); child.parentNode = null; return child;
  }
  addEventListener(type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this._listeners.get(type)?.delete(listener); }
  setAttribute(name, value) {
    const normalized = String(name).toLowerCase();
    this.attributes.set(normalized, String(value));
    if (normalized === 'class') this.className = String(value);
    if (normalized === 'id') this.id = String(value);
    if (['disabled', 'checked'].includes(normalized)) this[normalized] = true;
  }
  removeAttribute(name) {
    const normalized = String(name).toLowerCase();
    this.attributes.delete(normalized);
    if (['disabled', 'checked'].includes(normalized)) this[normalized] = false;
  }
  getAttribute(name) { return this.attributes.get(String(name).toLowerCase()) ?? null; }
  focus() { this.ownerDocument.activeElement = this; }
  querySelector() { return null; }
}

class TestDocument extends TestNode {
  constructor() {
    super(9, '#document', null);
    this.ownerDocument = this;
    this.activeElement = null;
    this.documentElement = this.createElement('html');
    this.body = this.createElement('body');
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
    this.defaultView = null;
  }
  createElement(tagName) { return new TestNode(1, String(tagName).toUpperCase(), this); }
  createElementNS(_namespace, tagName) { return this.createElement(tagName); }
  createTextNode(text) { return new TestNode(3, '#text', this, String(text)); }
  createComment(text) { return new TestNode(8, '#comment', this, String(text)); }
}

function findAll(root, predicate) {
  const found = [];
  for (const child of root.childNodes || []) {
    if (predicate(child)) found.push(child);
    found.push(...findAll(child, predicate));
  }
  return found;
}

function findOne(root, predicate, description) {
  const match = findAll(root, predicate)[0];
  assert.ok(match, `Expected mounted ${description}; mounted buttons: ${JSON.stringify(
    findAll(root, node => node.nodeName === 'BUTTON').map(node => node.textContent)
  )}`);
  return match;
}

function reactProps(node) {
  const key = Object.keys(node).find((candidate) => candidate.startsWith('__reactProps$'));
  assert.ok(key, `Expected React props on ${node.nodeName}`);
  return node[key];
}

const document = new TestDocument();
const window = {
  document,
  Node: TestNode,
  HTMLElement: TestNode,
  HTMLIFrameElement: class extends TestNode {},
  getComputedStyle: () => ({}),
};
document.defaultView = window;
globalThis.document = document;
globalThis.window = window;
globalThis.Node = TestNode;
globalThis.HTMLElement = TestNode;
globalThis.requestAnimationFrame = (callback) => callback();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function mount(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return {
    container,
    async unmount() { await act(async () => { root.unmount(); }); container.parentNode?.removeChild(container); },
  };
}

const adminRoot = fileURLToPath(new URL('../', import.meta.url));
const USER = '507f1f77bcf86cd799439002';
const OTHER = '507f1f77bcf86cd799439003';
const ADMIN = '507f1f77bcf86cd799439001';
const APPLICATION = '507f1f77bcf86cd799439004';
const HOLD = 'wecooked.admin.s1-mutation-hold.v1';
const LOCK = 'wecooked.admin.s1-mutation';
const servers = [];
const mounted = new Set();
const originalFetch = globalThis.fetch;
let browserListeners;
let values;
let storageWrites;
let lockRequests;

function emit(type) {
  for (const listener of browserListeners.get(type) || []) listener({ key: HOLD });
}

function configureBrowser() {
  values = new Map();
  storageWrites = [];
  lockRequests = [];
  browserListeners = new Map();
  let held = false;
  Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: null });
  Object.assign(window, {
    isSecureContext: true,
    addEventListener(type, listener) {
      if (!browserListeners.has(type)) browserListeners.set(type, new Set());
      browserListeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { browserListeners.get(type)?.delete(listener); },
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem(key, value) { storageWrites.push([key, value]); values.set(key, value); emit('storage'); },
      removeItem(key) { values.delete(key); emit('storage'); },
    },
    navigator: { locks: {
      request(name, options, callback) {
        lockRequests.push([name, options]);
        assert.equal(name, LOCK);
        assert.deepEqual(options, { mode: 'exclusive', ifAvailable: true });
        const granted = !held;
        if (granted) held = true;
        // Both first-use clients inspect empty storage before these callbacks.
        return Promise.resolve().then(() => callback(granted ? { name } : null))
          .finally(() => { if (granted) held = false; });
      },
    } },
  });
}

test.beforeEach(configureBrowser);
afterEach(async () => {
  for (const handle of mounted) await handle.unmount();
  mounted.clear();
  while (servers.length) await servers.pop().close();
  globalThis.fetch = originalFetch;
});

async function client({ ui = false } = {}) {
  const vite = await createServer({ root: adminRoot, configFile: false, logLevel: 'silent',
    server: { middlewareMode: true }, appType: 'custom', esbuild: { jsx: 'automatic' },
    optimizeDeps: { noDiscovery: true }, ssr: { external: ['@wecooked/contracts'] } });
  servers.push(vite);
  const transport = await vite.ssrLoadModule('/src/apiClient.js');
  const safety = await vite.ssrLoadModule('/src/adminMutationSafety.js');
  const users = await vite.ssrLoadModule('/src/userApi.js');
  const staff = await vite.ssrLoadModule('/src/staffApi.js');
  const result = { ...transport, ...safety, ...users, ...staff };
  result.setAuthAdapter({ getAccessToken: () => 'synthetic', refreshAccessToken: async () => false });
  if (ui) {
    result.UsersTab = (await vite.ssrLoadModule('/src/UsersTab.jsx')).default;
    result.StaffManagementTab = (await vite.ssrLoadModule('/src/StaffManagementTab.jsx')).default;
  }
  return result;
}

async function mountUI(element) {
  const handle = await mount(element);
  const unmount = handle.unmount;
  let active = true;
  handle.unmount = async () => { if (active) { active = false; await unmount(); mounted.delete(handle); } };
  mounted.add(handle);
  return handle;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const success = data => ({ ok: true, status: 200, json: async () => ({ success: true, data }) });
const rejection = (status, code) => ({ ok: false, status,
  json: async () => ({ success: false, error: { code, message: 'Definitive backend response.' } }) });
const user = (extra = {}) => ({ id: USER, name: 'Target', email: 'synthetic@example.com', role: 'user',
  status: 'active', emailVerified: true, ...extra });
const application = (extra = {}) => ({ id: APPLICATION, status: 'pending', createdAt: '2026-10-01T00:00:00.000Z', applicant: user(), ...extra });
const pagination = { page: 1, limit: 20, total: 1, totalPages: 1 };
const operations = [
  { name: 'status', invoke: c => c.suspendUser(USER),
    data: () => ({ user: user({ status: 'suspended' }) }) },
  { name: 'approve', invoke: c => c.approveModeratorApplication(APPLICATION),
    data: () => ({ application: application({ status: 'approved' }), user: user({ role: 'moderator' }) }) },
  { name: 'reject', invoke: c => c.rejectModeratorApplication(APPLICATION, 'private reason'),
    data: () => ({ application: application({ status: 'rejected' }) }) },
  { name: 'demote', invoke: c => c.demoteModerator(USER), data: () => ({ user: user() }) },
];

test('import and SSR are safe without browser facilities', async () => {
  const c = await client({ ui: true });
  const ssr = c.createAdminMutationSafety(() => null);
  assert.equal(ssr.getSnapshot(), 'unavailable');
  let sends = 0;
  await assert.rejects(() => ssr.run(async () => { sends += 1; }));
  assert.equal(sends, 0);
  assert.equal(c.adminMutationSafety.getServerSnapshot(), 'unavailable');
  assert.match(renderToStaticMarkup(createElement(c.UsersTab, { currentUserId: ADMIN })), /role="alert"/);
  assert.match(renderToStaticMarkup(createElement(c.StaffManagementTab)), /safety checks are unavailable/);
  assert.deepEqual(storageWrites, []);
});

for (const operation of operations) {
  test(`${operation.name}: unchanged helper validates a real response and clears only its own hold`, async () => {
    const c = await client();
    const calls = [];
    globalThis.fetch = async (url, options) => {
      assert.equal(values.get(HOLD), 'pending');
      assert.equal(options.redirect, 'error');
      calls.push({ url: String(url), options });
      return success(operation.data());
    };
    const result = await operation.invoke(c);
    assert.ok(result);
    assert.equal(calls.length, 1);
    assert.equal(values.has(HOLD), false);
    assert.equal(c.adminMutationSafety.getSnapshot(), 'ready');
    assert.deepEqual(storageWrites, [[HOLD, 'pending']]);
    const body = JSON.parse(calls[0].options.body);
    assert.deepEqual(body, operation.name === 'status' ? { status: 'suspended' }
      : operation.name === 'reject' ? { reason: 'private reason' } : {});
    assert.deepEqual(Object.keys(calls[0].options.headers).sort(), ['Authorization', 'Content-Type']);
  });

  test(`${operation.name}: synchronous duplicate invocation is refused, never queued`, async () => {
    const c = await client();
    const pending = deferred();
    let sends = 0;
    globalThis.fetch = () => { sends += 1; return pending.promise; };
    const first = operation.invoke(c);
    await assert.rejects(() => operation.invoke(c), /pending/);
    await flush();
    assert.equal(sends, 1);
    pending.resolve(success(operation.data()));
    await first;
    await flush();
    assert.equal(sends, 1);
    assert.equal(values.has(HOLD), false);
  });
}

test('two isolated transport modules racing on first use send once under the shared browser lock', async () => {
  const a = await client();
  const b = await client();
  assert.notEqual(a.adminMutationSafety, b.adminMutationSafety);
  const pending = deferred();
  let sends = 0;
  globalThis.fetch = () => { sends += 1; return pending.promise; };
  const first = a.suspendUser(USER);
  const second = b.approveModeratorApplication(APPLICATION);
  await assert.rejects(() => second, /pending/);
  assert.equal(lockRequests.length, 2);
  assert.equal(sends, 1);
  pending.resolve(success({ user: user({ status: 'suspended' }) }));
  await first;
  await flush();
  assert.equal(sends, 1);
  assert.equal(b.adminMutationSafety.getSnapshot(), 'ready');
});

test('source-backed rejection table clears the current attempt but never retries it', async () => {
  const c = await client();
  const cases = [
    ['status', 400, 'VALIDATION_ERROR'], ['status', 400, 'REQUEST_BODY_INVALID'],
    ['approve', 401, 'AUTH_TOKEN_MISSING'], ['reject', 401, 'AUTH_TOKEN_INVALID'],
    ['demote', 401, 'AUTH_SESSION_INVALID'], ['status', 403, 'FORBIDDEN'],
    ['approve', 403, 'CORS_NOT_ALLOWED'], ['reject', 413, 'REQUEST_BODY_TOO_LARGE'],
    ['demote', 429, 'RATE_LIMIT_EXCEEDED'], ['status', 403, 'ADMIN_CANNOT_MODIFY_SELF'],
    ['status', 404, 'USER_NOT_FOUND'], ['status', 409, 'USER_STATUS_UPDATE_CONFLICT'],
    ['approve', 404, 'MODERATOR_APPLICATION_NOT_FOUND'], ['reject', 404, 'MODERATOR_APPLICATION_NOT_FOUND'],
    ['approve', 409, 'MODERATOR_APPLICATION_NOT_PENDING'], ['reject', 409, 'MODERATOR_APPLICATION_NOT_PENDING'],
    ['approve', 409, 'MODERATOR_APPLICATION_NOT_ELIGIBLE'], ['approve', 409, 'MODERATOR_APPLICATION_EMAIL_UNVERIFIED'],
    ['approve', 409, 'MODERATOR_APPLICATION_PASSWORD_REQUIRED'], ['demote', 409, 'MODERATOR_TARGET_INVALID'],
    ...operations.map(op => [op.name, 503, 'AUDIT_WRITE_UNAVAILABLE']),
  ];
  let sends = 0, refreshes = 0;
  c.setAuthAdapter({ refreshAccessToken: async () => { refreshes += 1; return true; } });
  for (const [name, status, code] of cases) {
    globalThis.fetch = async () => { sends += 1; return rejection(status, code); };
    const before = sends;
    await assert.rejects(() => operations.find(op => op.name === name).invoke(c), error => {
      assert.ok(error instanceof c.ApiError);
      assert.equal(error.status, status);
      assert.equal(error.code, code);
      return true;
    });
    assert.equal(sends, before + 1);
    assert.equal(c.adminMutationSafety.getSnapshot(), 'ready');
    assert.equal(values.has(HOLD), false);
  }
  assert.equal(refreshes, 0);
  globalThis.fetch = async () => { sends += 1; return success({ user: user({ status: 'suspended' }) }); };
  await c.suspendUser(USER); // A fresh deliberate action, after definitive rejection.
});

const uncertainResponses = [
  ['unknown commit', () => rejection(503, 'AUDIT_TXN_INDETERMINATE')],
  ['generic 503', () => rejection(503, 'HTTP_503')],
  ['generic internal error', () => rejection(500, 'INTERNAL_SERVER_ERROR')],
  ['wrong status/code pair', () => rejection(400, 'AUDIT_WRITE_UNAVAILABLE')],
  ['wrong operation code', () => rejection(409, 'MODERATOR_TARGET_INVALID')],
  ['unknown 400', () => rejection(400, 'UNKNOWN')],
  ['unreadable JSON', () => ({ ok: true, status: 200, json: async () => { throw Error('private body'); } })],
  ['missing envelope', () => ({ ok: true, status: 200, json: async () => null })],
  ['missing success boolean', () => ({ ok: true, status: 200, json: async () => ({ data: { user: user() } }) })],
  ['contradictory envelope', () => ({ ok: false, status: 503, json: async () => ({ success: false,
    data: {}, error: { code: 'AUDIT_WRITE_UNAVAILABLE', message: 'Contradiction' } }) })],
  ['missing user', () => success({})],
  ['wrong target', () => success({ user: user({ id: OTHER, status: 'suspended' }) })],
  ['wrong resulting status', () => success({ user: user() })],
  ['204', () => ({ ok: true, status: 204, json: async () => null })],
  ['followed redirect', () => ({ ...success({ user: user({ status: 'suspended' }) }), redirected: true })],
];
for (const [label, reply] of uncertainResponses) {
  test(`${label} retains the hold and blocks manual, opposite and cross-feature repeats`, async () => {
    const c = await client();
    let sends = 0;
    globalThis.fetch = async () => { sends += 1; return reply(); };
    await assert.rejects(() => c.suspendUser(USER), /may have completed/);
    assert.equal(values.get(HOLD), 'pending');
    await assert.rejects(() => c.suspendUser(USER), /may have completed/);
    await assert.rejects(() => c.reactivateUser(USER), /may have completed/);
    await assert.rejects(() => c.suspendUser(OTHER), /may have completed/);
    await assert.rejects(() => c.rejectModeratorApplication(APPLICATION, 'changed reason'), /may have completed/);
    assert.equal(sends, 1);
    assert.deepEqual(storageWrites, [[HOLD, 'pending']]);
  });
}

for (const [name, data] of [
  ['approve', { user: user({ role: 'moderator' }) }],
  ['approve', { application: application({ status: 'approved' }) }],
  ['approve', { application: application({ id: OTHER, status: 'approved' }), user: user({ role: 'moderator' }) }],
  ['approve', { application: application({ status: 'approved' }), user: user() }],
  ['reject', { application: application({ status: 'approved' }) }],
  ['demote', { user: user({ id: OTHER }) }],
  ['demote', { user: user({ role: 'moderator' }) }],
]) {
  test(`${name} refuses incomplete or mismatched response evidence ${JSON.stringify(data)}`, async () => {
    const c = await client();
    globalThis.fetch = async () => success(data);
    await assert.rejects(() => operations.find(op => op.name === name).invoke(c), /may have completed/);
    assert.equal(values.get(HOLD), 'pending');
  });
}

for (const fault of ['network', 'abort', 'redirect', 'forged known-abort error']) {
  test(`post-dispatch ${fault} never becomes definitive from an exception's fields`, async () => {
    const c = await client();
    let sends = 0, serverCommits = 0;
    globalThis.fetch = async (_url, options) => {
      assert.equal(options.redirect, 'error');
      sends += 1;
      if (fault === 'network') serverCommits += 1; // Lost acknowledgment after commit.
      if (fault === 'forged known-abort error') throw new c.ApiError('private', {
        status: 503, code: 'AUDIT_WRITE_UNAVAILABLE', kind: 'api',
      });
      throw Object.assign(new Error('private transport details'), { name: fault === 'abort' ? 'AbortError' : 'TypeError' });
    };
    await assert.rejects(() => c.suspendUser(USER), error => {
      assert.equal(/private|rollback|success/i.test(error.message), false);
      assert.match(error.message, /may have completed/);
      return true;
    });
    assert.equal(serverCommits, fault === 'network' ? 1 : 0);
    assert.equal(sends, 1);
    assert.equal(values.get(HOLD), 'pending');
  });
}

test('normalized destination selection cannot be bypassed by queries, encoded IDs, case or direct methods', async () => {
  const c = await client();
  const encoded = `%35${USER.slice(1).toUpperCase()}`;
  const paths = [`/users/${encoded}?view=current#ignored`, `/USERS/${USER.toUpperCase()}/`,
    `/users/../users/${USER}`];
  let sends = 0;
  globalThis.fetch = async (_url, options) => {
    assert.equal(values.get(HOLD), 'pending');
    assert.equal(options.redirect, 'error');
    sends += 1;
    return success({ user: user({ status: 'suspended' }) });
  };
  for (const path of paths) await c.api.request(path, { method: 'patch', body: { status: 'suspended' }, _retried: true });
  assert.equal(sends, paths.length);
  await assert.rejects(() => c.api.patch(`/users//${USER}`, { body: { status: 'suspended' } }));
  assert.equal(sends, paths.length);
});

test('direct POST methods are guarded and status input is snapshotted before the lock awaits', async () => {
  const c = await client();
  const bodies = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(values.get(HOLD), 'pending');
    bodies.push(JSON.parse(options.body));
    return String(url).includes('/approve') ? success(operations[1].data())
      : success({ user: user({ status: 'suspended' }) });
  };
  const patch = { status: 'suspended' };
  const sent = c.api.patch(`/users/${USER}`, { body: patch });
  patch.status = 'active';
  await sent;
  await c.api.post(`/STAFF/moderator-applications/${APPLICATION}/approve?source=test`, { body: {} });
  assert.deepEqual(bodies, [{ status: 'suspended' }, {}]);
  assert.equal(values.has(HOLD), false);
});

test('a pre-existing pending flag never expires or gets overwritten, even when no request identity survives', async () => {
  values.set(HOLD, 'pending');
  const c = await client();
  let sends = 0;
  globalThis.fetch = async () => { sends += 1; return success(operations[1].data()); };
  for (const operation of operations) await assert.rejects(() => operation.invoke(c), /may have completed/);
  assert.equal(sends, 0);
  assert.deepEqual(storageWrites, []);
  assert.deepEqual(lockRequests, []);
  assert.equal(values.get(HOLD), 'pending');
});

test('non-covered account/apply/catalog helpers and GET token refresh keep their defaults', async () => {
  const c = await client();
  let refreshes = 0, gets = 0;
  c.setAuthAdapter({ refreshAccessToken: async () => { refreshes += 1; return true; } });
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.redirect, undefined);
    if (options.method === 'GET' && ++gets === 1) return rejection(401, 'AUTH_TOKEN_INVALID');
    return success({ user: user(), application: application() });
  };
  await c.api.get('/users');
  await c.api.patch('/users/me', { body: { name: 'Updated' } });
  await c.applyAsModerator({ statement: 'I cook every day and love sharing recipes.', guidelinesAccepted: true });
  await c.changeBackendPassword('current', 'new');
  await c.api.post('/recipes', { body: { title: 'Existing path' } });
  assert.equal(refreshes, 1);
  assert.equal(gets, 2);
  assert.deepEqual(storageWrites, []);
  assert.deepEqual(lockRequests, []);
});

for (const fault of ['insecure', 'no locks', 'lock rejection', 'lock contention',
  'storage getter', 'read', 'write', 'read-back', 'corrupt flag']) {
  test(`pre-dispatch ${fault} fails closed with zero sends`, async () => {
    const c = await client();
    let sends = 0;
    globalThis.fetch = async () => { sends += 1; throw Error('must not send'); };
    if (fault === 'insecure') window.isSecureContext = false;
    if (fault === 'no locks') window.navigator = {};
    if (fault === 'lock rejection') window.navigator.locks.request = async () => { throw Error('private lock failure'); };
    if (fault === 'lock contention') window.navigator.locks.request = async (_name, _options, fn) => fn(null);
    if (fault === 'storage getter') Object.defineProperty(window, 'localStorage', {
      configurable: true, get() { throw Error('private storage denial'); },
    });
    if (fault === 'read') window.localStorage.getItem = () => { throw Error('private read'); };
    if (fault === 'write') window.localStorage.setItem = () => { throw Error('private quota'); };
    if (fault === 'read-back') window.localStorage.setItem = () => {};
    if (fault === 'corrupt flag') values.set(HOLD, 'invalid');
    await assert.rejects(() => c.suspendUser(USER), error => !error.message.includes('private'));
    assert.equal(sends, 0);
  });
}

test('a known server result survives local clear failure, which blocks later mutation', async () => {
  const c = await client();
  let sends = 0;
  globalThis.fetch = async () => { sends += 1; return success({ user: user({ status: 'suspended' }) }); };
  window.localStorage.removeItem = () => { throw Error('private clear failure'); };
  assert.equal((await c.suspendUser(USER)).status, 'suspended');
  assert.equal(c.adminMutationSafety.getSnapshot(), 'result-held');
  assert.equal(values.get(HOLD), 'pending');
  await assert.rejects(() => c.reactivateUser(USER), /definitive response/);
  assert.equal(sends, 1);
});

test('post-dispatch storage loss retains the known result and local block', async () => {
  const c = await client();
  globalThis.fetch = async () => {
    window.localStorage.getItem = () => { throw Error('storage became inaccessible'); };
    return rejection(503, 'AUDIT_WRITE_UNAVAILABLE');
  };
  await assert.rejects(() => c.suspendUser(USER), { code: 'AUDIT_WRITE_UNAVAILABLE' });
  assert.equal(c.adminMutationSafety.getSnapshot(), 'result-held');
  assert.equal(values.get(HOLD), 'pending');
});

test('held state survives fresh module contexts and lifecycle events; live uncertainty ignores storage deletion', async () => {
  const c = await client();
  let sends = 0;
  globalThis.fetch = async () => { sends += 1; return rejection(503, 'AUDIT_TXN_INDETERMINATE'); };
  await assert.rejects(() => c.suspendUser(USER));
  const fresh = await client(); // Reload/restart with the same retained storage.
  assert.equal(fresh.adminMutationSafety.getSnapshot(), 'held');
  let notifications = 0;
  const unsubscribe = fresh.adminMutationSafety.subscribe(() => { notifications += 1; });
  for (const event of ['focus', 'pageshow', 'storage']) emit(event);
  for (const listener of document._listeners.get('visibilitychange') || []) listener();
  assert.equal(notifications, 4);
  await assert.rejects(() => fresh.demoteModerator(USER));
  c.setAuthAdapter({ getAccessToken: () => 'different-account', refreshAccessToken: async () => true });
  await assert.rejects(() => c.suspendUser(OTHER));
  assert.equal(sends, 1);
  values.clear(); // External deletion is NOT an authorized recovery mechanism.
  emit('storage');
  assert.equal(c.adminMutationSafety.getSnapshot(), 'unresolved');
  await assert.rejects(() => c.suspendUser(USER));
  assert.equal(sends, 1);
  unsubscribe();
  // A fresh profile with lost storage cannot reconstruct a hold. Explicitly
  // outside this client guarantee; never present it as reconciliation.
  assert.equal(fresh.adminMutationSafety.getSnapshot(), 'ready');
});

function button(root, label) {
  // Icon/text JSX retains separating whitespace in the mounted DOM. Match the
  // exact visible label after whitespace normalization, not raw textContent.
  return findOne(root, node => node.nodeName === 'BUTTON'
    && node.textContent.replace(/\s+/g, ' ').trim() === label, `button ${label}`);
}
async function click(node) {
  await act(async () => { reactProps(node).onClick?.({ preventDefault() {}, currentTarget: node, target: node }); });
}
async function settle() { await act(async () => { await flush(); }); }
async function usersLoaded() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); }); }
function installFetch(reply, { failReadsAfterMutation = false } = {}) {
  const trace = { mutations: [], reads: [] };
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET') {
      trace.reads.push(String(url));
      if (failReadsAfterMutation && trace.mutations.length) return rejection(500, 'INTERNAL_SERVER_ERROR');
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/users')) return success({
        users: [user(), user({ id: ADMIN, name: 'Actor', role: 'admin' })], pagination,
      });
      const approved = parsed.searchParams.get('status') === 'approved';
      return success({ applications: [application({ status: approved ? 'approved' : 'pending',
        applicant: user({ role: approved ? 'moderator' : 'user' }) })], pagination });
    }
    trace.mutations.push({ url: String(url), options });
    return reply(url, options);
  };
  return trace;
}
function assertHeldAlert(root) {
  const alerts = findAll(root, node => node.getAttribute?.('role') === 'alert');
  assert.ok(alerts.some(node => node.textContent.includes('may have completed')));
  assert.ok(alerts.some(node => node.textContent.includes('security/on-call operator')));
}

test('mounted Users closes the Dismiss/reconfirm bypass and keeps read-only refresh available', async () => {
  const c = await client({ ui: true });
  const pending = deferred();
  const trace = installFetch(() => pending.promise);
  const handle = await mountUI(createElement(c.UsersTab, { currentUserId: ADMIN }));
  await usersLoaded();
  const open = findOne(handle.container, node => node.getAttribute?.('aria-label') === 'Suspend account — Target', 'suspend action');
  await click(open);
  const confirmation = button(handle.container, 'Confirm');
  const staleSubmit = reactProps(confirmation).onClick;
  await act(async () => { staleSubmit(); staleSubmit(); await flush(); });
  assert.equal(trace.mutations.length, 1);
  assert.equal(values.get(HOLD), 'pending');
  await act(async () => { pending.resolve(rejection(503, 'AUDIT_TXN_INDETERMINATE')); await flush(); });
  assertHeldAlert(handle.container);
  await click(button(handle.container, 'Dismiss'));
  assert.equal(button(handle.container, 'Confirm').disabled, true);
  await act(async () => { await staleSubmit(); });
  const before = trace.reads.length;
  await click(button(handle.container, 'Refresh'));
  await usersLoaded();
  assert.ok(trace.reads.length > before);
  assert.equal(trace.mutations.length, 1);
  assertHeldAlert(handle.container);
  await click(button(handle.container, 'Cancel'));
  assert.equal(findOne(handle.container, node => node.getAttribute?.('aria-label') === 'Suspend account — Target', 'disabled action').disabled, true);
  await handle.unmount();
  const remounted = await mountUI(createElement(c.UsersTab, { currentUserId: OTHER }));
  await usersLoaded();
  assertHeldAlert(remounted.container);
  assert.equal(trace.mutations.length, 1);
});

for (const name of ['approve', 'reject', 'demote']) {
  test(`mounted Staff ${name} excludes double-submit and cannot repeat from its retained dialog`, async () => {
    const c = await client({ ui: true });
    const pending = deferred();
    const trace = installFetch(() => pending.promise);
    const handle = await mountUI(createElement(c.StaffManagementTab));
    await settle();
    if (name === 'demote') { await click(findOne(handle.container, node => node.nodeName === 'BUTTON' && node.textContent.startsWith('Moderators'), 'Moderators status card')); await settle(); }
    const action = name === 'approve' ? 'Approve' : name === 'reject' ? 'Reject' : 'Demote Moderator';
    await click(button(handle.container, action));
    if (name === 'reject') {
      const reason = findOne(handle.container, node => node.nodeName === 'TEXTAREA', 'reason field');
      await act(async () => { reactProps(reason).onChange({ target: { value: 'private reason' } }); });
    }
    const form = findOne(handle.container, node => node.nodeName === 'FORM', 'decision form');
    const submit = reactProps(form).onSubmit;
    await act(async () => { submit({ preventDefault() {} }); submit({ preventDefault() {} }); await flush(); });
    assert.equal(trace.mutations.length, 1);
    await act(async () => { pending.resolve(rejection(503, 'AUDIT_TXN_INDETERMINATE')); await flush(); });
    assertHeldAlert(handle.container);
    const confirm = findOne(handle.container, node => node.nodeName === 'BUTTON'
      && node.getAttribute('type') === 'submit', 'blocked confirmation');
    assert.equal(confirm.disabled, true);
    if (name === 'reject') {
      const reason = findOne(handle.container, node => node.nodeName === 'TEXTAREA', 'changed reason');
      await act(async () => { reactProps(reason).onChange({ target: { value: 'changed private reason' } }); });
    }
    await act(async () => { submit({ preventDefault() {} }); await flush(); });
    const before = trace.reads.length;
    await click(button(handle.container, 'Refresh'));
    await settle();
    assert.ok(trace.reads.length > before);
    assert.equal(trace.mutations.length, 1);
    await click(button(handle.container, 'Cancel'));
    assert.equal(button(handle.container, action).disabled, true);
    await handle.unmount();
    const remounted = await mountUI(createElement(c.StaffManagementTab));
    await settle();
    assertHeldAlert(remounted.container);
    assert.equal(button(remounted.container, 'Approve').disabled, true);
    assert.equal(trace.mutations.length, 1);
  });
}

test('tab close while awaiting a result leaves a persistent hold across new transport/UI instances', async () => {
  const c = await client({ ui: true });
  const pending = deferred();
  const trace = installFetch(() => pending.promise);
  const handle = await mountUI(createElement(c.UsersTab, { currentUserId: ADMIN }));
  await usersLoaded();
  await click(findOne(handle.container, node => node.getAttribute?.('aria-label') === 'Suspend account — Target', 'suspend action'));
  await click(button(handle.container, 'Confirm'));
  assert.equal(trace.mutations.length, 1);
  await handle.unmount();
  const fresh = await client({ ui: true });
  await assert.rejects(() => fresh.demoteModerator(USER));
  await act(async () => { pending.reject(Error('lost acknowledgment')); await flush(); });
  const next = await mountUI(createElement(fresh.StaffManagementTab));
  await settle();
  for (const event of ['pageshow', 'focus', 'storage']) await act(async () => { emit(event); });
  assertHeldAlert(next.container);
  assert.equal(button(next.container, 'Approve').disabled, true);
  assert.equal(trace.mutations.length, 1);
});

test('Users and Staff share pending/uncertain controls and sign-out/remount does not reset them', async () => {
  const c = await client({ ui: true });
  const pending = deferred();
  const trace = installFetch(() => pending.promise);
  function Host() {
    const [signedIn, setSignedIn] = React.useState(true);
    return createElement('div', null,
      createElement('button', { onClick: () => setSignedIn(!signedIn) }, signedIn ? 'Sign out' : 'Sign in'),
      signedIn && createElement(c.UsersTab, { currentUserId: ADMIN }),
      signedIn && createElement(c.StaffManagementTab));
  }
  const handle = await mountUI(createElement(Host));
  await usersLoaded();
  await click(findOne(handle.container, node => node.getAttribute?.('aria-label') === 'Suspend account — Target', 'suspend action'));
  await click(button(handle.container, 'Confirm'));
  assert.equal(button(handle.container, 'Approve').disabled, true);
  await click(button(handle.container, 'Sign out'));
  assert.equal(values.get(HOLD), 'pending');
  await act(async () => { pending.resolve(rejection(503, 'AUDIT_TXN_INDETERMINATE')); await flush(); });
  await click(button(handle.container, 'Sign in'));
  await usersLoaded();
  assert.equal(button(handle.container, 'Approve').disabled, true);
  assertHeldAlert(handle.container);
  assert.equal(trace.mutations.length, 1);
});

for (const tab of ['Users', 'Staff']) {
  test(`mounted ${tab} keeps authority-loss callbacks on a definitive rejection`, async () => {
    const c = await client({ ui: true });
    let authorityLost = 0;
    const trace = installFetch(() => rejection(403, 'FORBIDDEN'));
    const handle = await mountUI(createElement(tab === 'Users' ? c.UsersTab : c.StaffManagementTab,
      { currentUserId: ADMIN, onAuthorityLost: () => { authorityLost += 1; } }));
    if (tab === 'Users') {
      await usersLoaded();
      await click(findOne(handle.container, node => node.getAttribute?.('aria-label') === 'Suspend account — Target', 'suspend action'));
      await click(button(handle.container, 'Confirm'));
    } else {
      await settle();
      await click(button(handle.container, 'Approve'));
      const form = findOne(handle.container, node => node.nodeName === 'FORM', 'decision form');
      await act(async () => { reactProps(form).onSubmit({ preventDefault() {} }); await flush(); });
    }
    await settle();
    assert.equal(authorityLost, 1);
    assert.equal(trace.mutations.length, 1);
    assert.equal(values.has(HOLD), false);
  });
}

test('mounted known abort permits deliberate correction, while successful mutation plus GET failure is still success', async () => {
  const c = await client({ ui: true });
  let attempt = 0;
  const trace = installFetch(() => ++attempt === 1 ? rejection(503, 'AUDIT_WRITE_UNAVAILABLE')
    : success(operations[1].data()), { failReadsAfterMutation: true });
  const handle = await mountUI(createElement(c.StaffManagementTab));
  await settle();
  await click(button(handle.container, 'Approve'));
  let form = findOne(handle.container, node => node.nodeName === 'FORM', 'decision form');
  await act(async () => { reactProps(form).onSubmit({ preventDefault() {} }); await flush(); });
  assert.equal(values.has(HOLD), false);
  assert.equal(trace.mutations.length, 1);
  const confirm = findOne(handle.container, node => node.nodeName === 'BUTTON'
    && node.getAttribute('type') === 'submit', 'retry after known abort');
  assert.equal(confirm.disabled, false);
  form = findOne(handle.container, node => node.nodeName === 'FORM', 'same explicit confirmation');
  await act(async () => { reactProps(form).onSubmit({ preventDefault() {} }); await flush(); });
  assert.equal(trace.mutations.length, 2);
  assert.equal(values.has(HOLD), false);
  assert.equal(findAll(handle.container, node => node.nodeName === 'FORM').length, 0);
  assert.match(handle.container.textContent, /Moderator application approved/);
  assert.equal(c.adminMutationSafety.getSnapshot(), 'ready');
});

test('mounted pages fail closed without locks while preserving reads and existing role gates', async () => {
  const c = await client({ ui: true });
  window.navigator = {};
  const trace = installFetch(() => { throw Error('no mutation allowed'); });
  const handle = await mountUI(createElement('div', null,
    createElement(c.UsersTab, { currentUserId: ADMIN }), createElement(c.StaffManagementTab)));
  await usersLoaded();
  assert.ok(trace.reads.length >= 2);
  assert.equal(trace.mutations.length, 0);
  assert.equal(button(handle.container, 'Approve').disabled, true);
  assert.equal(findOne(handle.container, node => node.getAttribute?.('aria-label') === 'Suspend account — Target', 'disabled target').disabled, true);
  assert.equal(findAll(handle.container, node => node.getAttribute?.('aria-label') === 'Suspend account — Actor').length, 0);
  assert.match(handle.container.textContent, /safety checks are unavailable/);
  for (const refresh of findAll(handle.container, node => node.nodeName === 'BUTTON' && node.textContent === 'Refresh')) {
    assert.equal(refresh.disabled, false);
  }
});

