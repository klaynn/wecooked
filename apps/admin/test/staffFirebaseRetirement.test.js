import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build, createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wecooked-staff-retirement-'));
const firebaseEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => key.startsWith('VITE_FIREBASE_')),
);
for (const key of Object.keys(firebaseEnv)) delete process.env[key];

// Expose existing private views only in the test transform, without changing
// production exports or replacing the actual auth module/startup import graph.
const server = await createServer({
  root: adminRoot,
  configLoader: 'runner',
  envFile: false,
  cacheDir,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
  plugins: [{
    name: 'staff-retirement-test-views',
    transform(source, id) {
      if (id.replaceAll('\\', '/') === path.join(adminRoot, 'src/App.jsx').replaceAll('\\', '/')) {
        return `${source}\nexport { SettingsModal, LogoutConfirmModal };\n`;
      }
      return null;
    },
  }],
});

test.after(async () => {
  await server.close();
  Object.assign(process.env, firebaseEnv);
  assert.equal(path.dirname(cacheDir), path.resolve(os.tmpdir()));
  assert.ok(path.basename(cacheDir).startsWith('wecooked-staff-retirement-'));
  fs.rmSync(cacheDir, { recursive: true, force: true });
});

let app;
test('actual App imports and renders its bootstrap with all Firebase configuration absent', async () => {
  assert.equal(Object.keys(process.env).some((key) => key.startsWith('VITE_FIREBASE_')), false);
  assert.equal(Object.keys(server.config.env).some((key) => key.startsWith('VITE_FIREBASE_')), false);
  app = await server.ssrLoadModule('/src/App.jsx');
  const previousWindow = globalThis.window;
  globalThis.window = { location: { hash: '' } };
  try {
    const markup = renderToStaticMarkup(React.createElement(app.default));
    assert.match(markup, /Loading Staff Portal/);
    assert.doesNotMatch(markup, /invalid-api-key|Something went wrong/);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('Settings retains backend name/password forms and removes legacy email operations', async () => {
  app ||= await server.ssrLoadModule('/src/App.jsx');
  const markup = renderToStaticMarkup(React.createElement(app.SettingsModal, {
    account: { name: 'Backend Admin', email: 'backend@wecooked.test' },
    onClose() {}, onUpdateProfile() {}, onChangePassword() {},
  }));
  assert.match(markup, /value="Backend Admin"/);
  assert.match(markup, /Save changes/);
  // Settings is tabbed: Profile renders first, the password form sits behind the Password tab.
  assert.match(markup, />Password</);
  const accountSource = fs.readFileSync(path.join(adminRoot, 'src/AccountUI.jsx'), 'utf8');
  assert.match(accountSource, /Current password/);
  assert.match(accountSource, /Update password/);
  assert.equal((markup.match(/<form\b/g) || []).length, 1);
  assert.doesNotMatch(markup, /Change email|Request email change|type="email"|Delete account|[Dd]eactivat|Firebase|legacy account/);
});

test('retired deletion cannot reappear through stale props and Admin logout still requires confirmation', async () => {
  app ||= await server.ssrLoadModule('/src/App.jsx');
  let deleteCalled = false;
  const markup = renderToStaticMarkup(React.createElement(app.ProfileMenu, {
    account: { name: 'Backend Admin', email: 'backend@wecooked.test' },
    role: 'admin', open: true, firebaseAccountAvailable: true,
    onDeleteAccount() { deleteCalled = true; },
    onToggle() {}, onClose() {}, onSignOut() {},
    onOpenSettings() {}, onOpenHelp() {}, onOpenDisplay() {},
  }));
  assert.match(markup, /Settings &amp; privacy/);
  assert.match(markup, /Log out/);
  assert.doesNotMatch(markup, /Delete admin|wc-account-delete/);
  assert.equal(deleteCalled, false);
  const confirm = renderToStaticMarkup(React.createElement(app.LogoutConfirmModal, {
    onCancel() {}, onConfirm() {},
  }));
  assert.match(confirm, /Log out\?/);
  assert.match(confirm, />Cancel<\/button>/);
  assert.match(confirm, />Log out<\/button>/);
});

test('Staff runtime dependency and env template no longer require Firebase Auth', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(adminRoot, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.resolve(adminRoot, '../../package-lock.json'), 'utf8'));
  assert.equal(manifest.dependencies.firebase, undefined);
  assert.equal(lock.packages['apps/admin'].dependencies.firebase, undefined);
  assert.deepEqual(lock.packages['apps/admin'].dependencies, manifest.dependencies);
  // CLI/hosting is a separate integration and deliberately stays installed.
  assert.ok(manifest.devDependencies['firebase-tools']);
  assert.doesNotMatch(fs.readFileSync(path.join(adminRoot, '.env.example'), 'utf8'), /VITE_FIREBASE_/);
  assert.equal(fs.existsSync(path.join(adminRoot, 'src/firebase.js')), false);
  assert.equal(fs.existsSync(path.join(adminRoot, 'src/auth.js')), false);
});

test('actual production entry graph builds without Firebase config or any Firebase runtime module', async () => {
  let moduleIds = [];
  const result = await build({
    root: adminRoot,
    configLoader: 'runner',
    envFile: false,
    cacheDir,
    logLevel: 'silent',
    build: { write: false },
    plugins: [{
      name: 'staff-retirement-module-graph',
      generateBundle() { moduleIds = [...this.getModuleIds()].map((id) => id.replaceAll('\\', '/')); },
    }],
  });
  assert.ok(result);
  assert.ok(moduleIds.some((id) => id.endsWith('/src/main.jsx')));
  assert.ok(moduleIds.some((id) => id.endsWith('/src/backendAuth.js')));
  assert.deepEqual(moduleIds.filter((id) => /(?:\/node_modules\/(?:@firebase\/|firebase\/)|\/src\/(?:firebase|auth)\.js(?:\?|$))/.test(id)), []);
});
