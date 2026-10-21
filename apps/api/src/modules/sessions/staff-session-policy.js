const { loadEnv } = require('../../config/env');

const STAFF_ROLES = new Set(['moderator', 'admin']);
const TOUCH_INTERVAL_MS = 60 * 1000;

function asTime(value) {
  const time = value instanceof Date ? value.getTime() : Number.NaN;
  return Number.isFinite(time) ? time : null;
}

/**
 * Staff (moderator/admin) sessions are shorter-lived than member sessions:
 * they end after STAFF_SESSION_IDLE_MINUTES without a request, and after
 * STAFF_SESSION_MAX_HOURS from sign-in however active. Members are unaffected.
 *
 * Returns 'ok' | 'idle' | 'expired'. A session without the timestamps needed
 * to decide is treated as ok (the normal expiry still applies).
 */
function evaluateStaffSession({ role, session, now = new Date() }) {
  if (!STAFF_ROLES.has(role) || !session) return 'ok';
  const { staffSessionIdleMinutes, staffSessionMaxHours } = loadEnv();
  const current = now.getTime();

  const startedAt = asTime(session.primaryAuthenticatedAt) ?? asTime(session.createdAt);
  if (startedAt !== null && current - startedAt > staffSessionMaxHours * 3600 * 1000) return 'expired';

  const lastActive = asTime(session.lastUsedAt) ?? asTime(session.createdAt);
  if (lastActive !== null && current - lastActive > staffSessionIdleMinutes * 60 * 1000) return 'idle';
  return 'ok';
}

function shouldTouch(session, now = new Date()) {
  const created = asTime(session?.createdAt);
  if (created === null) return false; // incomplete record (tests/mocks): never write
  const last = asTime(session.lastUsedAt) ?? created;
  return now.getTime() - last >= TOUCH_INTERVAL_MS;
}

module.exports = { STAFF_ROLES, TOUCH_INTERVAL_MS, evaluateStaffSession, shouldTouch };
