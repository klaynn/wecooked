import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FREE_TEXT_MIN, validateFreeText } from '@wecooked/contracts';
import {
  AlertCircle, ArrowRight, Check, ChevronRight, Clock, Inbox, RefreshCw,
  ShieldCheck, ShieldX, UserMinus, X,
} from 'lucide-react';
import {
  approveModeratorApplication,
  demoteModerator,
  listAllModeratorApplications,
  listModeratorApplications,
  rejectModeratorApplication,
} from './staffApi.js';
import { staffErrorMessage } from './staffErrorMessage.js';
import { classifyApprovedApplications } from './approvedApplicationPolicy.js';
import { describeAccountAge } from './applicationReview.js';
import { describeProbationProgress } from './moderatorProbation.js';
import { adminMutationSafety, adminMutationSafetyMessage, AdminMutationSafetyError } from './adminMutationSafety.js';
import ManagementPagination from './ManagementPagination.jsx';

const STATUSES = ['pending', 'approved', 'rejected'];
const PAGE_LIMIT = 20;

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function label(value) {
  if (!value) return 'Unknown';
  return value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');
}

function ApplicationDetailsDialog({ application, canDecide, onClose, onDecide }) {
  const applicant = application.applicant;
  const name = applicant?.name || applicant?.email || 'this applicant';

  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  return (
    <div className="wc-staff-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="wc-staff-modal wc-staff-details" role="dialog" aria-modal="true" aria-labelledby="staff-details-title">
        <button type="button" className="wc-staff-modal-close" onClick={onClose} aria-label="Close dialog"><X size={18} /></button>
        <h2 id="staff-details-title">Application from {name}</h2>

        <dl className="wc-staff-details__facts">
          <div><dt>Email</dt><dd>{applicant?.email || '—'} · {applicant?.emailVerified ? 'verified' : 'unverified'}</dd></div>
          <div><dt>Account</dt><dd>{describeAccountAge(applicant?.createdAt)}{applicant?.createdAt ? ` (${formatDate(applicant.createdAt)})` : ''}</dd></div>
          <div><dt>Applied</dt><dd>{formatDate(application.createdAt)}</dd></div>
          <div><dt>Guidelines</dt><dd>{application.guidelinesAcceptedAt ? `Accepted ${formatDate(application.guidelinesAcceptedAt)} (version ${application.guidelinesVersion || 'unknown'})` : 'Not recorded'}</dd></div>
        </dl>

        <h3>Applicant&rsquo;s answer</h3>
        {application.statement
          ? <p className="wc-staff-details__statement">{application.statement}</p>
          : <p className="wc-staff-details__legacy">{application.statementErasedAt
            ? `The applicant’s answer was erased on ${formatDate(application.statementErasedAt)}, as answers are kept only for a limited time after a decision.`
            : 'No details were submitted. This application was made before applicants were asked for an answer.'}</p>}

        <h3>Earlier applications</h3>
        {application.history?.length
          ? <ul className="wc-staff-details__history">
            {application.history.map((entry) => (
              <li key={entry.id}>
                <strong>{label(entry.status)}</strong> · applied {formatDate(entry.createdAt)}
                {entry.reviewedAt ? `, decided ${formatDate(entry.reviewedAt)}` : ''}
                {entry.rejectionReason ? <span> — {entry.rejectionReason}</span> : null}
              </li>
            ))}
          </ul>
          : <p className="wc-staff-details__legacy">No earlier decided applications.</p>}

        <div className="wc-staff-modal-actions">
          <button type="button" className="wc-staff-button secondary" onClick={onClose}>Close</button>
          {canDecide && <>
            <button type="button" className="wc-staff-button danger" onClick={() => onDecide('reject')}>Reject</button>
            <button type="button" className="wc-staff-button primary" onClick={() => onDecide('approve')}><ShieldCheck size={14} /> Approve</button>
          </>}
        </div>
      </div>
    </div>
  );
}

