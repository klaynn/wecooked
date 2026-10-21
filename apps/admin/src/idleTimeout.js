// Inactivity timeout for the staff portal. The server is the authority (staff
// sessions end after 30 idle minutes); this gives people a warning first and
// signs the tab out cleanly instead of letting the next click fail.

export const IDLE_LIMIT_MS = 30 * 60 * 1000;
export const IDLE_WARNING_MS = 2 * 60 * 1000;
// Real activity also stamps the server session, at most this often.
export const KEEP_ALIVE_MS = 5 * 60 * 1000;
// Tabs share "last activity" through localStorage so a busy tab keeps the others alive.
export const ACTIVITY_STORAGE_KEY = 'wecooked.admin.lastActivity';
const STORAGE_WRITE_MS = 5 * 1000;

export function idleStatus({ now, lastActivity, idleMs = IDLE_LIMIT_MS, warningMs = IDLE_WARNING_MS }) {
  const remainingMs = idleMs - (now - lastActivity);
  if (remainingMs <= 0) return { phase: 'expired', remainingMs: 0 };
  if (remainingMs <= warningMs) return { phase: 'warning', remainingMs };
  return { phase: 'active', remainingMs };
}

function readStored(storage) {
  try {
    const value = Number(storage?.getItem(ACTIVITY_STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function writeStored(storage, value) {
  try {
    storage?.setItem(ACTIVITY_STORAGE_KEY, String(value));
  } catch {
    // Private mode or blocked storage: this tab simply tracks itself.
  }
}

/**
 * Tracks activity and reports the phase on every check(). Pure of timers and
 * the DOM so it can be tested: the caller supplies the clock and storage.
 */
export function createIdleMonitor({ now = () => Date.now(), storage = null, onKeepAlive = () => {} } = {}) {
  let lastActivity = now();
  let lastWrite = 0;
  let lastKeepAlive = lastActivity;

  function markActivity() {
    const current = now();
    lastActivity = current;
    if (current - lastWrite >= STORAGE_WRITE_MS) {
      lastWrite = current;
      writeStored(storage, current);
    }
    if (current - lastKeepAlive >= KEEP_ALIVE_MS) {
      lastKeepAlive = current;
      onKeepAlive();
    }
  }

  // Explicit "Stay signed in": always counts, always tells the server.
  function stayActive() {
    const current = now();
    lastActivity = current;
    lastWrite = current;
    lastKeepAlive = current;
    writeStored(storage, current);
    onKeepAlive();
  }

  function check() {
    const shared = readStored(storage);
    if (shared > lastActivity) lastActivity = shared;
    return idleStatus({ now: now(), lastActivity });
  }

  return { markActivity, stayActive, check };
}
