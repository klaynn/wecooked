// Presentation helpers for the application review panel.

const DAY_MS = 24 * 60 * 60 * 1000;

// Plain-language account age shown beside an application. Informational only:
// it never blocks an application, it just helps the reviewer judge it.
export function describeAccountAge(createdAt, now = new Date()) {
  const created = new Date(createdAt);
  const current = now instanceof Date ? now : new Date(now);
  if (!createdAt || Number.isNaN(created.getTime()) || Number.isNaN(current.getTime())) {
    return 'Account age unknown';
  }
  const days = Math.floor((current.getTime() - created.getTime()) / DAY_MS);
  if (days < 1) return 'Created today';
  if (days === 1) return 'Created 1 day ago';
  if (days < 60) return `Created ${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 24) return `Created ${months} months ago`;
  return `Created ${Math.floor(days / 365)} years ago`;
}
