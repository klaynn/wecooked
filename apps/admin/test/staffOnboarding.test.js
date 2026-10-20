import test from 'node:test';
import assert from 'node:assert/strict';
import { retryModeratorApplication } from '../src/staffOnboarding.js';

test('retry submits with the current session and never invokes registration', async () => {
  const calls = [];
  const state = await retryModeratorApplication({
    apply: async () => calls.push('apply'),
    refresh: async () => { calls.push('refresh'); return { mode: 'pending' }; },
  });
  assert.deepEqual(calls, ['apply', 'refresh']);
  assert.deepEqual(state, { mode: 'pending' });
});

test('failed retry does not refresh or pretend the application succeeded', async () => {
  const failure = new Error('cooldown');
  let refreshes = 0;
  await assert.rejects(
    () => retryModeratorApplication({
      apply: async () => { throw failure; },
      refresh: async () => { refreshes += 1; },
    }),
    (error) => error === failure
  );
  assert.equal(refreshes, 0);
});
