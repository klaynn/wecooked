// Browser UX exclusion only. This flag is not a request identity, journal or
// server idempotency guarantee. There is deliberately no reset/unlock action.
export const ADMIN_MUTATION_HOLD_KEY = 'wecooked.admin.s1-mutation-hold.v1';
export const ADMIN_MUTATION_LOCK = 'wecooked.admin.s1-mutation';

export function adminMutationSafetyMessage(state) {
  if (state === 'ready') return '';
  if (state === 'pending') return 'An administrative change is pending. Other status and staff changes are paused.';
  if (state === 'unavailable') return 'Administrative changes are disabled because browser safety checks are unavailable. No new change was sent. Contact the security/on-call operator.';
  if (state === 'result-held') return 'A definitive response was received, but browser safety state could not be cleared. Further administrative changes are disabled. Contact the security/on-call operator.';
  return 'An earlier administrative change may have completed. Its outcome cannot be established here. Do not submit it again. Contact the security/on-call operator. Refreshing current state does not resolve it.';
}

export class AdminMutationSafetyError extends Error {
  constructor(state) {
    super(adminMutationSafetyMessage(state));
    this.name = 'AdminMutationSafetyError';
  }
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const sameId = (value, expected) => validId(value) && value.toLowerCase() === expected;

// Classify the URL that fetch will actually use, including case-insensitive
// Express routes, encoded IDs, trailing slash, query and fragment handling.
export function identifyAdminMutation(url, method, baseUrl) {
  const verb = String(method).toUpperCase();
  if (verb !== 'PATCH' && verb !== 'POST') return null;
  const base = new URL(baseUrl, 'http://localhost');
  const target = new URL(url, base);
  const prefix = base.pathname.replace(/\/+$/, '').toLowerCase();
  let path;
  try { path = decodeURIComponent(target.pathname).replace(/\/+$/, '').toLowerCase(); }
  catch { throw new AdminMutationSafetyError('unavailable'); }
  if (target.origin !== base.origin || !path.startsWith(`${prefix}/`)) return null;
  path = path.slice(prefix.length);
  const collapsed = path.replace(/\/+/g, '/');
  if (collapsed !== path && ((verb === 'PATCH' && collapsed.startsWith('/users/'))
    || (verb === 'POST' && /^\/staff\/(moderator-applications|moderators)\//.test(collapsed)))) {
    throw new AdminMutationSafetyError('unavailable');
  }
  let match;
  if (verb === 'PATCH' && (match = /^\/users\/([^/]+)$/.exec(path))) {
    if (match[1] === 'me') return null;
    if (!validId(match[1])) {
      throw new AdminMutationSafetyError('unavailable');
    }
    return { operation: 'status', id: match[1] };
  }
  if (verb === 'POST' && (match = /^\/staff\/moderator-applications\/([^/]+)\/(approve|reject)$/.exec(path))) {
    if (!validId(match[1])) throw new AdminMutationSafetyError('unavailable');
    return { operation: match[2], id: match[1] };
  }
  if (verb === 'POST' && (match = /^\/staff\/moderators\/([^/]+)\/demote$/.exec(path))) {
    if (!validId(match[1])) throw new AdminMutationSafetyError('unavailable');
    return { operation: 'demote', id: match[1] };
  }
  // Refuse ambiguous forms near a covered route rather than dispatch unguarded.
  if ((verb === 'PATCH' && path.startsWith('/users/'))
    || (verb === 'POST' && /^\/staff\/(moderator-applications|moderators)\//.test(path))) {
    throw new AdminMutationSafetyError('unavailable');
  }
  return null;
}

const COMMON_REJECTIONS = {
  400: ['VALIDATION_ERROR', 'REQUEST_BODY_INVALID'],
  401: ['AUTH_TOKEN_MISSING', 'AUTH_TOKEN_INVALID', 'AUTH_SESSION_INVALID'],
  403: ['FORBIDDEN', 'CORS_NOT_ALLOWED'],
  413: ['REQUEST_BODY_TOO_LARGE'],
  429: ['RATE_LIMIT_EXCEEDED'],
  503: ['AUDIT_WRITE_UNAVAILABLE'],
};
const OPERATION_REJECTIONS = {
  status: { 403: ['ADMIN_CANNOT_MODIFY_SELF'], 404: ['USER_NOT_FOUND'], 409: ['USER_STATUS_UPDATE_CONFLICT'] },
  approve: { 404: ['MODERATOR_APPLICATION_NOT_FOUND'], 409: ['MODERATOR_APPLICATION_NOT_PENDING',
    'MODERATOR_APPLICATION_NOT_ELIGIBLE', 'MODERATOR_APPLICATION_EMAIL_UNVERIFIED', 'MODERATOR_APPLICATION_PASSWORD_REQUIRED'] },
  reject: { 404: ['MODERATOR_APPLICATION_NOT_FOUND'], 409: ['MODERATOR_APPLICATION_NOT_PENDING'] },
  demote: { 409: ['MODERATOR_TARGET_INVALID'] },
};

// Only apiClient's actual response path calls this. Thrown/forged ApiErrors are
// never used as evidence by the hold manager, regardless of their status/code.
export function classifyAdminMutationResponse(descriptor, status, payload) {
  if (!object(payload)) return { definitive: false };
  if (payload.success === false && !Object.hasOwn(payload, 'data') && object(payload.error)) {
    const error = payload.error;
    if (typeof error.code !== 'string' || typeof error.message !== 'string' || !error.message.trim()
      || (error.details !== undefined && !Array.isArray(error.details))) return { definitive: false };
    const codes = [...(COMMON_REJECTIONS[status] || []),
      ...(OPERATION_REJECTIONS[descriptor.operation]?.[status] || [])];
    if (codes.includes(error.code)) return { definitive: true, rejection: error };
    return { definitive: false };
  }
  if (status !== 200 || payload.success !== true || Object.hasOwn(payload, 'error')
    || !object(payload.data)) return { definitive: false };
  const { user, application } = payload.data;
  const applicationMatches = object(application) && sameId(application.id, descriptor.id);
  let valid = false;
  if (descriptor.operation === 'status') {
    valid = object(user) && sameId(user.id, descriptor.id) && user.status === descriptor.status
      && ['user', 'moderator', 'admin'].includes(user.role);
  } else if (descriptor.operation === 'approve') {
    valid = applicationMatches && application.status === 'approved'
      && object(user) && validId(user.id) && user.role === 'moderator' && user.status === 'active';
  } else if (descriptor.operation === 'reject') {
    valid = applicationMatches && application.status === 'rejected';
  } else if (descriptor.operation === 'demote') {
    valid = object(user) && sameId(user.id, descriptor.id) && user.role === 'user'
      && ['active', 'suspended'].includes(user.status);
  }
  return valid ? { definitive: true, data: payload.data } : { definitive: false };
}

export function createAdminMutationSafety(environment = () => typeof window === 'undefined' ? null : window) {
  let inFlight = false;
  let unresolved = false;
  let resultHeld = false;
  const listeners = new Set();
  const notify = () => {
    for (const listener of listeners) {
      try { listener(); } catch { /* A UI observer cannot change an outcome. */ }
    }
  };
  function facilities() {
    const browser = environment();
    if (!browser?.isSecureContext || typeof browser.navigator?.locks?.request !== 'function') throw Error();
    const storage = browser.localStorage;
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
      || typeof storage.removeItem !== 'function') throw Error();
    return { browser, storage, locks: browser.navigator.locks };
  }
  function getSnapshot() {
    if (inFlight) return 'pending';
    if (unresolved) return 'unresolved';
    if (resultHeld) return 'result-held';
    try {
      const value = facilities().storage.getItem(ADMIN_MUTATION_HOLD_KEY);
      return value === null ? 'ready' : value === 'pending' ? 'held' : 'unavailable';
    } catch { return 'unavailable'; }
  }
  function subscribe(listener) {
    listeners.add(listener);
    let browser;
    try { browser = environment(); } catch { /* SSR/denied environment. */ }
    const refresh = () => listener();
    const events = ['storage', 'pageshow', 'focus'];
    for (const event of events) browser?.addEventListener?.(event, refresh);
    browser?.document?.addEventListener?.('visibilitychange', refresh);
    return () => {
      listeners.delete(listener);
      for (const event of events) browser?.removeEventListener?.(event, refresh);
      browser?.document?.removeEventListener?.('visibilitychange', refresh);
    };
  }
  async function run(dispatch) {
    const initial = getSnapshot();
    if (initial !== 'ready') throw new AdminMutationSafetyError(initial);
    // Executed synchronously, before lock acquisition or any other await.
    inFlight = true;
    notify();
    let sent = false;
    let outcome;
    let ownedStorage;
    try {
      const { storage, locks } = facilities();
      ownedStorage = storage;
      await locks.request(ADMIN_MUTATION_LOCK, { mode: 'exclusive', ifAvailable: true }, async lock => {
        if (!lock) throw new AdminMutationSafetyError('pending');
        const existing = storage.getItem(ADMIN_MUTATION_HOLD_KEY);
        if (existing !== null) throw new AdminMutationSafetyError(existing === 'pending' ? 'held' : 'unavailable');
        storage.setItem(ADMIN_MUTATION_HOLD_KEY, 'pending');
        if (storage.getItem(ADMIN_MUTATION_HOLD_KEY) !== 'pending') throw new AdminMutationSafetyError('unavailable');
        sent = true;
        outcome = await dispatch();
        if (outcome?.definitive !== true) throw new AdminMutationSafetyError('unresolved');
        try {
          // Clear only our flag, within our lock, after our definitive response.
          if (storage.getItem(ADMIN_MUTATION_HOLD_KEY) !== 'pending') throw Error();
          storage.removeItem(ADMIN_MUTATION_HOLD_KEY);
          if (storage.getItem(ADMIN_MUTATION_HOLD_KEY) !== null) throw Error();
        } catch {
          resultHeld = true;
          try { storage.setItem(ADMIN_MUTATION_HOLD_KEY, 'pending'); } catch { /* Keep the local block too. */ }
        }
      });
      if (!outcome) throw new AdminMutationSafetyError('unavailable');
    } catch (error) {
      if (sent && outcome?.definitive !== true) {
        unresolved = true;
        throw new AdminMutationSafetyError('unresolved');
      }
      if (sent) {
        // A browser facility failure cannot erase an already received result.
        resultHeld = true;
        try { ownedStorage.setItem(ADMIN_MUTATION_HOLD_KEY, 'pending'); } catch { /* Keep the local block. */ }
      } else {
        throw error instanceof AdminMutationSafetyError ? error : new AdminMutationSafetyError('unavailable');
      }
    } finally {
      inFlight = false;
      notify();
    }
    if (outcome.error) throw outcome.error;
    return outcome.data;
  }
  return { getSnapshot, getServerSnapshot: () => 'unavailable', subscribe, run };
}

export const adminMutationSafety = createAdminMutationSafety();
