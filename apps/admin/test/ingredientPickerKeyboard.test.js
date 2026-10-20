import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createServer } from 'vite';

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
  get options() {
    return this.tagName === 'SELECT'
      ? findAll(this, (node) => node.tagName === 'OPTION')
      : undefined;
  }
  get value() {
    if (this.tagName === 'SELECT') {
      return this.options.find((option) => option.selected)?.value ?? this._value ?? '';
    }
    if (this.tagName === 'OPTION') {
      return this._value ?? this.getAttribute('value') ?? this.textContent;
    }
    return this._value ?? '';
  }
  set value(next) { this._value = String(next); }
  get textContent() {
    return this.nodeType === 3
      ? this.nodeValue
      : this.childNodes.map((child) => child.textContent).join('');
  }
  set textContent(value) {
    if (this.nodeType === 3) this.nodeValue = String(value);
    else {
      this.childNodes = [];
      if (value !== '') this.appendChild(this.ownerDocument.createTextNode(String(value)));
    }
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    this.childNodes.push(child);
    child.parentNode = this;
    return child;
  }
  insertBefore(child, before) {
    if (child.parentNode) child.parentNode.removeChild(child);
    const index = this.childNodes.indexOf(before);
    if (index === -1) throw new Error('insertBefore target is not a child');
    this.childNodes.splice(index, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    const index = this.childNodes.indexOf(child);
    if (index === -1) throw new Error('removeChild target is not a child');
    this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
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
    if (normalized === 'value') this._value = String(value);
    if (['disabled', 'required', 'checked', 'selected', 'multiple'].includes(normalized)) {
      this[normalized] = true;
    }
  }
  removeAttribute(name) {
    const normalized = String(name).toLowerCase();
    this.attributes.delete(normalized);
    if (['disabled', 'required', 'checked', 'selected', 'multiple'].includes(normalized)) {
      this[normalized] = false;
    }
  }
  getAttribute(name) { return this.attributes.get(String(name).toLowerCase()) ?? null; }
  hasAttribute(name) { return this.attributes.has(String(name).toLowerCase()); }
  focus() { this.ownerDocument.activeElement = this; }
  querySelectorAll(selector) {
    const tags = [...selector.matchAll(/(?:^|,\s*)(button|input|select)/g)]
      .map((match) => match[1].toUpperCase());
    return findAll(
      this,
      (node) => tags.includes(node.tagName)
        && (!selector.includes(':not([disabled])') || !node.disabled),
    );
  }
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
  assert.ok(match, `Expected mounted ${description}`);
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
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function mount(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, async unmount() { await act(async () => { root.unmount(); }); } };
}
const wait = (ms) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

const adminRoot = fileURLToPath(new URL('../', import.meta.url));
const vite = await createServer({
  root: adminRoot, configFile: false, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
  esbuild: { jsx: 'automatic' }, optimizeDeps: { noDiscovery: true }, ssr: { external: ['@wecooked/contracts'] },
});
const { default: IngredientPicker } = await vite.ssrLoadModule('/src/IngredientPicker.jsx');
after(() => vite.close());

const catalog = [
  { id: 'a'.repeat(24), name: 'Garlic', category: 'produce', aliases: ['bawang'], isActive: true },
  { id: 'b'.repeat(24), name: 'Ginger', category: 'produce', aliases: [], isActive: true },
  { id: 'c'.repeat(24), name: 'Gochujang', category: 'condiment', aliases: [], isActive: false },
];

function installFetch(requests) {
  globalThis.fetch = async (url) => {
    requests.push(new URL(String(url)));
    const q = (new URL(String(url)).searchParams.get('search') || '').toLowerCase();
    const found = catalog.filter((item) => item.name.toLowerCase().includes(q) || item.aliases.some((alias) => alias.includes(q)));
    return { ok: true, status: 200, json: async () => ({ success: true, data: { ingredients: found, pagination: { page: 1, limit: 10, total: found.length, totalPages: 1 } } }) };
  };
}
const key = (name) => ({ key: name, preventDefault() {}, stopPropagation() {} });
const options = (root) => findAll(root, (node) => node.getAttribute?.('role') === 'option');
const input = (root) => findOne(root, (node) => node.tagName === 'INPUT', 'picker input');

