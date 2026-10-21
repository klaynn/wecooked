import { getAllowedNavigation, getSafeNavigation } from './portalPolicy.js';

// "9+" once the count no longer fits a small badge; null when there is nothing unread.
export function unreadBadge(count) {
  if (!Number.isInteger(count) || count <= 0) return null;
  return count > 9 ? '9+' : String(count);
}

// The workspace tab a notification opens for this role. A tab the role cannot open falls back to
// Recipes, never to an error.
export function notificationTab(notification, role) {
  const mode = role === 'admin' ? 'admin' : 'moderator';
  const action = notification?.action;
  const wanted = action?.kind === 'tab' ? action.tab
    : action?.kind === 'recipe' ? 'recipes'
      : action?.kind === 'communityPost' ? 'community'
        : null;
  if (wanted && getAllowedNavigation(mode).includes(wanted)) return wanted;
  return getSafeNavigation(mode, 'recipes');
}

export function relativeTime(value, now = Date.now()) {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return '';
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// "×3" suffix for rows that collect repeats of the same event.
export function repeatLabel(notification) {
  const count = Number(notification?.count);
  return Number.isInteger(count) && count > 1 ? `×${count}` : '';
}

// Marks one notification read in a list without touching the others.
export function withRead(list, id, readAt = new Date().toISOString()) {
  return list.map((item) => (item.id === id && !item.readAt ? { ...item, readAt } : item));
}
