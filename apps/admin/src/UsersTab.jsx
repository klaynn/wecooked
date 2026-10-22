import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Search, Users, AlertCircle, ShieldCheck, ArrowRight,
} from 'lucide-react';
import { ApiError } from './apiClient.js';
import { listUsers, updateUser } from './userApi.js';
import { adminMutationSafety, adminMutationSafetyMessage, AdminMutationSafetyError } from './adminMutationSafety.js';
import {
  USER_ROLE_FILTERS, USER_SORTS, ROLE_LABELS, STATUS_LABELS, accountStateOf,
} from './userOptions.js';
import ManagementPagination from './ManagementPagination.jsx';

// Admin Users tab — REST-backed, consistent with IngredientsTab /
// SubstitutionsTab / RecipesTab.
//
//   UsersTab / useUsers -> userApi -> apiClient -> /api/v1/users -> MongoDB
//
// This component MUST NOT import backendAuth / useBackendAuth — App.jsx owns the
// only backend-auth hook instance. It receives:
//   currentUserId   — the acting admin's canonical Mongo user id (String(_id))
//   onAuthorityLost — called when a Users request fails with FORBIDDEN, so App
//                     can refresh /users/me and re-gate an admin who was
//                     demoted elsewhere.
//
// Supported V1 actions: suspend / reactivate ANOTHER user's account. Account
// status is the ONLY thing this UI mutates. Role is displayed and filterable
// but never changed from here — `PATCH /api/v1/users/:userId` technically
// accepts `role` (Phase A backend), but Admin Users V1 deliberately exposes
// status transitions only. Also not exposed: create user, delete user, edit
// name / email, password operations, emailVerified mutation, preferences /
// profile editing. The self row's status control is omitted here as UX only —
// the backend's ADMIN_CANNOT_MODIFY_SELF is authoritative.

const PAGE_LIMIT = 20;

// ISO-safe date formatter. The backend serializer sends full ISO timestamps
// (createdAt / updatedAt), so this deliberately does NOT reuse App.jsx's
// date-only helper (which appends 'T00:00:00' and cannot parse a full
// timestamp).
function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// Turns any thrown error into one safe, human sentence. Same helper shape as
// IngredientsTab / SubstitutionsTab / RecipesTab. Backend AppError messages are
// already safe to show (Mongo internals are mapped to stable codes first); our
// ApiError network message is ours; anything else collapses to a generic line.
function toMessage(err) {
  if (err instanceof AdminMutationSafetyError) return err.message;
  if (err instanceof ApiError) {
    if (err.isNetworkError) return err.message;
    if (err.isUnauthorized) return 'Your session has expired. Please sign in again.';
    if (err.isForbidden) return err.message || 'Your account does not have permission to do that.';
    // VALIDATION_ERROR / USER_NOT_FOUND / ADMIN_CANNOT_MODIFY_SELF / rate limit
    // all carry a safe backend message.
    return err.message;
  }
  return 'Something went wrong. Please try again.';
}

function errorCode(err) {
  return err instanceof ApiError ? err.code : null;
}

// The two supported account-status actions, each with the LOCKED user-facing
// copy (see docs/architecture/admin-users-integration.md). Wording is
// deliberately "signs the user out" / "must sign in again" — never
// "immediately" / "instantly" / "kills every session". There is no role
// action here by product decision.
const ACTIONS = {
  suspend: {
    verb: 'Suspend account',
    note: 'Signs the user out and blocks access until reactivated.',
    patch: { status: 'suspended' },
  },
  reactivate: {
    verb: 'Reactivate account',
    note: 'Reactivates the account. The user must sign in again.',
    patch: { status: 'active' },
  },
};

