import {
  STAFF_IDLE_LIMIT_MS, STAFF_IDLE_WARNING_MS, STAFF_KEEP_ALIVE_MS, createStaffIdleMonitor, idlePhase,
} from '../src/session/staffIdleMonitor';

const MIN = 60 * 1000;

it('uses the same 30 minute limit as the server, with a 2 minute warning', () => {
  expect(STAFF_IDLE_LIMIT_MS).toBe(30 * MIN);
  expect(STAFF_IDLE_WARNING_MS).toBe(2 * MIN);
});

it('moves from active to warning to expired', () => {
  const last = 1_000_000;
  expect(idlePhase({ now: last + 10 * MIN, lastActivity: last }).phase).toBe('active');
  expect(idlePhase({ now: last + 28 * MIN + 1, lastActivity: last }).phase).toBe('warning');
  expect(idlePhase({ now: last + 30 * MIN, lastActivity: last }).phase).toBe('expired');
});

it('a touch resets the countdown', () => {
  let t = 5_000_000;
  const monitor = createStaffIdleMonitor({ now: () => t });
  t += 29 * MIN;
  expect(monitor.check().phase).toBe('warning');
  monitor.markActivity();
  expect(monitor.check().phase).toBe('active');
  t += 29 * MIN;
  expect(monitor.check().phase).toBe('warning');
  t += 2 * MIN;
  expect(monitor.check().phase).toBe('expired');
});

it('pings the server at most every 5 minutes while the person is touching the app', () => {
  let t = 9_000_000; const ping = jest.fn();
  const monitor = createStaffIdleMonitor({ now: () => t, onKeepAlive: ping });
  for (let i = 0; i < 20; i += 1) { t += 10 * 1000; monitor.markActivity(); }
  expect(ping).not.toHaveBeenCalled();
  t += STAFF_KEEP_ALIVE_MS; monitor.markActivity();
  expect(ping).toHaveBeenCalledTimes(1);
  t += 10 * 1000; monitor.markActivity();
  expect(ping).toHaveBeenCalledTimes(1);
});

it('reset starts the clock again and the keep-alive handler can be swapped', () => {
  let t = 2_000_000; const first = jest.fn(); const second = jest.fn();
  const monitor = createStaffIdleMonitor({ now: () => t, onKeepAlive: first });
  t += 31 * MIN;
  expect(monitor.check().phase).toBe('expired');
  monitor.reset();
  expect(monitor.check().phase).toBe('active');
  monitor.setKeepAlive(second);
  t += STAFF_KEEP_ALIVE_MS; monitor.markActivity();
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
});

describe('staff sign-out notice', () => {
  const fs = require('fs');
  const path = require('path');
  const auth = fs.readFileSync(path.join(__dirname, '..', 'src', 'context', 'AuthContext.js'), 'utf8');

  it('has a login-screen message that explains the 30 minute rule', () => {
    expect(auth).toMatch(/staff_idle: '[^']*30 minutes of inactivity[^']*'/);
  });

  it('posts it only when the account that lost its session was a moderator or admin', () => {
    expect(auth).toMatch(/const wasStaff = userRoleRef\.current === 'moderator' \|\| userRoleRef\.current === 'admin';/);
    expect(auth).toMatch(/if \(wasStaff\) postNotice\('staff_idle'\);/);
  });

  it('the app feeds touches to the monitor and mounts the guard inside the toast provider', () => {
    const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
    expect(app).toMatch(/onTouchStart=\{staffActivity\.markActivity\}/);
    expect(app.indexOf('<StaffIdleGuard />')).toBeGreaterThan(app.indexOf('<ToastProvider>'));
    expect(app.indexOf('<StaffIdleGuard />')).toBeLessThan(app.indexOf('</ToastProvider>'));
  });
});
