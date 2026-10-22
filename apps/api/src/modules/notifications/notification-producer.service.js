const notificationRepository = require('./notification.repository');
const mealPlanRepository = require('../meal-plan/meal-plan.repository');
const userRepository = require('../users/user.repository');

const DUE_WINDOW_MS = 24 * 60 * 60 * 1000;
const DUE_BATCH_LIMIT = 50;
const DUPLICATE_KEY_ERROR_CODE = 11000;

// Inbox rows for NOTIF4 events. Every producer is best effort: the originating
// request (a like, a comment, loading the inbox) must never fail or slow down because a
// row could not be written, and the unique (recipientId, eventKey) index makes every
// write idempotent. Failures are logged by error code only, never with user content.
async function writeOnce(data) {
  try {
    await notificationRepository.createEvent(data);
    return true;
  } catch (error) {
    if (error?.code !== DUPLICATE_KEY_ERROR_CODE) {
      console.warn('[notification-producer] write skipped', data.type, error?.name, error?.code);
    }
    return false;
  }
}

function notifyCommunityLike({ postId, postAuthorId, likerId }) {
  if (String(postAuthorId) === String(likerId)) return Promise.resolve(false);
  return writeOnce({
    recipientId: postAuthorId,
    type: 'communityLike',
    eventKey: `communityLike:${String(postId)}:${String(likerId)}`,
    content: { title: 'New like', body: 'Someone liked your post.' },
    action: { kind: 'communityPost', postId },
  });
}

function notifyCommunityComment({ postId, postAuthorId, commentId, commenterId }) {
  if (String(postAuthorId) === String(commenterId)) return Promise.resolve(false);
  return writeOnce({
    recipientId: postAuthorId,
    type: 'communityComment',
    eventKey: `communityComment:${String(commentId)}`,
    content: { title: 'New comment', body: 'Someone commented on your post.' },
    action: { kind: 'communityPost', postId },
  });
}

// Turns this user's meal-plan reminders that came due in the last 24 hours into inbox
// rows. The server already stores every reminder's exact fireAt, so nothing depends on
// the phone. Keyed by entry + reminder revision, so an edited reminder is a new event
// and a repeated call is a no-op. Skipped entirely while Reminders is off.
async function materializeDueReminders(recipientId, now = new Date()) {
  try {
    const user = await userRepository.findById(recipientId);
    if (user?.preferences?.notifications?.reminders !== true) return 0;
    const due = await mealPlanRepository.findDueReminders({
      userId: recipientId,
      from: new Date(now.getTime() - DUE_WINDOW_MS),
      to: now,
      limit: DUE_BATCH_LIMIT,
    });
    let written = 0;
    for (const entry of due) {
      const fireAt = new Date(entry.reminder.fireAt);
      if (await writeOnce({
        recipientId,
        type: 'cookReminder',
        eventKey: `cookReminder:${String(entry._id)}:${entry.reminderRevision ?? 0}`,
        content: { title: 'Meal plan reminder', body: 'You have a planned meal.' },
        action: { kind: 'mealPlan', entryId: entry._id },
        createdAt: fireAt,
      })) written += 1;
    }
    return written;
  } catch (error) {
    console.warn('[notification-producer] reminder materialization skipped', error?.name, error?.code);
    return 0;
  }
}

module.exports = { notifyCommunityLike, notifyCommunityComment, materializeDueReminders };
