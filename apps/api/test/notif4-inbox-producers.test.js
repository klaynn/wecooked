process.env.NODE_ENV = 'test';
process.env.PORT = '4040';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');

const communityService = require('../src/modules/community/community.service');
const communityRepository = require('../src/modules/community/community.repository');
const communityLikeRepository = require('../src/modules/community/community-like.repository');
const communityCommentRepository = require('../src/modules/community/community-comment.repository');
const notificationRepository = require('../src/modules/notifications/notification.repository');
const notificationService = require('../src/modules/notifications/notification.service');
const mealPlanRepository = require('../src/modules/meal-plan/meal-plan.repository');
const userRepository = require('../src/modules/users/user.repository');
const userService = require('../src/modules/users/user.service');
const auditService = require('../src/modules/audit/audit.service');

const AUTHOR = '507f1f77bcf86cd799439001';
const OTHER = '507f1f77bcf86cd799439003';
const POST = '507f1f77bcf86cd799439011';
const COMMENT = '507f1f77bcf86cd799439031';
const ENTRY = '507f1f77bcf86cd799439041';

function duplicateKeyError() {
  return Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
}

function mockPost(t) {
  t.mock.method(communityRepository, 'findById', async () => ({ _id: POST, authorId: AUTHOR }));
}

function mockLike(t) {
  mockPost(t);
  t.mock.method(communityLikeRepository, 'createLike', async () => ({}));
  t.mock.method(communityLikeRepository, 'countByPost', async () => 1);
}

function mockComment(t) {
  mockPost(t);
  t.mock.method(communityCommentRepository, 'createComment', async ({ postId, authorId, body }) => (
    { _id: COMMENT, postId, authorId, body }
  ));
  t.mock.method(communityCommentRepository, 'countByPostId', async () => 1);
  t.mock.method(userService, 'getPublicUsersByIds', async () => [{ id: OTHER, name: 'Other' }]);
  t.mock.method(auditService, 'insertV2', async () => null);
}

function captureEvents(t, impl) {
  const events = [];
  t.mock.method(notificationRepository, 'createEvent', async (data) => {
    events.push(data);
    if (impl) return impl(data);
    return { _id: 'n1', ...data };
  });
  return events;
}

test('a like by another user writes one communityLike inbox row for the post author', async (t) => {
  mockLike(t);
  const events = captureEvents(t);

  const result = await communityService.likePost(OTHER, POST);

  assert.deepEqual(result, { liked: true, likeCount: 1 });
  assert.equal(events.length, 1);
  assert.equal(String(events[0].recipientId), AUTHOR);
  assert.equal(events[0].type, 'communityLike');
  assert.equal(events[0].eventKey, `communityLike:${POST}:${OTHER}`);
  assert.deepEqual(events[0].content, { title: 'New like', body: 'Someone liked your post.' });
  assert.deepEqual(events[0].action, { kind: 'communityPost', postId: POST });
});

test('liking your own post never notifies you', async (t) => {
  mockLike(t);
  const events = captureEvents(t);

  await communityService.likePost(AUTHOR, POST);

  assert.equal(events.length, 0);
});

test('a repeated like or a duplicate event key is a quiet no-op and the like still succeeds', async (t) => {
  mockLike(t);
  captureEvents(t, () => { throw duplicateKeyError(); });

  const result = await communityService.likePost(OTHER, POST);

  assert.deepEqual(result, { liked: true, likeCount: 1 });
});

test('a producer failure never fails the like', async (t) => {
  mockLike(t);
  captureEvents(t, () => { throw new Error('mongo is down'); });

  const result = await communityService.likePost(OTHER, POST);

  assert.deepEqual(result, { liked: true, likeCount: 1 });
});