function DecisionDialog({ action, application, busy, blocked, error, onCancel, onConfirm }) {
  const rejecting = action === 'reject';
  const demoting = action === 'demote';
  const [reason, setReason] = useState('');
  const trimmedReason = reason.trim();
  const [reasonProblem] = !trimmedReason ? []
    : trimmedReason.length < FREE_TEXT_MIN.rejectionReason ? [`Write at least ${FREE_TEXT_MIN.rejectionReason} characters.`]
    : validateFreeText(trimmedReason, { requireLetter: true, allowNewlines: true, quality: true, maxWord: 45 });

  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [busy, onCancel]);

  function submit(event) {
    event.preventDefault();
    if (busy || blocked) return;
    if (rejecting && (!trimmedReason || reasonProblem || trimmedReason.length > 500)) return;
    onConfirm(rejecting ? trimmedReason : undefined);
  }

  const name = application.applicant?.name || application.applicant?.email || 'this applicant';
  const title = rejecting ? 'Reject application' : demoting ? 'Demote Moderator' : 'Approve application';
  return (
    <div className="wc-staff-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <div className="wc-staff-modal" role="dialog" aria-modal="true" aria-labelledby="staff-dialog-title">
        <button type="button" className="wc-staff-modal-close" onClick={onCancel} disabled={busy} aria-label="Close dialog"><X size={18} /></button>
        <h2 id="staff-dialog-title">{title}</h2>
        <p>
          {rejecting && <>Reject the current Moderator application from <strong>{name}</strong>.</>}
          {demoting && <>Remove Moderator access from <strong>{name}</strong>. Their account will remain active as a normal user.</>}
          {!rejecting && !demoting && <>Approve <strong>{name}</strong> and grant Moderator access?</>}
        </p>
        <form onSubmit={submit}>
          {rejecting && (
            <div className="wc-staff-reason-field">
              <label htmlFor="rejection-reason">Rejection Reason</label>
              <textarea
                id="rejection-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                rows={5}
                required
                autoFocus
                aria-describedby="rejection-count"
              />
              <span id="rejection-count">{reason.length}/500 characters</span>
              {reasonProblem && <span role="alert">{reasonProblem}</span>}
            </div>
          )}
          {error && <div className="wc-staff-alert" role="alert"><AlertCircle size={15} /> {error}</div>}
          <div className="wc-staff-modal-actions">
            <button type="button" className="wc-staff-button secondary" onClick={onCancel} disabled={busy}>Cancel</button>
            <button type="submit" className={`wc-staff-button ${rejecting || demoting ? 'danger' : 'primary'}`} disabled={busy || blocked || (rejecting && (!trimmedReason || Boolean(reasonProblem)))}>
              {busy ? 'Working…' : title}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function StaffManagementTab({ onAuthorityLost, onNavigate }) {
  const safety = useSyncExternalStore(adminMutationSafety.subscribe,
    adminMutationSafety.getSnapshot, adminMutationSafety.getServerSnapshot);
  const mutationBlocked = safety !== 'ready';
  const actionBusyRef = useRef(false);
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState({ applications: [], pagination: null, loading: true, error: '' });
  const [dialog, setDialog] = useState(null);
  const [details, setDetails] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [counts, setCounts] = useState({ pending: null, approved: null, rejected: null, oldest: null });

  const refresh = useCallback(() => setNonce((value) => value + 1), []);
  const requestPage = status === 'approved' ? 1 : page;

  useEffect(() => {
    let cancelled = false;
    setState((current) => ({ ...current, loading: true, error: '' }));
    const request = status === 'approved'
      ? listAllModeratorApplications({ status: 'approved' })
      : listModeratorApplications({ status, page: requestPage, limit: PAGE_LIMIT });
    request
      .then(({ applications, pagination }) => {
        if (!cancelled) setState({ applications, pagination, loading: false, error: '' });
      })
      .catch((error) => {
        if (cancelled) return;
        if (error?.isForbidden && typeof onAuthorityLost === 'function') onAuthorityLost();
        setState((current) => ({ ...current, loading: false, error: staffErrorMessage(error) }));
      });
    return () => { cancelled = true; };
  }, [status, requestPage, nonce, onAuthorityLost]);

  function changeStatus(nextStatus) {
    setStatus(nextStatus);
    setPage(1);
    setNotice('');
  }

  async function confirmAction(reason) {
    if (!dialog || actionBusyRef.current || adminMutationSafety.getSnapshot() !== 'ready') return;
    actionBusyRef.current = true;
    setActionBusy(true);
    setActionError('');
    try {
      if (dialog.action === 'approve') await approveModeratorApplication(dialog.application.id);
      if (dialog.action === 'reject') await rejectModeratorApplication(dialog.application.id, reason);
      if (dialog.action === 'demote') await demoteModerator(dialog.application.applicant.id);
      setNotice(
        dialog.action === 'approve' ? 'Moderator application approved.'
          : dialog.action === 'reject' ? 'Moderator application rejected.'
            : 'Moderator access removed.',
      );
      setDialog(null);
      refresh();
    } catch (error) {
      setActionError(error instanceof AdminMutationSafetyError ? error.message : staffErrorMessage(error));
      if (['MODERATOR_APPLICATION_NOT_PENDING', 'MODERATOR_APPLICATION_NOT_ELIGIBLE', 'MODERATOR_TARGET_INVALID'].includes(error?.code)) refresh();
      if (error?.isForbidden && typeof onAuthorityLost === 'function') onAuthorityLost();
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  }

  function openDecision(action, application) {
    if (actionBusyRef.current || adminMutationSafety.getSnapshot() !== 'ready') return;
    setActionError('');
    setDialog({ action, application });
  }

  const approvedRows = useMemo(
    () => status === 'approved' ? classifyApprovedApplications(state.applications) : [],
    [status, state.applications],
  );
  const totalItems = status === 'approved'
    ? state.applications.length
    : state.pagination?.total || 0;
  const totalPages = status === 'approved'
    ? Math.max(1, Math.ceil(totalItems / PAGE_LIMIT))
    : state.pagination?.totalPages || 1;
  useEffect(() => {
    if (!state.loading && page > totalPages) setPage(totalPages);
  }, [page, state.loading, totalPages]);
  const rows = status === 'approved'
    ? approvedRows.slice((page - 1) * PAGE_LIMIT, page * PAGE_LIMIT)
    : state.applications.map((application) => ({ application }));

  const [loadedOnce, setLoadedOnce] = useState(false);
  useEffect(() => { if (!state.loading) setLoadedOnce(true); }, [state.loading]);
  useEffect(() => {
    if (!loadedOnce) return undefined;
    let active = true;
    Promise.all([
      listModeratorApplications({ status: 'pending', page: 1, limit: 100 }).catch(() => null),
      listAllModeratorApplications({ status: 'approved' }).catch(() => null),
      listModeratorApplications({ status: 'rejected', page: 1, limit: 1 }).catch(() => null),
    ]).then(([pending, approved, rejected]) => {
      if (!active) return;
      const pendingList = pending?.applications || [];
      const oldest = pendingList.map((item) => Date.parse(item.createdAt)).filter(Number.isFinite).sort((x, y) => x - y)[0];
      setCounts({
        pending: pending ? (pending.pagination?.total ?? pendingList.length) : null,
        approved: approved ? classifyApprovedApplications(approved.applications).filter((item) => item.isCurrentAuthority).length : null,
        rejected: rejected ? (rejected.pagination?.total ?? 0) : null,
        oldest: oldest ? new Date(oldest).toISOString() : null,
      });
    });
    return () => { active = false; };
  }, [nonce, loadedOnce]);

  const selected = rows.find((row) => row.application.id === selectedId) || rows[0] || null;
  const hueOf = (text = '') => [...text].reduce((total, char) => (total * 31 + char.charCodeAt(0)) % 360, 5);
  const initialsOf = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || '?';
  const statusCards = [
    { id: 'pending', title: 'Waiting for review', sub: counts.oldest ? `Oldest applied ${new Date(counts.oldest).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'Nobody waiting', count: counts.pending, Icon: Inbox },
    { id: 'approved', title: 'Moderators', sub: 'People with Moderator access', count: counts.approved, Icon: ShieldCheck },
    { id: 'rejected', title: 'Rejected', sub: 'Can apply again later', count: counts.rejected, Icon: ShieldX },
  ];

  return (
    <div className="wc-management-page wc-stf2">
      <style>{`
        .wc-staff-toolbar { display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; margin-bottom:18px; }
        .wc-staff-tabs { display:flex; gap:6px; padding:4px; border-radius:10px; background:var(--parchment); }
        .wc-staff-filter { border:0; background:transparent; color:var(--stone); padding:8px 13px; border-radius:7px; font-weight:600; font-size:13px; }
        .wc-staff-filter.active { background:var(--field-bg); color:var(--sage-deep); box-shadow:0 1px 4px rgba(42,47,40,.12); }
        .wc-staff-button { display:inline-flex; align-items:center; justify-content:center; gap:6px; border-radius:8px; padding:8px 12px; font-weight:600; font-size:12.5px; border:1px solid transparent; }
        .wc-staff-button.primary { background:var(--sage-deep); color:var(--cream); }
        .wc-staff-button.secondary { background:transparent; color:var(--sage-deep); border-color:var(--sage-mid); }
        .wc-staff-button.danger { background:var(--clay); color:white; }
        .wc-staff-button:disabled { opacity:.55; cursor:default; }
        .wc-staff-actions { display:flex; gap:7px; flex-wrap:wrap; }
        .wc-staff-alert, .wc-staff-notice { display:flex; align-items:center; gap:8px; padding:11px 13px; border-radius:9px; margin-bottom:14px; font-size:13px; }
        .wc-staff-alert { color:var(--clay); background:rgba(177,90,62,.1); border:1px solid rgba(177,90,62,.25); }
        .wc-staff-notice { color:var(--sage-deep); background:rgba(192,213,194,.35); border:1px solid var(--sage-light); }
        .wc-staff-person { display:flex; flex-direction:column; gap:2px; min-width:160px; }
        .wc-staff-person span { color:var(--stone); font-size:11.5px; }
        .wc-staff-state { display:inline-flex; align-items:center; gap:5px; font-weight:600; }
        .wc-staff-empty { padding:42px 18px; text-align:center; color:var(--stone); }
        .wc-staff-pagination { display:flex; justify-content:flex-end; align-items:center; gap:10px; margin-top:16px; color:var(--stone); font-size:12.5px; }
        .wc-staff-modal-backdrop { position:fixed; inset:0; z-index:100; display:flex; align-items:center; justify-content:center; padding:20px; background:rgba(22,28,23,.55); }
        .wc-staff-modal { position:relative; width:min(480px, 100%); border-radius:14px; background:var(--cream); color:var(--ink); padding:24px; box-shadow:0 22px 60px rgba(0,0,0,.28); }
        .wc-staff-modal h2 { margin:0 32px 8px 0; font-size:21px; }
        .wc-staff-modal p { margin:0 0 18px; color:var(--stone); line-height:1.5; font-size:13.5px; }
        .wc-staff-modal-close { position:absolute; right:16px; top:16px; border:0; background:transparent; color:var(--stone); padding:5px; }
        .wc-staff-modal-actions { display:flex; justify-content:flex-end; gap:9px; margin-top:18px; }
        .wc-staff-reason-field { display:flex; flex-direction:column; gap:6px; }
        .wc-staff-reason-field label { font-size:12.5px; font-weight:700; color:var(--sage-deep); }
        .wc-staff-reason-field textarea { resize:vertical; border:1px solid var(--stone-light); border-radius:8px; padding:10px; background:var(--field-bg); color:var(--ink); }
        .wc-staff-reason-field span { text-align:right; color:var(--stone); font-size:11.5px; }
        @media (max-width: 900px) { .wc-staff-actions { min-width:180px; } }
      `}</style>

      <header className="wc-page-head wc-stf2-head">
        <div className="wc-page-head-copy wc-stf2-head-copy">
          <p className="wc-page-eyebrow wc-stf2-eyebrow">Management</p>
          <h1>Staff management</h1>
          <p>Review who wants to become a Moderator, and manage who already is.</p>
        </div>
        <div className="wc-page-head-actions wc-stf2-head-actions">
          <button type="button" className="wc-staff-button secondary" onClick={refresh} disabled={state.loading}><RefreshCw size={14} /> Refresh</button>
        </div>
      </header>

      <div className="wc-stf2-cards" role="group" aria-label="Application status">
        {statusCards.map(({ id, title, sub, count, Icon }) => (
          <button key={id} type="button" className="wc-stf2-card" aria-pressed={status === id} onClick={() => changeStatus(id)}>
            <span className="wc-stf2-card-icon" aria-hidden="true"><Icon size={18} /></span>
            <span className="wc-stf2-card-copy"><strong>{title}</strong><small>{sub}</small></span>
            <b>{count ?? '—'}</b>
          </button>
        ))}
      </div>

      {mutationBlocked && <div className="wc-staff-alert" role="alert">{adminMutationSafetyMessage(safety)}</div>}
      {notice && <div className="wc-stf2-notice" role="status"><Check size={16} /> <span>{notice}</span><button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={15} /></button></div>}
      {state.error && <div className="wc-staff-alert" role="alert"><AlertCircle size={15} /> {state.error}</div>}

      {!state.loading && !state.error && state.pagination && (
        <ManagementPagination
          pagination={{ page, limit: PAGE_LIMIT, total: totalItems, totalPages }}
          noun="application"
          onPageChange={setPage}
        />
      )}

      {state.loading ? <div className="wc-staff-empty">Loading applications…</div>
        : !state.error && rows.length === 0 ? <div className="wc-staff-empty">No {status} applications.</div>
          : !state.error && (
            <div className="wc-stf2-layout">
              <div className="wc-stf2-main">
                <ul className="wc-stf2-list" aria-label="Applications">
                  {rows.map((row) => {
                    const { application } = row;
                    const applicant = application.applicant;
                    return (
                      <li key={application.id}>
                        <button type="button" className={`wc-stf2-row ${selected?.application.id === application.id ? 'selected' : ''}`}
                          aria-pressed={selected?.application.id === application.id} onClick={() => setSelectedId(application.id)}>
                          <span className="wc-stf2-avatar" style={{ '--hue': hueOf(applicant?.name) }} aria-hidden="true">{initialsOf(applicant?.name || applicant?.email)}</span>
                          <span className="wc-stf2-who">
                            <span className="wc-stf2-name"><strong>{applicant?.name || 'Unavailable user'}</strong><em>{status === 'pending' ? 'Wants Moderator' : status === 'approved' ? 'Moderator' : 'Rejected'}</em></span>
                            <span className="wc-stf2-email">{applicant?.email || '—'}</span>
                          </span>
                          <span className="wc-stf2-applied"><small>Applied</small><b>{formatDate(application.createdAt)}</b></span>
                          {status === 'pending' && <span className={`wc-stf2-chip ${applicant?.emailVerified ? 'ready' : ''}`}>{applicant?.emailVerified ? 'Ready' : 'Needs review'}</span>}
                          <ChevronRight size={16} className="wc-stf2-chev" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <section className="wc-stf2-how" aria-label="How it works">
                  <h2>How it works</h2>
                  <ol>
                    <li><b>1</b><span><strong>A user applies</strong> from the WeCooked app.</span></li>
                    <li><b>2</b><span><strong>You check</strong> their account and decide.</span></li>
                    <li><b>3</b><span><strong>Approved</strong> people get Moderator access. You can remove it later.</span></li>
                  </ol>
                </section>
              </div>

              {selected && (() => {
                const { application, isCurrentAuthority, isHistorical } = selected;
                const applicant = application.applicant;
                const first = (applicant?.name || 'the applicant').split(' ')[0];
                const checks = [
                  ['Email address', applicant?.emailVerified ? 'Verified' : 'Not verified', Boolean(applicant?.emailVerified)],
                  ['Account', label(applicant?.status), applicant?.status === 'active'],
                  ['Current role', label(applicant?.role), status !== 'pending' || applicant?.role === 'user'],
                  ['Applied', formatDate(application.createdAt), Boolean(application.createdAt)],
                ];
                const passed = checks.filter(([, , ok]) => ok).length;
                const emailMissing = !applicant?.emailVerified;
                const next = passed === checks.length
                  ? 'Everything checks out. You can approve this application.'
                  : emailMissing ? `Wait for ${first} to verify, then approve.` : 'Review the account details before deciding.';
                const open = (action) => openDecision(action, application);
                return <aside className="wc-stf2-panel" aria-label={`Application from ${applicant?.name || 'applicant'}`}>
                  <div className="wc-stf2-panel-top">
                    <span className="wc-stf2-avatar big" style={{ '--hue': hueOf(applicant?.name) }} aria-hidden="true">{initialsOf(applicant?.name || applicant?.email)}</span>
                    <div><h2>{applicant?.name || 'Unavailable user'}</h2><p>{applicant?.email || '—'}</p></div>
                    {status === 'pending' && <span className={`wc-stf2-chip ${passed === checks.length ? 'ready' : ''}`}>{passed === checks.length ? 'Ready' : 'Needs review'}</span>}
                  </div>

                  <button type="button" className="wc-staff-button secondary" onClick={() => setDetails(application)}>Details</button>

                  {status === 'pending' && <>
                    <div className="wc-stf2-checks">
                      <div className="wc-stf2-checks-head"><span>Before you decide</span><b>{passed} of {checks.length} checks passed</b></div>
                      <div className="wc-stf2-bars" aria-hidden="true">{checks.map(([name, , ok]) => <i key={name} className={ok ? 'ok' : 'warn'} />)}</div>
                      <p><strong>Suggested next step:</strong> {next}</p>
                      <ul>{checks.map(([name, value, ok]) => <li key={name}>
                        <span className={`wc-stf2-tick ${ok ? 'ok' : 'warn'}`} aria-hidden="true">{ok ? <Check size={13} /> : <Clock size={13} />}</span>
                        <span>{name}</span><b className={ok ? '' : 'warn'}>{value}</b>
                      </li>)}</ul>
                    </div>
                    {emailMissing && <div className="wc-stf2-warning"><AlertCircle size={15} aria-hidden="true" /><span><strong>Email not verified yet.</strong> We can’t be sure this address belongs to them. You can still approve, but waiting until they verify is safer.</span></div>}
                    <div className="wc-stf2-actions">
                      <button type="button" className="wc-staff-button danger-outline" disabled={actionBusy || mutationBlocked} onClick={() => open('reject')}>Reject</button>
                      <button type="button" className="wc-staff-button primary" disabled={actionBusy || mutationBlocked} onClick={() => open('approve')}><ShieldCheck size={14} /> {passed === checks.length ? 'Approve' : 'Approve anyway'}</button>
                    </div>
                  </>}

                  {status === 'approved' && <>
                    <dl className="wc-stf2-facts">
                      <div><dt>Approved</dt><dd>{formatDate(application.reviewedAt)}</dd></div>
                      <div><dt>Account</dt><dd>{applicant ? `${label(applicant.role)} / ${label(applicant.status)}` : 'Unavailable'}</dd></div>
                      {applicant?.probation && <div><dt>Probation</dt><dd>{describeProbationProgress(applicant.probation)}</dd></div>}
                    </dl>
                    {isHistorical && <div className="wc-stf2-warning"><AlertCircle size={15} aria-hidden="true" /><span><strong>Historical approval.</strong> {applicant ? `Their current account is ${label(applicant.role)} / ${label(applicant.status)}.` : 'The applicant is no longer available.'}</span></div>}
                    <div className="wc-stf2-actions">
                      {isCurrentAuthority
                        ? <button type="button" className="wc-staff-button danger-outline" disabled={actionBusy || mutationBlocked} onClick={() => open('demote')}><UserMinus size={14} /> Demote Moderator</button>
                        : <span className="wc-stf2-muted">No demotion action</span>}
                    </div>
                  </>}

                  {status === 'rejected' && <>
                    <dl className="wc-stf2-facts">
                      <div><dt>Rejected</dt><dd>{formatDate(application.reviewedAt)}</dd></div>
                      <div><dt>Applied</dt><dd>{formatDate(application.createdAt)}</dd></div>
                    </dl>
                    <div className="wc-stf2-reason"><strong>Reason</strong><span>{application.rejectionReason || '—'}</span></div>
                  </>}

                  {applicant && <button type="button" className="wc-stf2-link" onClick={() => onNavigate?.('users')}>Open {applicant.name?.split(' ')[0] || 'their'}’s user account <ArrowRight size={14} aria-hidden="true" /></button>}
                </aside>;
              })()}
            </div>
          )}

      {details && (
        <ApplicationDetailsDialog
          application={details}
          canDecide={status === 'pending' && !actionBusy && !mutationBlocked}
          onClose={() => setDetails(null)}
          onDecide={(action) => { setDetails(null); openDecision(action, details); }}
        />
      )}
      {dialog && <DecisionDialog action={dialog.action} application={dialog.application} busy={actionBusy} blocked={mutationBlocked} error={actionError} onCancel={() => { if (!actionBusy) setDialog(null); }} onConfirm={confirmAction} />}
    </div>
  );
}
