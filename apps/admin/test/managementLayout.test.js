import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (file) => fs.readFileSync(path.join(adminRoot, 'src', file), 'utf8');
const pageFiles = [
  'RecipesTab.jsx',
  'IngredientsTab.jsx',
  'SubstitutionsTab.jsx',
  'UsersTab.jsx',
  'StaffManagementTab.jsx',
  'AuditLogsTab.jsx',
];

test('every management page places the shared pagination before its results table', () => {
  for (const file of pageFiles) {
    const contents = source(file);
    // Substitutions loads one bounded list and filters it in the page, so it has no numbered pager.
    if (file === 'SubstitutionsTab.jsx') {
      assert.ok(contents.includes('wc-management-page'), `${file} uses the management page system`);
      assert.ok(contents.includes('wc-swp-layout'), `${file} renders its results layout`);
      continue;
    }
    // The cursor-based audit viewer owns its own results navigation instead of the numbered pager.
    const pagination = Math.max(contents.lastIndexOf('<ManagementPagination'),
      contents.lastIndexOf('<nav className="wc-audit-pagination"'));
    const standardTable = contents.lastIndexOf('<div className="wc-table-wrap"');
    // Recipes presents results as a list + preview layout instead of a table.
    const table = standardTable >= 0
      ? standardTable
      : Math.max(contents.lastIndexOf('<div className="wc-audit-table-wrap"'), contents.lastIndexOf('<div className="wc-rcp2-layout"'), contents.lastIndexOf('<ul className="wc-ing2-grid"'), contents.lastIndexOf('<div className="wc-usr2-layout"'), contents.lastIndexOf('<div className="wc-stf2-layout"'));

    assert.ok(contents.includes('wc-management-page'), `${file} uses the management page system`);
    assert.ok(pagination >= 0, `${file} renders shared pagination`);
    assert.ok(table >= 0, `${file} renders a contained results table`);
    assert.ok(pagination < table, `${file} pagination appears above results`);
  }
});

test('management tables contain overflow and replace amber focus with the green system', () => {
  const css = source('styles/management.css');
  assert.match(css, /\.wc-table-wrap\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(css, /:focus-visible[^}]*outline:\s*2px solid var\(--input-border-focus\)/s);
  assert.doesNotMatch(css, /var\(--highlight\)|#f9a11b/i);
  assert.match(css, /@media \(max-width: 620px\)/);
});

test('management headers and controls use the compact utility density', () => {
  const css = source('styles/management.css');
  assert.match(css, /\.wc-management-page > \.wc-topbar h1,[^{]+\{[^}]*font-size:\s*1\.625rem/s);
  assert.match(css, /\.wc-management-page \.wc-search\s*\{[^}]*max-width:\s*300px/s);
  assert.match(css, /\.wc-audit-filter-grid select\s*\{[^}]*height:\s*40px/s);
  assert.match(css, /\.wc-management-pagination\s*\{[^}]*min-height:\s*40px[^}]*padding:\s*5px 0/s);
  assert.match(css, /\.wc-rcp-count-note\s*\{[^}]*font-size:\s*0\.72rem[^}]*line-height:\s*1\.35/s);
});

test('recipe actions retain the existing role gate', () => {
  const recipes = source('RecipesTab.jsx');
  assert.match(recipes, /!canWrite && <span className="wc-rcp2-readonly">.*Read-only<\/span>/s);
  assert.match(recipes, /canWrite && <button type="button" className="wc-btn-primary[^"]*"[^>]*>.*Add recipe/s);
  assert.match(recipes, /\{canWrite && <button type="button" className="wc-btn-secondary" onClick=\{\(\) => open\(selected\)\}/);
  assert.match(recipes, /\{canWrite && \(selected\.isActive/);
  assert.match(recipes, /modal && !canWrite && <RecipeDetailsModal/);
});

test('every signed-in page uses the one shared page header', () => {
  const pages = ['RecipesTab.jsx', 'IngredientsTab.jsx', 'SubstitutionsTab.jsx', 'UsersTab.jsx', 'StaffManagementTab.jsx',
    'CommunityTab.jsx', 'AuditLogsTab.jsx', 'AiUsageTab.jsx', 'App.jsx'];
  for (const file of pages) {
    const contents = source(file);
    assert.match(contents, /<header className="wc-page-head/, `${file} renders the shared header`);
    assert.match(contents, /className="wc-page-eyebrow/, `${file} header has an eyebrow`);
  }
  // Admin Overview keeps its original greeting hero; only the Moderator Overview uses the shared box.
  assert.equal((source('App.jsx').match(/<header className="wc-page-head/g) || []).length, 1);
});

test('shared look sheets load last', () => {
  const main = source('main.jsx');
  assert.ok(main.indexOf('consistency.css') > main.indexOf('density.css'));
  assert.ok(main.indexOf('consistency-forms.css') > main.indexOf('consistency.css'));
});

test('density rules that would defeat the mobile list layouts are reset for small screens', () => {
  const css = source('styles/consistency.css');
  for (const selector of ['.wc-rcp2-card', '.wc-usr2-row', '.wc-stf2-row', '.wc-ing2-layout', '.wc-ov-analytics-body']) {
    assert.ok(css.includes(selector), `${selector} has a small-screen rule`);
  }
});
