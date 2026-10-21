// Moderator and admin sessions end on the server after 30 minutes without a request.
// A person who is only reading a screen makes no requests, so the app tracks touches,
// pings the server while they are active, and warns two minutes before the limit.

export const STAFF_IDLE_LIMIT_MS = 30 * 60 * 1000;
export const STAFF_IDLE_WARNING_MS = 2 * 60 * 1000;
// Real activity stamps the server session at most this often.
export const STAFF_KEEP_ALIVE_MS = 5 * 60 * 1000;

export function idlePhase({ now, lastActivity, idleMs = STAFF_IDLE_LIMIT_MS, warningMs = STAFF_IDLE_WARNING_MS }) {
  const remainingMs = idleMs - (now - lastActivity);
  if (remainingMs <= 0) return { phase: 'expired', remainingMs: 0 };
  if (remainingMs <= warningMs) return { phase: 'warning', remainingMs };
  return { phase: 'active', remainingMs };
}

export function createStaffIdleMonitor({ now = () => Date.now(), onKeepAlive = () => {} } = {}) {
  let lastActivity = now();
  let lastKeepAlive = lastActivity;

  function markActivity() {
    const current = now();
    lastActivity = current;
    if (current - lastKeepAlive >= STAFF_KEEP_ALIVE_MS) {
      lastKeepAlive = current;
      onKeepAlive();
    }
  }

  // A fresh sign-in (or a restored session) starts the clock from now.
  function reset() {
    lastActivity = now();
    lastKeepAlive = lastActivity;
  }

  function check() {
    return idlePhase({ now: now(), lastActivity });
  }

  // Lets the guard decide where keep-alive pings go without rebuilding the monitor.
  function setKeepAlive(handler) {
    onKeepAlive = typeof handler === 'function' ? handler : () => {};
  }

  return { markActivity, reset, check, setKeepAlive };
}

// One shared monitor: App.js feeds it touches, the guard reads it.
export const staffActivity = createStaffIdleMonitor();
