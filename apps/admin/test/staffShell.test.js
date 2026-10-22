import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSource = fs.readFileSync(path.join(adminRoot, 'src/App.jsx'), 'utf8');
const shellCss = fs.readFileSync(path.join(adminRoot, 'src/styles/shell.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(adminRoot, 'index.html'), 'utf8');
const server = await createServer({
  root: adminRoot,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});

let ProfileMenu;
let StaffShell;
let ThemeControl;
let AdminNavigation;
let containDialogTab;
try {
  ({ ProfileMenu, StaffShell, ThemeControl, AdminNavigation, containDialogTab } = await server.ssrLoadModule('/src/App.jsx'));
} catch (error) {
  await server.close();
  throw error;
}

test.after(async () => {
  await server.close();
});

const profileProps = {
  account: { name: 'Admin Cook', email: 'admin@wecooked.test' },
  onToggle: () => {},
  onClose: () => {},
  onSignOut: () => {},
  onOpenSettings: () => {},
  onOpenHelp: () => {},
  onOpenDisplay: () => {},
};

test('authenticated navigation exposes labels and current-page semantics', () => {
  // One shared sidebar component renders both consoles, labelled per role.
  assert.match(appSource, /<nav className="wc-nav" aria-label=\{label\}>/);
  assert.match(appSource, /<StaffNavigation label="Admin workspace"/);
  assert.match(appSource, /<StaffNavigation label="Moderator workspace"/);
  assert.match(appSource, /aria-current=\{tab === id \? 'page' : undefined\}/);
});

test('Admin and Moderator navigation use role-appropriate visual groups', () => {
  assert.match(appSource, /\['Main', \[\['overview', 'Overview'/);
  assert.match(appSource, /\['Catalog', \[/);
  assert.match(appSource, /\['Management', \[/);
  assert.match(appSource, /\['Monitoring', \[/);
  assert.match(appSource, /\['Main', \[\['moderator-home', 'Overview'/);
  assert.match(appSource, /className="wc-nav-section-label">\{section\}/);
  assert.match(shellCss, /\.wc-nav-group/);
  assert.match(shellCss, /\.wc-nav-section-label/);
});

test('shell role labels render the supplied backend role and never grant destinations', () => {
  for (const role of ['admin', 'moderator']) {
    const markup = renderToStaticMarkup(React.createElement(StaffShell, {
      identity: { role, name: 'Backend identity' }, navigation: null, account: null,
      theme: 'system', onThemeChange() {},
    }));
    assert.match(markup, new RegExp('class="wc-brand-subtitle">' + role.toUpperCase() + ' CONSOLE'));
    assert.match(markup, new RegExp('class="wc-mobile-role">' + role.toUpperCase()));
    assert.match(markup, /aria-label="Notifications"/);
    assert.match(markup, /aria-label="Search dashboard sections"/);
    assert.doesNotMatch(markup, /wc-notification-indicator/);
    // The AI credits card is an admin-only widget.
    assert.equal(/wc-assistant-card/.test(markup), role === 'admin');
    assert.doesNotMatch(markup, /unread|revenue|projects/i);
  }
  const unknown = renderToStaticMarkup(React.createElement(StaffShell, { identity: null }));
  assert.match(unknown, /class="wc-brand-subtitle">STAFF CONSOLE/);
  assert.doesNotMatch(appSource, /Delete admin account|DeleteAccountModal|confirmDeleteAccount|firebaseAccountAvailable/);
});

test('sidebar brand uses the supplied pan mark, clear hierarchy, and registered favicon', () => {
  const markup = renderToStaticMarkup(React.createElement(StaffShell, {
    identity: { role: 'admin' }, navigation: null, account: null,
    theme: 'system', onThemeChange() {},
  }));
  assert.match(markup, /class="wc-brand-image" src="\/brand\/wecooked-pan-icon\.png" alt=""/);
  assert.match(markup, /wc-brand-subtitle">ADMIN CONSOLE/);
  assert.doesNotMatch(markup, /wc-role-section/);
  assert.match(indexHtml, /rel="icon" type="image\/png" href="\/brand\/wecooked-pan-icon\.png"/);
  assert.ok(fs.existsSync(path.join(adminRoot, 'public/brand/wecooked-pan-icon.png')));
});

test('theme controls preserve mutually exclusive Light Dark System choices', () => {
  for (const theme of ['light', 'dark', 'system']) {
    const markup = renderToStaticMarkup(React.createElement(ThemeControl, { value: theme }));
    assert.equal((markup.match(/aria-pressed="true"/g) || []).length, 1);
    assert.equal((markup.match(/aria-label="(?:Light|Dark|System) theme"/g) || []).length, 3);
    assert.match(markup, /role="group" aria-label="Color theme"/);
  }
});

test('Admin navigation retains exactly its existing role-authorized destinations', () => {
  const markup = renderToStaticMarkup(React.createElement(AdminNavigation, { tab: 'overview', setTab() {} }));
  for (const label of ['Overview','Recipes','Ingredients','Substitutions','Users','Staff management','Audit logs']) assert.ok(markup.includes(label));
  assert.equal((markup.match(/aria-current="page"/g) || []).length, 1);
});

test('dialog Tab boundaries wrap across visible enabled controls in both directions', () => {
  let focused;
  let prevented = 0;
  const control = (name, visible = true, disabled = false) => ({
    tabIndex: 0, disabled, getClientRects: () => visible ? [{}] : [], focus: () => { focused = name; },
  });
  const first = control('first');
  const last = control('last');
  const dialog = {
    querySelectorAll: () => [control('hidden', false), first, last, control('disabled', true, true)],
    ownerDocument: { activeElement: last },
  };
  const event = { key: 'Tab', currentTarget: dialog, shiftKey: false, preventDefault: () => { prevented++; } };
  containDialogTab(event);
  assert.equal(focused, 'first');
  dialog.ownerDocument.activeElement = first;
  containDialogTab({ ...event, shiftKey: true });
  assert.equal(focused, 'last');
  assert.equal(prevented, 2);
});

test('closed Admin account trigger has a meaningful name without a dangling control', () => {
  const markup = renderToStaticMarkup(React.createElement(ProfileMenu, {
    ...profileProps,
    open: false,
  }));

  assert.match(markup, /<button[^>]*class="wc-profile-btn"[^>]*aria-label="Open account menu"/);
  assert.match(markup, /aria-expanded="false"/);
  assert.doesNotMatch(markup, /aria-controls=/);
  assert.doesNotMatch(markup, /id="wc-account-menu"/);
});

test('open Admin account trigger accurately references its mounted account menu', () => {
  const markup = renderToStaticMarkup(React.createElement(ProfileMenu, {
    ...profileProps,
    open: true,
  }));

  assert.match(markup, /<button[^>]*class="wc-profile-btn"[^>]*aria-label="Close account menu"/);
  assert.match(markup, /aria-expanded="true"/);
  assert.match(markup, /aria-controls="wc-account-menu"/);
  assert.match(markup, /id="wc-account-menu"/);
});

test('shell styling stays scoped and covers required responsive widths', () => {
  assert.match(shellCss, /\.wc-admin \.wc-staff-sidebar/);
  assert.match(shellCss, /\.wc-admin \.wc-staff-main/);
  assert.match(shellCss, /@media \(max-width: 900px\)/);
  assert.match(shellCss, /@media \(max-width: 620px\)/);
  assert.match(shellCss, /width: 240px/);
  assert.match(shellCss, /height: 72px/);
  assert.match(shellCss, /--sidebar: #f2eee3/);
  assert.match(shellCss, /--surface: #ffffff/);
  assert.match(shellCss, /--text-secondary: #5f6b60/);
  assert.match(shellCss, /--border: #e7e1d3/);
  assert.match(shellCss, /\.wc-admin\.wc-staff-authenticated\.wc-dark\s*\{[^}]*--background: #111a15;[^}]*--sidebar: #0d1511;[^}]*--surface: #18241d/s);
  assert.match(shellCss, /\.wc-nav-drawer::backdrop/);
  assert.match(appSource, /dialog\.showModal\(\)/);
  assert.match(appSource, /event\.key === 'Escape'/);
  assert.doesNotMatch(shellCss, /^button\s*\{/m);
});