test('opens a labelled, scrollable list and picks with the keyboard', async () => {
  const requests = []; installFetch(requests);
  const picked = [];
  const mounted = await mount(createElement(IngredientPicker, { value: null, onChange: (value) => picked.push(value), ariaLabel: 'Ingredient 1' }));
  try {
    const field = input(mounted.container);
    assert.equal(field.getAttribute('role'), 'combobox');
    await act(async () => reactProps(field).onFocus());
    await wait(320);
    assert.equal(options(mounted.container).length, 3);
    assert.equal(field.getAttribute('aria-expanded'), 'true');
    assert.equal(options(mounted.container)[0].getAttribute('aria-selected'), 'true');
    assert.equal(field.getAttribute('aria-activedescendant'), options(mounted.container)[0].id);

    await act(async () => reactProps(field).onKeyDown(key('ArrowDown')));
    assert.equal(options(mounted.container)[1].getAttribute('aria-selected'), 'true');
    await act(async () => reactProps(field).onKeyDown(key('ArrowDown')));
    await act(async () => reactProps(field).onKeyDown(key('ArrowDown')));
    assert.equal(options(mounted.container)[2].getAttribute('aria-selected'), 'true', 'stops at the last option');
    await act(async () => reactProps(field).onKeyDown(key('ArrowUp')));
    await act(async () => reactProps(field).onKeyDown(key('Enter')));
    // Browsing is grouped by category (Condiment, then Produce), so the second row is Garlic.
    assert.deepEqual(picked, [{ id: 'a'.repeat(24), name: 'Garlic' }]);
  } finally { await mounted.unmount(); }
});

test('Escape closes the list without choosing, and typing searches by name or alias', async () => {
  const requests = []; installFetch(requests);
  const picked = [];
  const mounted = await mount(createElement(IngredientPicker, { value: null, onChange: (value) => picked.push(value), ariaLabel: 'Ingredient 1' }));
  try {
    const field = input(mounted.container);
    await act(async () => reactProps(field).onFocus());
    await wait(320);
    await act(async () => reactProps(field).onKeyDown(key('Escape')));
    assert.equal(options(mounted.container).length, 0);
    assert.equal(picked.length, 0);

    await act(async () => reactProps(field).onChange({ target: { value: 'bawang' } }));
    await wait(320);
    assert.equal(requests.at(-1).searchParams.get('search'), 'bawang');
    const [first] = options(mounted.container);
    assert.equal(first.textContent, 'Garlic', 'the option text stays the plain name');
    assert.match(first.getAttribute('data-meta'), /also called “bawang” · Produce/u, 'shows the alias that matched and the category');
  } finally { await mounted.unmount(); }
});

test('archived hits are labelled and the matched text is highlighted', async () => {
  const requests = []; installFetch(requests);
  const mounted = await mount(createElement(IngredientPicker, { value: null, onChange: () => {}, ariaLabel: 'Ingredient 1', searchStatus: 'all' }));
  try {
    const field = input(mounted.container);
    await act(async () => reactProps(field).onFocus());
    await act(async () => reactProps(field).onChange({ target: { value: 'go' } }));
    await wait(320);
    const archived = options(mounted.container).find((option) => option.textContent.includes('Gochujang'));
    assert.ok(archived.textContent.includes('archived'));
    assert.equal(findAll(archived, (node) => node.tagName === 'MARK')[0].textContent, 'Go');
  } finally { await mounted.unmount(); }
});

test('browsing groups the whole catalog by category, and offers to add a missing ingredient', async () => {
  const requests = []; installFetch(requests);
  const created = [];
  const mounted = await mount(createElement(IngredientPicker, { value: null, onChange: () => {}, ariaLabel: 'Ingredient 1', onCreate: (name) => created.push(name) }));
  try {
    const field = input(mounted.container);
    await act(async () => reactProps(field).onFocus());
    await wait(320);
    assert.equal(requests.at(-1).searchParams.get('limit'), '100', 'asks for the whole catalog page, not just ten');
    const headers = findAll(mounted.container, (node) => node.getAttribute?.('class') === 'wc-ipick-group').map((node) => node.textContent);
    assert.deepEqual(headers, ['Condiment', 'Produce']);
    assert.equal(findAll(mounted.container, (node) => node.getAttribute?.('class') === 'wc-ipick-create').length, 0, 'nothing to add before typing');

    await act(async () => reactProps(field).onChange({ target: { value: 'galangal' } }));
    await wait(320);
    const add = findOne(mounted.container, (node) => node.getAttribute?.('class') === 'wc-ipick-create', 'add-new button');
    assert.match(add.textContent, /Add “galangal” as a new ingredient/u);
    assert.equal(findAll(mounted.container, (node) => node.getAttribute?.('class') === 'wc-ipick-group').length, 0, 'no group headers while searching');
    await act(async () => reactProps(add).onClick());
    assert.deepEqual(created, ['galangal']);
  } finally { await mounted.unmount(); }
});
