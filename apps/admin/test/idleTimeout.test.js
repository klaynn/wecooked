import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_STORAGE_KEY, IDLE_LIMIT_MS, IDLE_WARNING_MS, KEEP_ALIVE_MS, createIdleMonitor, idleStatus,
} from '../src/idleTimeout.js';

const MIN = 60 * 1000;

function memoryStorage(seed = {}) {
  const data = { ...seed };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, data };
}

test('the portal limit matches the 30 minute server rule, with a 2 minute warning', () => {
  assert.equal(IDLE_LIMIT_MS, 30 * MIN);
  assert.equal(IDLE_WARNING_MS, 2 * MIN);
});

test('idleStatus moves from active to warning to expired', () => {
  const lastActivity = 1_000_000;
  assert.equal(idleStatus({ now: lastActivity + 10 * MIN, lastActivity }).phase, 'active');
  assert.equal(idleStatus({ now: lastActivity + 28 * MIN + 1, lastActivity }).phase, 'warning');
  assert.equal(idleStatus({ now: lastActivity + 30 * MIN, lastActivity }).phase, 'expired');
  assert.equal(idleStatus({ now: lastActivity + 29 * MIN, lastActivity }).remainingMs, 1 * MIN);
});

test('activity resets the countdown', () => {
  let t = 1_000_000;
  const monitor = createIdleMonitor({ now: () => t });
  t += 29 * MIN;
  assert.equal(monitor.check().phase, 'warning');
  monitor.markActivity();
  assert.equal(monitor.check().phase, 'active');
  t += 29 * MIN;
  assert.equal(monitor.check().phase, 'warning');
  t += 2 * MIN;
  assert.equal(monitor.check().phase, 'expired');
});

test('stay signed in resets the countdown and tells the server', () => {
  let t = 5_000_000; let pings = 0;
  const monitor = createIdleMonitor({ now: () => t, onKeepAlive: () => { pings += 1; } });
  t += 29 * MIN;
  monitor.stayActive();
  assert.equal(pings, 1);
  assert.equal(monitor.check().phase, 'active');
});

test('ordinary activity stamps the server at most every 5 minutes', () => {
  let t = 9_000_000; let pings = 0;
  const monitor = createIdleMonitor({ now: () => t, onKeepAlive: () => { pings += 1; } });
  for (let i = 0; i < 20; i += 1) { t += 10 * 1000; monitor.markActivity(); }
  assert.equal(pings, 0);
  t += KEEP_ALIVE_MS; monitor.markActivity();
  assert.equal(pings, 1);
  t += 10 * 1000; monitor.markActivity();
  assert.equal(pings, 1);
});

test('another tab that is active keeps this one signed in', () => {
  let t = 2_000_000;
  const storage = memoryStorage();
  const monitor = createIdleMonitor({ now: () => t, storage });
  t += 29 * MIN;
  assert.equal(monitor.check().phase, 'warning');
  storage.setItem(ACTIVITY_STORAGE_KEY, t - 1000);
  assert.equal(monitor.check().phase, 'active');
});

test('blocked storage does not break the monitor', () => {
  let t = 3_000_000;
  const storage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const monitor = createIdleMonitor({ now: () => t, storage });
  monitor.markActivity();
  t += 31 * MIN;
  assert.equal(monitor.check().phase, 'expired');
});
