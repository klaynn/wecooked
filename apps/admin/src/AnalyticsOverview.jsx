import { getAnalyticsOverview } from './analyticsApi.js';

const PERIODS = [7, 30, 90];
const BUCKET_KEYS = ['localDate', 'fromUtc', 'toUtc', 'accountsRegistered', 'postsCreated'];

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function validIso(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.hasOwn(value, key));
}

const manilaParts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function localParts(instant) {
  return Object.fromEntries(manilaParts.formatToParts(new Date(instant))
    .filter(({ type }) => type !== 'literal').map(({ type, value }) => [type, value]));
}

function nextLocalDate(date) {
  const next = new Date(date + 'T00:00:00.000Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

function sumCounts(buckets, field) {
  return buckets.reduce((total, bucket) => total + bucket[field], 0);
}

export function selectedDailyBuckets(data, days) {
  return PERIODS.includes(days) ? data.daily.buckets.slice(-days) : [];
}

export function validOverview(data) {
  if (!exactKeys(data, [
    'periodEndUtc', 'generatedAtUtc', 'timeZone', 'accounts', 'communityPosts', 'periods', 'daily',
  ]) || data.timeZone !== 'Asia/Manila'
    || !validIso(data.periodEndUtc) || !validIso(data.generatedAtUtc)) return false;

  const a = data.accounts;
  const p = data.periods;
  if (!exactKeys(a, ['total', 'byRole', 'byStatus', 'eligibleActive'])
    || !exactKeys(a.byRole, ['user', 'moderator', 'admin'])
    || !exactKeys(a.byStatus, ['active', 'suspended'])
    || !exactKeys(data.communityPosts, ['retainedTotal'])
    || !exactKeys(p, ['days7', 'days30', 'days90'])
    || !exactKeys(data.daily, ['buckets'])) return false;

  const snapshot = [a.total, a.byRole.user, a.byRole.moderator, a.byRole.admin,
    a.byStatus.active, a.byStatus.suspended, a.eligibleActive,
    data.communityPosts.retainedTotal];
  if (!snapshot.every(validCount)
    || a.total !== a.byRole.user + a.byRole.moderator + a.byRole.admin
    || a.total !== a.byStatus.active + a.byStatus.suspended
    || a.eligibleActive > a.byStatus.active) return false;

  const buckets = data.daily.buckets;
  if (!Array.isArray(buckets) || buckets.length !== 90) return false;
  for (let index = 0; index < buckets.length; index += 1) {
    const bucket = buckets[index];
    if (!exactKeys(bucket, BUCKET_KEYS)
      || !/^\d{4}-\d{2}-\d{2}$/.test(bucket.localDate)
      || !validIso(bucket.fromUtc) || !validIso(bucket.toUtc)
      || !validCount(bucket.accountsRegistered) || !validCount(bucket.postsCreated)) return false;
    const parts = localParts(bucket.fromUtc);
    if ([parts.year, parts.month, parts.day].join('-') !== bucket.localDate
      || parts.hour !== '00' || parts.minute !== '00' || parts.second !== '00'
      || new Date(bucket.fromUtc).getUTCMilliseconds() !== 0) return false;
    if (index > 0 && (buckets[index - 1].toUtc !== bucket.fromUtc
      || nextLocalDate(buckets[index - 1].localDate) !== bucket.localDate)) return false;
    if (index < 89 && Date.parse(bucket.fromUtc) >= Date.parse(bucket.toUtc)) return false;
    if (index === 89 && (bucket.toUtc !== data.periodEndUtc
      || Date.parse(bucket.fromUtc) > Date.parse(bucket.toUtc))) return false;
    if (index === 89 && bucket.fromUtc === bucket.toUtc
      && (bucket.accountsRegistered !== 0 || bucket.postsCreated !== 0)) return false;
  }
  const endParts = localParts(data.periodEndUtc);
  if ([endParts.year, endParts.month, endParts.day].join('-') !== buckets[89].localDate) return false;

  return PERIODS.every((days) => {
    const period = p['days' + days];
    const selected = buckets.slice(-days);
    const registrations = sumCounts(selected, 'accountsRegistered');
    const posts = sumCounts(selected, 'postsCreated');
    return exactKeys(period, ['fromUtc', 'toUtc', 'accountsRegistered', 'postsCreated'])
      && period.fromUtc === selected[0].fromUtc
      && period.toUtc === data.periodEndUtc
      && validCount(period.accountsRegistered) && validCount(period.postsCreated)
      && validCount(registrations) && validCount(posts)
      && period.accountsRegistered === registrations && period.postsCreated === posts;
  });
}

export async function loadAnalyticsOverview(request = getAnalyticsOverview) {
  try {
    const data = await request();
    return validOverview(data) ? { status: 'ready', data } : { status: 'error', data: null };
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) return { status: 'denied', data: null };
    if (error?.status === 422 && error?.code === 'ANALYTICS_UNSUPPORTED') {
      return { status: 'unsupported', data: null };
    }
    return { status: 'error', data: null };
  }
}
