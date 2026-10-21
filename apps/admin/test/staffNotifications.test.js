import test from 'node:test';
import assert from 'node:assert/strict';
import { notificationTab, relativeTime, repeatLabel, unreadBadge, withRead } from '../src/staffNotifications.js';

test('the badge hides at zero and caps at 9+', () => {
  assert.equal(unreadBadge(0), null);
  assert.equal(unreadBadge(undefined), null);
  assert.equal(unreadBadge(3), '3');
  assert.equal(unreadBadge(10), '9+');
});

test('a notification opens a tab the role can actually use', () => {
  const tab = (name) => ({ action: { kind: 'tab', tab: name } });
  assert.equal(notificationTab(tab('community'), 'admin'), 'community');
  assert.equal(notificationTab(tab('staff'), 'admin'), 'staff');
  assert.equal(notificationTab(tab('community'), 'moderator'), 'recipes');
  assert.equal(notificationTab({ action: { kind: 'recipe', recipeId: 'r1' } }, 'moderator'), 'recipes');
  assert.equal(notificationTab({ action: { kind: 'communityPost', postId: 'p1' } }, 'admin'), 'community');
  assert.equal(notificationTab({ action: { kind: 'none' } }, 'moderator'), 'recipes');
  assert.equal(notificationTab(null, 'admin'), 'recipes');
});

test('times read naturally and repeats show a count', () => {
  const now = Date.parse('2026-10-21T12:00:00Z');
  assert.equal(relativeTime('2026-10-21T11:59:40Z', now), 'just now');
  assert.equal(relativeTime('2026-10-21T11:15:00Z', now), '45m ago');
  assert.equal(relativeTime('2026-10-21T07:00:00Z', now), '5h ago');
  assert.equal(relativeTime('2026-10-19T12:00:00Z', now), '2d ago');
  assert.equal(relativeTime('nope', now), '');
  assert.equal(repeatLabel({ count: 3 }), '×3');
  assert.equal(repeatLabel({ count: 1 }), '');
});

test('marking one notification read leaves the rest alone', () => {
  const list = [{ id: 'a', readAt: null }, { id: 'b', readAt: null }];
  const next = withRead(list, 'a', 'T');
  assert.deepEqual(next, [{ id: 'a', readAt: 'T' }, { id: 'b', readAt: null }]);
  assert.equal(list[0].readAt, null);
});