test('a comment by another user writes one communityComment row keyed by the comment', async (t) => {
  mockComment(t);
  const events = captureEvents(t);

  const result = await communityService.createComment(OTHER, POST, { body: 'Looks great' }, {});

  assert.equal(result.commentCount, 1);
  assert.equal(events.length, 1);
  assert.equal(String(events[0].recipientId), AUTHOR);
  assert.equal(events[0].type, 'communityComment');
  assert.equal(events[0].eventKey, `communityComment:${COMMENT}`);
  assert.deepEqual(events[0].content, { title: 'New comment', body: 'Someone commented on your post.' });
  assert.deepEqual(events[0].action, { kind: 'communityPost', postId: POST });
  assert.equal(JSON.stringify(events[0]).includes('Looks great'), false);
});

test('commenting on your own post never notifies you, and a producer failure never fails the comment', async (t) => {
  mockComment(t);
  const events = captureEvents(t);
  await communityService.createComment(AUTHOR, POST, { body: 'Thanks all' }, {});
  assert.equal(events.length, 0);

  t.mock.restoreAll();
  mockComment(t);
  captureEvents(t, () => { throw new Error('mongo is down'); });
  const result = await communityService.createComment(OTHER, POST, { body: 'Nice' }, {});
  assert.equal(result.commentCount, 1);
});

function dueEntry(overrides = {}) {
  return {
    _id: ENTRY,
    userId: AUTHOR,
    reminderRevision: 3,
    reminder: { localTime: '18:30', timeZone: 'Asia/Manila', fireAt: new Date('2026-10-22T10:30:00.000Z') },
    ...overrides,
  };
}

function mockInbox(t, { reminders = true, due = [dueEntry()] } = {}) {
  t.mock.method(userRepository, 'findById', async () => ({
    _id: AUTHOR, status: 'active', preferences: { notifications: { reminders } },
  }));
  const query = t.mock.method(mealPlanRepository, 'findDueReminders', async () => due);
  t.mock.method(notificationRepository, 'findPage', async () => []);
  t.mock.method(notificationRepository, 'countUnread', async () => 0);
  return query;
}

test('listing the inbox first materializes each due meal-plan reminder as a cookReminder row', async (t) => {
  const query = mockInbox(t);
  const events = captureEvents(t);

  await notificationService.listNotifications({ recipientId: AUTHOR, limit: 20 });

  assert.equal(query.mock.callCount(), 1);
  const { userId, from, to } = query.mock.calls[0].arguments[0];
  assert.equal(String(userId), AUTHOR);
  assert.equal(to.getTime() - from.getTime(), 24 * 60 * 60 * 1000);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'cookReminder');
  assert.equal(events[0].eventKey, `cookReminder:${ENTRY}:3`);
  assert.equal(events[0].createdAt.toISOString(), '2026-10-22T10:30:00.000Z');
  assert.deepEqual(events[0].content, { title: 'Meal plan reminder', body: 'You have a planned meal.' });
  assert.deepEqual(events[0].action, { kind: 'mealPlan', entryId: ENTRY });
});

test('nothing is materialized when Reminders is off, or on a later inbox page', async (t) => {
  const off = mockInbox(t, { reminders: false });
  const events = captureEvents(t);
  await notificationService.listNotifications({ recipientId: AUTHOR, limit: 20 });
  assert.equal(off.mock.callCount(), 0);
  assert.equal(events.length, 0);

  t.mock.restoreAll();
  const paged = mockInbox(t);
  const pagedEvents = captureEvents(t);
  const cursor = 'not-a-real-cursor';
  await assert.rejects(notificationService.listNotifications({ recipientId: AUTHOR, limit: 20, cursor }));
  assert.equal(paged.mock.callCount(), 0);
  assert.equal(pagedEvents.length, 0);
});

test('materialization is idempotent and never fails the inbox response', async (t) => {
  mockInbox(t, { due: [dueEntry(), dueEntry({ _id: '507f1f77bcf86cd799439042', reminderRevision: 1 })] });
  let calls = 0;
  captureEvents(t, () => {
    calls += 1;
    if (calls === 1) throw duplicateKeyError();
    throw new Error('mongo is down');
  });

  const page = await notificationService.listNotifications({ recipientId: AUTHOR, limit: 20 });

  assert.equal(calls, 2);
  assert.ok(page);
});
