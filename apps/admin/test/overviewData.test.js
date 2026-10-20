import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root: adminRoot, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});
const { loadOverviewCounts, loadLatestSubstitutions } = await server.ssrLoadModule('/src/overviewData.js');
test.after(async () => { await server.close(); });

test('Overview counts use the server pagination total, never the page length', async () => {
  const calls = [];
  const counts = await loadOverviewCounts({
    ingredients: async (params) => { calls.push(['ingredients', params]); return { ingredients: [{}], pagination: { total: 58 } }; },
    substitutions: async (params) => { calls.push(['substitutions', params]); return { substitutions: [{}], pagination: { total: 21 } }; },
    users: async (params) => { calls.push(['users', params]); return { users: [{}], pagination: { total: 117 } }; },
  });
  assert.deepEqual(counts, { ingredients: 58, substitutions: 21, users: 117 });
  assert.deepEqual(calls, [
    ['ingredients', { limit: 1 }],
    ['substitutions', { status: 'active', limit: 1 }],
    ['users', { limit: 1 }],
  ]);
});

test('Overview counts fail independently to null and never fabricate zero', async () => {
  const counts = await loadOverviewCounts({
    ingredients: async () => { throw new Error('boom'); },
    substitutions: async () => ({ substitutions: [], pagination: null }),
    users: async () => ({ users: [], pagination: { total: 0 } }),
  });
  assert.deepEqual(counts, { ingredients: null, substitutions: null, users: 0 });

  for (const total of [-1, 1.5, '4', NaN, undefined]) {
    const invalid = await loadOverviewCounts({
      ingredients: async () => ({ pagination: { total } }),
      substitutions: async () => ({ pagination: { total } }),
      users: async () => ({ pagination: { total } }),
    });
    assert.deepEqual(invalid, { ingredients: null, substitutions: null, users: null });
  }
});

test('Latest substitutions request only the newest active swaps and report failure distinctly', async () => {
  let received;
  const ready = await loadLatestSubstitutions(async (params) => {
    received = params;
    return { substitutions: [{ id: 's1' }], pagination: null };
  });
  assert.deepEqual(received, { status: 'active', sort: 'newest', page: 1, limit: 5 });
  assert.deepEqual(ready, { status: 'ready', items: [{ id: 's1' }] });

  assert.deepEqual(await loadLatestSubstitutions(async () => ({ substitutions: [] })), { status: 'ready', items: [] });
  assert.deepEqual(await loadLatestSubstitutions(async () => { throw new Error('nope'); }), { status: 'error', items: [] });
});