// ---------------------------------------------------------------------------
// Data hook — server-owned search / filter / sort / pagination
// ---------------------------------------------------------------------------
function useUsers(onListForbidden) {
  const [filters, setFilters] = useState({
    search: '',
    role: '',
    status: '',
    sort: 'newest',
    page: 1,
  });
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState({ items: [], pagination: null, loading: true, error: null });

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const patchFilters = useCallback((patch) => {
    setFilters((f) => {
      const next = { ...f, ...patch };
      // Any filter change other than an explicit page move resets to page 1.
      if (!('page' in patch)) next.page = 1;
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));

    const run = async () => {
      try {
        const { users, pagination } = await listUsers({
          search: filters.search.trim() || undefined,
          role: filters.role || undefined,
          status: filters.status || undefined,
          sort: filters.sort,
          page: filters.page,
          limit: PAGE_LIMIT,
        });
        // Cancelled-effect guard: a superseded request can never write state —
        // every filters/nonce change tears down this closure. Same stale-response
        // pattern as the shipped REST tabs; no request-generation framework.
        if (!cancelled) setState({ items: users, pagination, loading: false, error: null });
      } catch (err) {
        if (cancelled) return;
        // A FORBIDDEN on the list itself means this admin lost admin authority
        // elsewhere — let App refresh /users/me and re-gate.
        if (errorCode(err) === 'FORBIDDEN') onListForbidden();
        // Keep the previous items in state (a later Retry may succeed); the tab
        // shows the error banner instead of the table while `error` is set.
        setState((s) => ({ ...s, loading: false, error: toMessage(err) }));
      }
    };

    // Debounce so typing in the search box doesn't fire a request per keystroke.
    const timer = setTimeout(run, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filters, nonce, onListForbidden]);

  return { filters, patchFilters, ...state, nonce, reload };
}

// ---------------------------------------------------------------------------
// Tab
// ---------------------------------------------------------------------------
export default function UsersTab({ currentUserId, onAuthorityLost, onNavigate }) {
  const safety = useSyncExternalStore(adminMutationSafety.subscribe,
    adminMutationSafety.getSnapshot, adminMutationSafety.getServerSnapshot);
  const mutationBlocked = safety !== 'ready';
  // onAuthorityLost is passed as a fresh inline arrow from App on every render;
  // hold it in a ref so it never re-triggers the list effect.
  const authorityLostRef = useRef(onAuthorityLost);
  useEffect(() => {
    authorityLostRef.current = onAuthorityLost;
  }, [onAuthorityLost]);
  const notifyAuthorityLost = useCallback(() => {
    if (typeof authorityLostRef.current === 'function') authorityLostRef.current();
  }, []);

  const { filters, patchFilters, items, pagination, loading, error, nonce, reload } = useUsers(notifyAuthorityLost);
  const [overview, setOverview] = useState({ total: null, active: null, suspended: null, deactivated: null });
  const [selectedId, setSelectedId] = useState(null);

  const [confirm, setConfirm] = useState(null); // { id, action } | null
  const [rowError, setRowError] = useState(null); // { id, message } | null
  const [notice, setNotice] = useState(null); // string | null — cross-cutting, survives a reload
  const [busyRowId, setBusyRowId] = useState(null);
  // Synchronous single-flight lock: busyRowId is React state and a stale closure
  // could let a phantom double-click fire a second PATCH before the re-render.
  // Same guard as RecipesTab.
  const rowBusyRef = useRef(false);

  useEffect(() => {
    if (!loading && pagination && filters.page > Math.max(pagination.totalPages, 1)) {
      patchFilters({ page: Math.max(pagination.totalPages, 1) });
    }
  }, [filters.page, loading, pagination, patchFilters]);

  // Header totals use the server's own counts (one-row reads), so no user records are pulled into
  // the page just to be counted. They start after the first page of results; any total that cannot
  // be read stays unknown ("—") instead of becoming zero.
  const hasLoaded = pagination !== null;
  useEffect(() => {
    if (!hasLoaded) return undefined;
    let active = true;
    const total = (settled) => {
      const value = settled.status === 'fulfilled' ? settled.value?.pagination?.total : null;
      return Number.isSafeInteger(value) && value >= 0 ? value : null;
    };
    Promise.allSettled([
      listUsers({ limit: 1 }),
      listUsers({ status: 'active', limit: 1 }),
      listUsers({ status: 'suspended', limit: 1 }),
      listUsers({ status: 'deactivated', limit: 1 }),
    ]).then(([all, activeUsers, suspended, deactivated]) => {
      if (!active) return;
      setOverview({
        total: total(all), active: total(activeUsers), suspended: total(suspended), deactivated: total(deactivated),
      });
    });
    return () => { active = false; };
  }, [nonce, hasLoaded]);

  const shown = (value) => (value == null ? '—' : value);
  const stats = [
    [shown(overview.total), 'users in total'],
    [shown(overview.active), 'active'],
    [shown(overview.suspended), 'suspended'],
    [shown(overview.deactivated), 'deactivated'],
  ];
  const statusTabs = [
    ['', 'All', shown(overview.total)],
    ['active', 'Active', shown(overview.active)],
    ['suspended', 'Suspended', shown(overview.suspended)],
    ['deactivated', 'Deactivated', shown(overview.deactivated)],
  ];
  const selected = items.find((u) => u.id === selectedId) || items[0] || null;
  const pageOffset = ((filters.page || 1) - 1) * PAGE_LIMIT;
  const hueOf = (text = '') => [...text].reduce((total, char) => (total * 31 + char.charCodeAt(0)) % 360, 11);
  const initialsOf = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || '?';

  const hasFilters = Boolean(filters.search || filters.role || filters.status);
  const anyBusy = Boolean(busyRowId) || mutationBlocked;

  const runAction = async (user, actionKey) => {
    if (rowBusyRef.current || busyRowId || adminMutationSafety.getSnapshot() !== 'ready') return;
    const action = ACTIONS[actionKey];
    if (!action) return;
    rowBusyRef.current = true;
    setRowError(null);
    setNotice(null);
    setBusyRowId(user.id);
    try {
      await updateUser(user.id, action.patch);
      setConfirm(null);
      reload(); // authoritative refetch — never an optimistic row mutation
    } catch (err) {
      const code = errorCode(err);
      if (code === 'FORBIDDEN') {
        // This admin lost admin authority elsewhere. Surface it and let App
        // refresh /users/me and re-gate.
        setConfirm(null);
        setNotice(toMessage(err));
        notifyAuthorityLost();
      } else if (code === 'USER_NOT_FOUND') {
        // The list is stale — the row is gone server-side. Reload it.
        setConfirm(null);
        setNotice('That user no longer exists — the list has been refreshed.');
        reload();
      } else {
        // ADMIN_CANNOT_MODIFY_SELF, VALIDATION_ERROR, rate limit, 5xx, network —
        // safe inline message on the row. NOT treated as authority loss.
        setRowError({ id: user.id, message: toMessage(err) });
      }
    } finally {
      rowBusyRef.current = false;
      setBusyRowId(null);
    }
  };

  const openConfirm = (userId, actionKey) => {
    if (rowBusyRef.current || adminMutationSafety.getSnapshot() !== 'ready') return;
    setRowError(null);
    setConfirm({ id: userId, action: actionKey });
  };

  return (
    <div className="wc-management-page wc-usr2">
      <style>{`
        .wc-usr-filters { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
        .wc-usr-select {
          padding: 9px 10px; border-radius: 8px;
          border: 1px solid var(--stone-light);
          background: var(--parchment); color: var(--ink); font-size: 13px;
        }
        .wc-usr-status-line {
          padding: 40px 20px; text-align: center; color: var(--stone); font-size: 13.5px;
        }
        .wc-usr-error {
          display: flex; align-items: center; gap: 8px;
          background: #E9D3CB; color: var(--clay);
          border-radius: 10px; padding: 10px 14px; font-size: 13px; margin-bottom: 16px;
        }
        .wc-usr-muted { color: var(--stone); font-size: 13.5px; }
        .wc-usr-name { color: var(--ink); }
        .wc-usr-you {
          display: inline-block; margin-left: 8px; padding: 1px 7px;
          border-radius: 999px; font-size: 10.5px; font-weight: 700;
          text-transform: uppercase; letter-spacing: 0.04em;
          background: var(--sage-light); color: var(--sage-deep);
        }
        .wc-usr-verified { color: var(--sage-mid); vertical-align: middle; }
        .wc-pill.wc-usr-admin { background: var(--saffron); color: #fff; }
        .wc-pill.wc-usr-user { background: var(--stone-light); color: var(--ink); }
        .wc-usr-actions-cell { min-width: 190px; }
        .wc-usr-confirm { display: flex; flex-direction: column; gap: 5px; align-items: flex-end; }
        .wc-usr-confirm-q { font-size: 12.5px; font-weight: 600; color: var(--ink); }
        .wc-usr-confirm-note {
          font-size: 11.5px; color: var(--stone); line-height: 1.35;
          max-width: 230px; text-align: right;
        }
        .wc-usr-pagination {
          display: flex; align-items: center; justify-content: flex-end; gap: 12px;
          padding: 14px 4px 0; font-size: 13px; color: var(--stone);
        }
        .wc-usr-pagination button {
          display: flex; align-items: center;
          background: var(--parchment); border: 1px solid var(--stone-light);
          border-radius: 8px; padding: 6px 8px; color: var(--ink);
        }
        .wc-usr-pagination button:disabled { opacity: 0.4; cursor: default; }
        .wc-table .wc-confirm-row button:disabled,
        .wc-table .wc-icon-btn:disabled { opacity: 0.5; cursor: default; }
        .wc-usr-hint { font-size: 11.5px; color: var(--stone); padding: 10px 4px 0; line-height: 1.4; }
      `}</style>

      <header className="wc-page-head wc-usr2-head">
        <div className="wc-page-head-copy wc-usr2-head-copy">
          <p className="wc-page-eyebrow wc-usr2-eyebrow">Management</p>
          <h1>Users</h1>
          <p>Everyone who uses the WeCooked app. Pick a user to see their account and decide whether they can sign in.</p>
        </div>
      </header>

      <dl className="wc-usr2-stats">
        {stats.map(([value, label]) => <div key={label}><dd>{value}</dd><dt>{label}</dt></div>)}
      </dl>

      <div className="wc-usr2-toolbar">
        <div className="wc-search">
          <Search size={15} aria-hidden="true" />
          <input placeholder="Find a user by name or email" value={filters.search}
            onChange={(e) => patchFilters({ search: e.target.value })} aria-label="Search users by name or email" maxLength={100} />
        </div>
        <div className="wc-usr2-tabs" role="group" aria-label="Account status">
          {statusTabs.map(([value, label, count]) => <button key={label} type="button" aria-pressed={filters.status === value}
            onClick={() => patchFilters({ status: value })}>{label} <span>{count}</span></button>)}
        </div>
        <select className="wc-usr-select" value={filters.role} onChange={(e) => patchFilters({ role: e.target.value })} aria-label="Filter by role">
          {USER_ROLE_FILTERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select className="wc-usr-select" value={filters.sort} onChange={(e) => patchFilters({ sort: e.target.value })} aria-label="Sort users">
          {USER_SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <button type="button" className="wc-btn-secondary" disabled={loading} onClick={reload}>Refresh</button>
      </div>

      {notice && (
        <div className="wc-usr-error">
          <AlertCircle size={15} /> {notice}
          <button className="wc-btn-secondary" style={{ marginLeft: 'auto', padding: '4px 10px', fontSize: 12 }} onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}
      {error && (
        <div className="wc-usr-error">
          <AlertCircle size={15} /> {error}
          <button className="wc-btn-secondary" style={{ marginLeft: 'auto', padding: '4px 10px', fontSize: 12 }} onClick={reload}>Retry</button>
        </div>
      )}

      {!error && !loading && (
        <ManagementPagination pagination={pagination} noun="user" onPageChange={(page) => patchFilters({ page })} />
      )}

      {mutationBlocked && <div className="wc-usr-error" role="alert">{adminMutationSafetyMessage(safety)}</div>}
      {!error && (loading && items.length === 0 ? (
        <div className="wc-usr-status-line">Loading users…</div>
      ) : items.length === 0 ? (
        <div className="wc-empty">
          <Users size={28} />
          <div>{hasFilters ? 'No users match these filters.' : 'No users yet.'}</div>
        </div>
      ) : (
        <div className="wc-usr2-layout" aria-busy={loading}>
          <ul className="wc-usr2-list" aria-label="Users">
            {items.map((u, index) => {
              const isSelf = currentUserId != null && String(u.id) === String(currentUserId);
              return <li key={u.id}>
                <button type="button" className={`wc-usr2-row ${selected?.id === u.id ? 'selected' : ''}`}
                  aria-pressed={selected?.id === u.id} onClick={() => { setSelectedId(u.id); setConfirm(null); setRowError(null); }}>
                  <span className="wc-usr2-num">{String(pageOffset + index + 1).padStart(2, '0')}</span>
                  <span className="wc-usr2-avatar" style={{ '--hue': hueOf(u.name) }} aria-hidden="true">{initialsOf(u.name)}</span>
                  <span className="wc-usr2-who">
                    <span className="wc-usr2-name"><strong>{u.name}</strong><em>{ROLE_LABELS[u.role] || u.role}</em>{isSelf && <em className="you">You</em>}</span>
                    <span className="wc-usr2-email">{u.email}{u.emailVerified && <span className="verified"><ShieldCheck size={13} aria-hidden="true" /> Verified</span>}</span>
                  </span>
                  <span className="wc-usr2-joined"><small>Joined</small><b>{formatDate(u.createdAt)}</b></span>
                  <span className={`wc-usr2-status ${accountStateOf(u)}`}>{STATUS_LABELS[accountStateOf(u)] || accountStateOf(u)}</span>
                </button>
              </li>;
            })}
          </ul>

          {selected && (() => {
            const isSelf = currentUserId != null && String(selected.id) === String(currentUserId);
            const canSignIn = selected.status !== 'suspended';
            const state = accountStateOf(selected);
            const nextAction = canSignIn ? 'suspend' : 'reactivate';
            const confirming = confirm && confirm.id === selected.id ? ACTIONS[confirm.action] : null;
            const busy = busyRowId === selected.id;
            return <aside className="wc-usr2-panel" aria-label={`Account for ${selected.name}`}>
              <div className="wc-usr2-panel-top">
                <span className="wc-usr2-avatar big" style={{ '--hue': hueOf(selected.name) }} aria-hidden="true">{initialsOf(selected.name)}</span>
                <h2>{selected.name}</h2>
                <p>{selected.email}</p>
              </div>
              <div className="wc-usr2-panel-body">
                <dl className="wc-usr2-facts">
                  <div><dt>Role</dt><dd>{ROLE_LABELS[selected.role] || selected.role}</dd></div>
                  <div><dt>Email</dt><dd>{selected.emailVerified ? 'Verified' : 'Not verified'}</dd></div>
                  <div><dt>Joined</dt><dd>{formatDate(selected.createdAt)}</dd></div>
                  <div><dt>Status</dt><dd>{STATUS_LABELS[state] || state}</dd></div>
                </dl>

                <div className="wc-usr2-toggle">
                  <div>
                    <strong>Can sign in</strong>
                    <span>{isSelf ? 'You cannot change your own access.' : canSignIn ? (state === 'deactivated' ? 'The user paused this account themselves. It turns back on when they sign in.' : 'This user can open the app and save recipes.') : 'This account is suspended and cannot sign in.'}</span>
                  </div>
                  <button type="button" aria-pressed={canSignIn} aria-label={`${canSignIn ? 'Suspend' : 'Reactivate'} account — ${selected.name}`}
                    className={canSignIn ? 'on' : ''} disabled={isSelf || anyBusy}
                    onClick={() => openConfirm(selected.id, nextAction)}><i /></button>
                </div>

                {rowError && rowError.id === selected.id && (
                  <div className="wc-usr2-alert" role="alert"><AlertCircle size={14} /> {rowError.message}
                    <button className="wc-confirm-no" onClick={() => setRowError(null)}>Dismiss</button></div>
                )}
                {confirming && (
                  <div className="wc-usr2-confirm">
                    <strong>{confirming.verb}?</strong>
                    <span>{confirming.note}</span>
                    <div className="wc-confirm-row">
                      <button className="wc-confirm-yes" disabled={busy || mutationBlocked} onClick={() => runAction(selected, confirm.action)}>{busy ? 'Working…' : 'Confirm'}</button>
                      <button className="wc-confirm-no" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
                    </div>
                  </div>
                )}

                <p className="wc-usr2-rules"><b>Good to know:</b> sign-in access is the only thing you can change here. Roles are managed in{' '}
                  <button type="button" onClick={() => onNavigate?.('staff')}>Staff management</button>, and you can’t change your own access.</p>
                <button type="button" className="wc-usr2-link" onClick={() => onNavigate?.('audit-logs')}>See activity in the audit log <ArrowRight size={14} aria-hidden="true" /></button>
              </div>
            </aside>;
          })()}
        </div>
      ))}
    </div>
  );
}
