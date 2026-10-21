const mongoose = require('mongoose');
const StaffNotification = require('./staff-notification.model');
const User = require('../users/user.model');
const { AppError } = require('../../shared/errors/app-error');

const LIST_LIMIT = 30;
const TITLE_MAX = 120;
const BODY_MAX = 500;

function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

function toPublic(row) {
  const action = row.action || { kind: 'none' };
  return {
    id: String(row._id),
    type: row.type,
    title: row.title,
    body: row.body,
    count: row.count ?? 1,
    action: action.kind === 'recipe' && action.recipeId ? { kind: 'recipe', recipeId: String(action.recipeId) }
      : action.kind === 'communityPost' && action.postId ? { kind: 'communityPost', postId: String(action.postId) }
        : action.kind === 'tab' && action.tab ? { kind: 'tab', tab: action.tab }
          : { kind: 'none' },
    createdAt: row.createdAt,
    readAt: row.readAt ?? null,
  };
}

// Overridable so tests (which have no database) can exercise the writers.
const state = { canWrite: () => mongoose.connection.readyState === 1 };

// Creates or refreshes one notification per recipient. A repeat of the same eventKey raises
// `count`, moves the row to the top and marks it unread again.
async function notify(recipientIds, { type, eventKey, title, body, action = { kind: 'none' } }) {
  const ids = [...new Set((recipientIds || []).filter(Boolean).map(String))];
  if (ids.length === 0) return 0;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + StaffNotification.RETENTION_MS);
  await Promise.all(ids.map((recipientId) => StaffNotification.findOneAndUpdate(
    { recipientId, eventKey },
    {
      $set: {
        type, title: clip(title, TITLE_MAX), body: clip(body, BODY_MAX), action, readAt: null, createdAt: now, expiresAt,
      },
      $inc: { count: 1 },
    },
    { upsert: true }
  )));
  return ids.length;
}

async function activeAdminIds() {
  const admins = await User.find({ role: 'admin', status: 'active', deactivatedAt: null }).select('_id').lean();
  return admins.map((admin) => admin._id);
}

// Notifications are a convenience on top of the action that caused them. They never block it and
// never throw: a failure is logged and the original operation carries on.
function fireAndForget(work) {
  if (!state.canWrite()) return Promise.resolve();
  return Promise.resolve()
    .then(work)
    .catch((error) => console.error('[staff-notifications] could not create notification', error?.message || error));
}

// `payload` is the notification, or a function returning it (or null to send nothing) so the
// lookups it needs also run off the request path.
async function resolvePayload(payload) {
  return typeof payload === 'function' ? payload() : payload;
}

function notifyAdmins(payload) {
  return fireAndForget(async () => {
    const resolved = await resolvePayload(payload);
    if (resolved) await notify(await activeAdminIds(), resolved);
  });
}

function notifyUser(userId, payload) {
  return fireAndForget(async () => {
    const resolved = await resolvePayload(payload);
    if (resolved) await notify([userId], resolved);
  });
}

async function list(recipientId, { limit = LIST_LIMIT } = {}) {
  const now = new Date();
  const [rows, unreadCount] = await Promise.all([
    StaffNotification.find({ recipientId, expiresAt: { $gt: now } }).sort({ createdAt: -1, _id: -1 }).limit(limit).lean(),
    StaffNotification.countDocuments({ recipientId, readAt: null, expiresAt: { $gt: now } }),
  ]);
  return { notifications: rows.map(toPublic), unreadCount };
}

async function markRead(recipientId, notificationId) {
  const row = await StaffNotification.findOneAndUpdate(
    { _id: notificationId, recipientId },
    { $set: { readAt: new Date() } },
    { new: true }
  ).lean();
  if (!row) throw new AppError('Notification not found.', { statusCode: 404, code: 'NOTIFICATION_NOT_FOUND' });
  return { notification: toPublic(row), unreadCount: await StaffNotification.countDocuments({ recipientId, readAt: null }) };
}

async function markAllRead(recipientId) {
  await StaffNotification.updateMany({ recipientId, readAt: null }, { $set: { readAt: new Date() } });
  return { unreadCount: 0 };
}

module.exports = {
  state, clip, toPublic, notify, notifyAdmins, notifyUser, list, markRead, markAllRead, LIST_LIMIT,
};
