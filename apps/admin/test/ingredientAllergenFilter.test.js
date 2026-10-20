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
globalThis.requestAnimationFrame = (callback) => { callback(); return 1; };

async function mount(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return {
    container,
    async unmount() {
      await act(async () => { root.unmount(); });
      container.parentNode?.removeChild(container);
    },
  };
}

function control(root, label) {
  return findOne(
    root,
    (node) => node.getAttribute?.('aria-label') === label,
    `${label} control`,
  );
}

function button(root, label) {
  return findOne(
    root,
    (node) => node.tagName === 'BUTTON' && node.textContent.includes(label),
    `${label} button`,
  );
}

const catalogRequests = (requests) => requests.filter(({ url }) => new URL(url).searchParams.get('limit') === '20');

function chip(root, groupLabel, label) {
  const group = findOne(root, (node) => node.getAttribute?.('aria-label') === groupLabel, groupLabel);
  return findOne(group, (node) => node.tagName === 'BUTTON' && node.textContent.replace(/[\d—]+$/u, '').trim() === label, label + ' chip');
}

function shelf(root, label) {
  return findOne(root, (node) => node.tagName === 'BUTTON' && node.getAttribute?.('class') === 'wc-ing2-shelf'
    && node.textContent.replace(/[\d—]+$/u, '').trim() === label, label + ' category');
}

async function changeMany(changes) {
  await act(async () => {
    for (const [node, value] of changes) {
      reactProps(node).onChange({ target: { value } });
    }
  });
}

async function click(node) {
  await act(async () => {
    reactProps(node).onClick({
      currentTarget: node,
      target: node,
      preventDefault() {},
      stopPropagation() {},
    });
  });
}

async function settleDebouncedRequest() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
}

function queryOf(request) {
  return new URL(request.url).searchParams;
}

const adminRoot = fileURLToPath(new URL('../', import.meta.url));
const vite = await createServer({
  root: adminRoot,
  configFile: false,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
  esbuild: { jsx: 'automatic' },
  optimizeDeps: { noDiscovery: true },
  ssr: { external: ['@wecooked/contracts'] },
});

const [ingredientModule, ingredientOptionsModule] = await Promise.all([
  vite.ssrLoadModule('/src/IngredientsTab.jsx'),
  vite.ssrLoadModule('/src/ingredientOptions.js'),
]);
after(() => vite.close());

const { default: IngredientsTab } = ingredientModule;
const { INGREDIENT_ALLERGEN_TAGS } = ingredientOptionsModule;

