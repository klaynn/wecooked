import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const accountCss = fs.readFileSync(path.join(adminRoot, 'src/styles/account.css'), 'utf8');
const server = await createServer({
  root: adminRoot,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});

let AccountUI;
let contracts;
let App;
try {
  AccountUI = await server.ssrLoadModule('/src/AccountUI.jsx');
  contracts = await server.ssrLoadModule('/src/staffContracts.js');
  App = await server.ssrLoadModule('/src/App.jsx');
} finally {
  await server.close();
}

const account = { name: 'Demo Admin', email: 'admin@example.test', role: 'admin' };
const noop = () => {};
const menu = (props = {}) => renderToStaticMarkup(React.createElement(AccountUI.ProfileMenu, {
  account, open: true, onToggle: noop, onClose: noop, onSignOut: noop, onOpenSettings: noop, onOpenHelp: noop, onOpenDisplay: noop, ...props,
}));

test('password strength grows with the rules met and never overstates an invalid password', () => {
  const strength = (password) => AccountUI.passwordStrength(contracts.passwordRequirementState(password), password);
  assert.deepEqual(strength(''), { steps: 0, label: '' });
  assert.equal(strength('a').label, 'Weak');
  assert.equal(strength('abcdefgh').label, 'Weak', 'length + lowercase is still weak');
  assert.equal(strength('Abcdefgh').label, 'Fair');
  assert.equal(strength('Abcdefg1').label, 'Good');
  assert.deepEqual(strength('Abcdefg12!'), { steps: 4, label: 'Strong' });
  assert.equal(strength(`Abcdefg1!${'a'.repeat(200)}`).label, 'Good', 'meeting every rule but being too long is not Strong');
});

test('initials come from the name, then the email', () => {
  assert.equal(AccountUI.initials('Demo Admin'), 'DA');
  assert.equal(AccountUI.initials('Cher'), 'CH');
  assert.equal(AccountUI.initials('Mary Jane Watson'), 'MW');
  assert.equal(AccountUI.initials('', 'zed@example.test'), 'ZE');
});

test('the open account menu offers every action with the signed-in identity', () => {
  const markup = menu();
  for (const text of [
    'Demo Admin', 'admin@example.test', '>Admin</span>',
    'Settings &amp; privacy', 'Your name and password', 'Help &amp; support', 'Guides and contact',
    'Appearance', 'Display &amp; accessibility', 'Motion and display options',
    'Log out',
  ]) assert.ok(markup.includes(text), `missing: ${text}`);
  assert.match(markup, /id="wc-account-menu"/);
});

test('the appearance switch is an accessible radio group that reflects the current theme', () => {
  const markup = menu({ theme: 'dark' });
  assert.match(markup, /role="radiogroup" aria-labelledby="wc-acct-appearance-label"/);
  assert.match(markup, /role="radio" aria-checked="true">Dark</);
  assert.match(markup, /role="radio" aria-checked="false">Light</);
  assert.match(markup, /role="radio" aria-checked="false">Auto</);
  assert.match(menu(), /role="radio" aria-checked="true">Auto</, 'defaults to following the system');
});

test('there is no demo-reset action in the menu', () => {
  assert.doesNotMatch(menu(), /Reset demo data|Confirm demo reset/);
});

test('a closed menu renders only the trigger, with a status dot and no dangling reference', () => {
  const markup = menu({ open: false });
  assert.match(markup, /aria-label="Open account menu"/);
  assert.match(markup, /wc-acct-online/);
  assert.doesNotMatch(markup, /wc-account-menu/);
  assert.doesNotMatch(markup, /aria-controls=/);
  assert.equal(renderToStaticMarkup(React.createElement(AccountUI.ProfileMenu, { account: null, open: true })), '');
});

test('the role badge follows the account role', () => {
  assert.match(menu({ account: { ...account, role: 'moderator' } }), />Moderator<\/span>/);
});

test('settings opens on a labelled Profile tab with a read-only email and nothing to save yet', () => {
  const markup = renderToStaticMarkup(React.createElement(AccountUI.SettingsModal, { account, onClose: noop, onUpdateProfile: noop, onChangePassword: noop }));
  assert.match(markup, /aria-label="Settings and privacy"/);
  assert.match(markup, /role="tablist" aria-label="Settings sections"/);
  assert.match(markup, /role="tab" id="settings-tab-profile" aria-selected="true"[^>]*tabindex="0"/);
  assert.match(markup, /role="tab" id="settings-tab-password" aria-selected="false"[^>]*tabindex="-1"/);
  assert.match(markup, /role="tabpanel" aria-labelledby="settings-tab-profile"/);
  assert.match(markup, /<label for="settings-name">Display name<\/label>/);
  assert.match(markup, /Shown in the sidebar and in audit logs\./);
  const emailInput = markup.match(/<input[^>]*id="settings-email"[^>]*>/)?.[0] || '';
  assert.match(emailInput, /readonly=""/i);
  assert.match(emailInput, /aria-readonly="true"/);
  assert.match(emailInput, /value="admin@example.test"/);
  assert.match(markup, /<button type="submit" class="wc-acct-btn primary" disabled="">Save changes<\/button>/, 'Save waits for a change');
  assert.match(markup, /<button type="button" class="wc-acct-btn">Cancel<\/button>/);
});

test('help, display and logout dialogs share the same frame and an accessible close button', () => {
  const props = { onClose: noop, onCancel: noop, onConfirm: noop, onChange: noop, prefs: { theme: 'system', reduceMotion: false } };
  for (const [Component, label] of [[AccountUI.HelpModal, 'Help and support'], [AccountUI.DisplayModal, 'Display and accessibility'], [AccountUI.LogoutConfirmModal, 'Confirm logout']]) {
    const markup = renderToStaticMarkup(React.createElement(Component, props));
    assert.match(markup, new RegExp(`aria-label="${label}"`));
    assert.match(markup, /class="wc-acct-close"[^>]*aria-label="Close"|aria-label="Close"[^>]*class="wc-acct-close"/);
  }
  const display = renderToStaticMarkup(React.createElement(AccountUI.DisplayModal, { onClose: noop, onChange: noop, prefs: { theme: 'system', reduceMotion: true } }));
  assert.match(display, /role="switch" aria-checked="true" aria-labelledby="reduce-motion-label"/);
});

test('App keeps exporting the pieces other modules import from it', () => {
  assert.equal(typeof App.ThemeControl, 'function');
  assert.equal(typeof App.containDialogTab, 'function');
  assert.equal(App.ProfileMenu, AccountUI.ProfileMenu);
});

test('account styles cover the phone bottom sheet, dark mode and a sidebar that stacks over the page', () => {
  assert.match(accountCss, /@media \(max-width: 560px\)[\s\S]*border-radius: 28px 28px 0 0/);
  assert.match(accountCss, /@media \(max-width: 560px\)[\s\S]*align-items: end/);
  assert.match(accountCss, /\.wc-admin\.wc-dark \{/);
  assert.match(accountCss, /\.wc-admin \.wc-staff-sidebar \{ z-index: 40; \}/);
  assert.match(accountCss, /prefers-reduced-motion: no-preference/);
});