test('mounted allergen filter preserves canonical options, composition, pagination, and GET-only behavior', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    const query = new URL(String(url)).searchParams;
    const page = Number(query.get('page') || 1);
    const emptyResult = query.get('allergen') === 'milk';
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          success: true,
          data: {
            ingredients: emptyResult ? [] : [{
              id: 'ingredient-1',
              name: 'Milk',
              aliases: [],
              category: 'dairy',
              allergenTags: ['milk'],
              isActive: true,
            }],
            pagination: {
              page,
              limit: 20,
              total: emptyResult ? 0 : 60,
              totalPages: emptyResult ? 0 : 3,
            },
          },
        };
      },
    };
  };

  const mounted = await mount(createElement(IngredientsTab, { canWrite: true }));
  try {
    const allergenGroup = control(mounted.container, 'Filter by allergen');
    const allergenChips = findAll(allergenGroup, (node) => node.tagName === 'BUTTON');
    assert.deepEqual(
      allergenChips.map((node) => node.textContent.replace(/[\d—]+$/u, '').trim()),
      INGREDIENT_ALLERGEN_TAGS.map((tag) => tag.label),
      'filter options must exactly reuse the canonical Admin contract',
    );
    assert.ok(allergenChips.every((node) => node.getAttribute('aria-pressed') === 'false'), 'no allergen selected by default');

    await settleDebouncedRequest();
    assert.equal(catalogRequests(requests).length, 1);
    assert.equal(queryOf(catalogRequests(requests)[0]).has('allergen'), false);

    await click(button(mounted.container, 'Next'));
    await settleDebouncedRequest();
    assert.equal(queryOf(catalogRequests(requests).at(-1)).get('page'), '2');

    const search = findOne(
      mounted.container,
      (node) => node.tagName === 'INPUT' && node.getAttribute('placeholder')?.startsWith('Search a name or local alias'),
      'Ingredient search input',
    );
    await act(async () => {
      reactProps(search).onChange({ target: { value: '  butter  ' } });
      reactProps(shelf(mounted.container, 'Dairy')).onClick({ currentTarget: null });
      reactProps(chip(mounted.container, 'Ingredient status', 'Archived')).onClick({ currentTarget: null });
      reactProps(chip(mounted.container, 'Filter by allergen', 'Milk')).onClick({ currentTarget: null });
    });
    await settleDebouncedRequest();

    const milkQuery = queryOf(catalogRequests(requests).at(-1));
    assert.equal(milkQuery.get('allergen'), 'milk');
    assert.equal(milkQuery.get('search'), 'butter');
    assert.equal(milkQuery.get('category'), 'dairy');
    assert.equal(milkQuery.get('status'), 'inactive');
    assert.equal(milkQuery.get('sort'), 'nameAsc');
    assert.equal(milkQuery.get('limit'), '20');
    assert.equal(milkQuery.get('page'), '1', 'allergen selection must reset pagination');
    assert.match(mounted.container.textContent, /No ingredients match these filters\./u);
    assert.match(mounted.container.textContent, /Showing:Search: butterCategory: DairyAllergen: MilkStatus: Archived/u);
    assert.ok(
      findOne(mounted.container, (node) => node.getAttribute?.('aria-label') === 'Clear category filter (Dairy)', 'category filter clear control'),
      'the selected category must have a visible, named reset action',
    );
    assert.ok(button(mounted.container, 'Clear filters'), 'the no-match state must offer recovery');

    await click(chip(mounted.container, 'Filter by allergen', 'Tree nut'));
    await settleDebouncedRequest();
    const treeNutQuery = queryOf(catalogRequests(requests).at(-1));
    assert.equal(treeNutQuery.get('allergen'), 'treeNut');
    assert.equal(treeNutQuery.get('search'), 'butter');
    assert.equal(treeNutQuery.get('category'), 'dairy');
    assert.equal(treeNutQuery.get('status'), 'inactive');
    assert.equal(
      chip(mounted.container, 'Filter by allergen', 'Tree nut').getAttribute('aria-pressed'),
      'true',
      'treeNut must remain selected before paging',
    );

    await click(button(mounted.container, 'Next'));
    await settleDebouncedRequest();
    const laterPageQuery = queryOf(catalogRequests(requests).at(-1));
    assert.equal(laterPageQuery.get('allergen'), 'treeNut');
    assert.equal(laterPageQuery.get('page'), '2', 'allergen must be selected on a later page');
    assert.equal(laterPageQuery.get('search'), 'butter');
    assert.equal(laterPageQuery.get('category'), 'dairy');
    assert.equal(laterPageQuery.get('status'), 'inactive');
    assert.equal(laterPageQuery.get('sort'), 'nameAsc');
    assert.equal(laterPageQuery.get('limit'), '20');

    await click(chip(mounted.container, 'Filter by allergen', 'Tree nut'));
    await settleDebouncedRequest();
    const clearedQuery = queryOf(catalogRequests(requests).at(-1));
    assert.equal(clearedQuery.has('allergen'), false, 'All allergens must omit the query key');
    assert.equal(clearedQuery.get('search'), 'butter');
    assert.equal(clearedQuery.get('category'), 'dairy');
    assert.equal(clearedQuery.get('status'), 'inactive');
    assert.equal(clearedQuery.get('sort'), 'nameAsc');
    assert.equal(clearedQuery.get('limit'), '20');
    assert.equal(clearedQuery.get('page'), '1', 'clearing allergen from a later page must reset pagination');

    await click(button(mounted.container, 'Clear filters'));
    await settleDebouncedRequest();
    const resetQuery = queryOf(catalogRequests(requests).at(-1));
    assert.equal(resetQuery.has('search'), false);
    assert.equal(resetQuery.has('category'), false);
    assert.equal(resetQuery.has('allergen'), false);
    assert.equal(resetQuery.get('status'), 'active');
    assert.equal(resetQuery.get('sort'), 'nameAsc');
    assert.equal(resetQuery.get('page'), '1');
    assert.equal(
      findAll(mounted.container, (node) => node.getAttribute?.('aria-label') === 'Active ingredient filters').length,
      0,
    );
    assert.match(mounted.container.textContent, /Milk/u, 'reset returns to the unfiltered server list');

    assert.ok(catalogRequests(requests).length >= 5);
    assert.ok(
      requests.every(({ url, options }) => (
        (options.method || 'GET') === 'GET'
        && /\/(ingredients|substitutions)$/u.test(new URL(url).pathname)
      )),
      'filter interactions must only issue Ingredient list GET requests',
    );
  } finally {
    globalThis.fetch = originalFetch;
    await mounted.unmount();
  }
});

test('Add dialog uses keyboard close and restores focus to its opener', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const query = new URL(String(url)).searchParams;
    return {
      ok: true,
      status: 200,
      async json() {
        return { success: true, data: { ingredients: [], pagination: {
          page: Number(query.get('page') || 1), limit: 20, total: 0, totalPages: 0,
        } } };
      },
    };
  });

  const mounted = await mount(createElement(IngredientsTab, { canWrite: true }));
  try {
    const opener = button(mounted.container, 'Add ingredient');
    await click(opener);
    const dialog = findOne(
      mounted.container,
      (node) => node.getAttribute?.('role') === 'dialog',
      'Add ingredient dialog',
    );
    assert.equal(dialog.getAttribute('aria-modal'), 'true');

    let prevented = false;
    await act(async () => reactProps(dialog).onKeyDown({
      key: 'Escape',
      preventDefault() { prevented = true; },
      stopPropagation() {},
    }));

    assert.equal(prevented, true);
    assert.equal(document.activeElement, opener, 'closing should return keyboard focus to Add ingredient');
  } finally {
    await mounted.unmount();
  }
});

test('ingredient form focuses the first validation error and confirms only a completed save', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    const request = { url: String(url), method: options.method || 'GET' };
    requests.push(request);
    const pathname = new URL(request.url).pathname;
    let data;
    if (pathname.endsWith('/ingredients/alias-collisions')) {
      data = { warnings: [] };
    } else if (pathname.endsWith('/ingredients') && request.method === 'POST') {
      data = { ingredient: {
        id: 'ingredient-butter', name: 'Butter', aliases: [], category: 'dairy', allergenTags: [], isActive: true,
      } };
    } else {
      const query = new URL(request.url).searchParams;
      data = { ingredients: [], pagination: {
        page: Number(query.get('page') || 1), limit: 20, total: 0, totalPages: 0,
      } };
    }
    return { ok: true, status: 200, async json() { return { success: true, data }; } };
  };

  const mounted = await mount(createElement(IngredientsTab, { canWrite: true }));
  try {
    await settleDebouncedRequest();
    await click(button(mounted.container, 'Add ingredient'));
    const dialog = findOne(mounted.container, (node) => node.getAttribute?.('role') === 'dialog', 'ingredient editor');
    const form = findOne(dialog, (node) => node.tagName === 'FORM', 'ingredient form');
    const submit = async () => act(async () => {
      await reactProps(form).onSubmit({ preventDefault() {} });
    });

    await submit();
    const name = findOne(dialog, (node) => node.tagName === 'INPUT' && node.getAttribute('id') === 'ingredient-name', 'ingredient name');
    assert.equal(document.activeElement, name, 'validation should move focus to the first invalid field');
    assert.match(dialog.textContent, /Ingredient name is required\./u);

    await changeMany([[name, 'Butter']]);
    await settleDebouncedRequest();
    await submit();
    await settleDebouncedRequest();

    assert.match(mounted.container.textContent, /Butter added\./u, 'success is announced only after the API confirms creation');
    assert.equal(findAll(mounted.container, (node) => node.getAttribute?.('role') === 'dialog').length, 0);
    assert.equal(requests.filter(({ method, url }) => method === 'POST' && new URL(url).pathname.endsWith('/ingredients')).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    await mounted.unmount();
  }
});
