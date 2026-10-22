import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, EyeOff, Flag, ImageOff, RotateCcw, X } from 'lucide-react';
import { ApiError } from './apiClient.js';
import {
  MODERATION_FILTERS, REPORT_REASON_LABELS,
  dismissReports, getModerationPost, listModerationPosts, removeComment, removePost, restoreComment, restorePost,
} from './communityModerationApi.js';
import { REMOVAL_REASON_MAX_CHARS, removalReasonProblem } from './communityModerationRules.js';
import ManagementPagination from './ManagementPagination.jsx';
import { staffErrorMessage } from './staffErrorMessage.js';

const PAGE_SIZE = 20;

function formatDate(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function ReasonForm({ label, busy, onCancel, onSubmit, submitLabel }) {
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  const problem = removalReasonProblem(reason);
  return (
    <div className="wc-staff-reason-field">
      <label htmlFor="community-removal-reason">{label}</label>
      <textarea
        id="community-removal-reason"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        maxLength={REMOVAL_REASON_MAX_CHARS}
        rows={3}
        autoFocus
        disabled={busy}
      />
      <span>{reason.length}/{REMOVAL_REASON_MAX_CHARS} characters</span>
      {problem && <span role="alert">{problem}</span>}
      <div className="wc-staff-modal-actions">
        <button type="button" className="wc-staff-button secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="wc-staff-button danger" disabled={busy || !trimmed || Boolean(problem)} onClick={() => onSubmit(trimmed)}>
          {busy ? 'Working…' : submitLabel}
        </button>
      </div>
    </div>
  );
}

function PostDialog({ summary, onClose, onChanged, onAuthorityLost }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null); // { kind: 'post' } | { kind: 'comment', id }
  const flight = useRef(false);

  const fail = useCallback((requestError, fallback) => {
    if (requestError instanceof ApiError && requestError.isForbidden) onAuthorityLost?.();
    setError(staffErrorMessage(requestError, fallback));
  }, [onAuthorityLost]);

  useEffect(() => {
    let cancelled = false;
    getModerationPost(summary.id)
      .then((result) => { if (!cancelled) setDetail(result); })
      .catch((requestError) => { if (!cancelled) fail(requestError, 'This post could not be loaded.'); });
    return () => { cancelled = true; };
  }, [summary.id, fail]);

  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [busy, onClose]);

  async function run(action, fallback) {
    if (flight.current) return;
    flight.current = true; setBusy(true); setError('');
    try {
      setDetail(await action());
      setRemoving(null);
      onChanged();
    } catch (requestError) {
      fail(requestError, fallback);
    } finally { flight.current = false; setBusy(false); }
  }

  const post = detail?.post;
  const openReports = detail?.reports.filter((report) => report.status === 'open') || [];

  return (
    <div className="wc-staff-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div className="wc-staff-modal wc-review-dialog" role="dialog" aria-modal="true" aria-labelledby="community-dialog-title">
        <button type="button" className="wc-staff-modal-close" onClick={onClose} disabled={busy} aria-label="Close dialog"><X size={18} /></button>
        <h2 id="community-dialog-title">Community post</h2>
        {!detail && !error && <p className="wc-staff-details__legacy">Loading post…</p>}
        {error && <div className="wc-staff-alert" role="alert"><AlertCircle size={15} /> {error}</div>}

        {post && (
          <div className="wc-review-dialog__body">
            <p className="wc-review-dialog__meta">
              By <strong>{post.author.name || 'Unknown user'}</strong> · {formatDate(post.createdAt)}
              {post.removed && <> · <strong>Removed</strong> {formatDate(post.removedAt)}{post.removedBy?.name ? ` by ${post.removedBy.name}` : ''}</>}
            </p>
            <p className="wc-staff-details__statement">{post.caption}</p>
            {post.recipe && <figure className="wc-community-photo">
              {post.recipe.imageUrl
                ? <img src={post.recipe.imageUrl} alt={`Photo of ${post.recipe.title}`} loading="lazy" />
                : <div className="wc-community-photo-empty"><ImageOff size={22} aria-hidden="true" /> No photo</div>}
              <figcaption>Attached recipe: <strong>{post.recipe.title}</strong></figcaption>
            </figure>}
            {post.removed && post.removalReason && <p className="wc-staff-details__legacy">Removal reason: {post.removalReason}</p>}

            <h3>Reports ({openReports.length} open)</h3>
            {detail.reports.length === 0
              ? <p className="wc-staff-details__legacy">No one has reported this post.</p>
              : <ul className="wc-review-dialog__list">
                {detail.reports.map((report) => (
                  <li key={report.id}>
                    <strong>{REPORT_REASON_LABELS[report.reason] || report.reason}</strong>
                    {report.targetType === 'comment' ? ' (on a comment)' : ''}
                    {' '}— {report.reporter.name || 'a user'}, {formatDate(report.createdAt)}
                    {report.status !== 'open' ? ` · ${report.status}` : ''}
                    {report.note ? `: ${report.note}` : ''}
                  </li>
                ))}
              </ul>}

            <h3>Comments ({post.commentCount})</h3>
            {detail.comments.length === 0
              ? <p className="wc-staff-details__legacy">No comments.</p>
              : <ul className="wc-review-dialog__list">
                {detail.comments.map((comment) => (
                  <li key={comment.id}>
                    <strong>{comment.author.name || 'Unknown user'}</strong>, {formatDate(comment.createdAt)}
                    {comment.openReportCount > 0 && <> · <Flag size={12} aria-hidden="true" /> {comment.openReportCount} open report{comment.openReportCount === 1 ? '' : 's'}</>}
                    <br />
                    {comment.removed
                      ? <em>Removed{comment.removalReason ? `: ${comment.removalReason}` : ''}</em>
                      : comment.body}
                    {' '}
                    {comment.removed
                      ? <button type="button" className="wc-staff-button secondary" disabled={busy}
                        onClick={() => run(() => restoreComment(comment.id), 'The comment could not be restored.')}>Restore</button>
                      : <button type="button" className="wc-staff-button danger" disabled={busy}
                        onClick={() => setRemoving({ kind: 'comment', id: comment.id })}>Remove</button>}
                    {removing?.kind === 'comment' && removing.id === comment.id && (
                      <ReasonForm
                        label="Why is this comment being removed?"
                        busy={busy}
                        submitLabel="Remove comment"
                        onCancel={() => setRemoving(null)}
                        onSubmit={(reason) => run(() => removeComment(comment.id, reason), 'The comment could not be removed.')}
                      />
                    )}
                  </li>
                ))}
              </ul>}
          </div>
        )}

        {post && removing?.kind === 'post' && (
          <ReasonForm
            label="Why is this post being removed? The author's post disappears for everyone."
            busy={busy}
            submitLabel="Remove post"
            onCancel={() => setRemoving(null)}
            onSubmit={(reason) => run(() => removePost(post.id, reason), 'The post could not be removed.')}
          />
        )}

        <div className="wc-staff-modal-actions">
          <button type="button" className="wc-staff-button secondary" onClick={onClose} disabled={busy}>Close</button>
          {post && !removing && openReports.length > 0 && (
            <button type="button" className="wc-staff-button secondary" disabled={busy}
              onClick={() => run(() => dismissReports(post.id), 'The reports could not be dismissed.')}>
              <CheckCircle2 size={14} /> Dismiss reports
            </button>
          )}
          {post && !removing && (post.removed
            ? <button type="button" className="wc-staff-button primary" disabled={busy}
              onClick={() => run(() => restorePost(post.id), 'The post could not be restored.')}>
              <RotateCcw size={14} /> Restore post
            </button>
            : <button type="button" className="wc-staff-button danger" disabled={busy} onClick={() => setRemoving({ kind: 'post' })}>
              <EyeOff size={14} /> Remove post
            </button>)}
        </div>
      </div>
    </div>
  );
}

// Admin-only review of Community content: reported posts first, plus every post and removed ones.
export default function CommunityTab({ onAuthorityLost }) {
  const [filter, setFilter] = useState('reported');
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ posts: [], pagination: null, loading: true, error: '' });
  const [selected, setSelected] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((current) => ({ ...current, loading: true, error: '' }));
    listModerationPosts({ status: filter, page, limit: PAGE_SIZE })
      .then(({ posts, pagination }) => { if (!cancelled) setState({ posts, pagination, loading: false, error: '' }); })
      .catch((requestError) => {
        if (cancelled) return;
        if (requestError instanceof ApiError && requestError.isForbidden) onAuthorityLost?.();
        setState((current) => ({ ...current, loading: false, error: staffErrorMessage(requestError, 'Community posts could not be loaded.') }));
      });
    return () => { cancelled = true; };
  }, [filter, page, reloadKey, onAuthorityLost]);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  return (
    <div className="wc-dashboard wc-management-page wc-community-page">
      <header className="wc-page-head wc-dashboard-header">
        <div className="wc-page-head-copy">
          <p className="wc-page-eyebrow">Management</p>
          <h1>Community</h1>
          <p>Review reported posts and comments. Removed content disappears for every user and can be restored.</p>
        </div>
      </header>

      <div className="wc-toolbar">
        <div className="wc-seg-tabs" role="group" aria-label="Post filter">
          {MODERATION_FILTERS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={filter === id}
              onClick={() => { setFilter(id); setPage(1); }}>{label}</button>
          ))}
        </div>
      </div>

      {state.error && <div className="wc-staff-alert" role="alert"><AlertCircle size={15} /> {state.error} <button type="button" className="wc-staff-button secondary" onClick={reload}>Retry</button></div>}
      {state.loading && !state.posts.length && <div className="wc-dashboard-state" role="status">Loading posts…</div>}
      {!state.loading && !state.error && state.posts.length === 0 && (
        <div className="wc-dashboard-state">{filter === 'reported' ? 'No open reports. Nothing needs review.' : 'No posts to show.'}</div>
      )}

      {state.posts.length > 0 && (
        <ul className="wc-review-queue__list" aria-busy={state.loading}>
          {state.posts.map((item) => (
            <li key={item.id}>
              {item.recipe?.imageUrl && <img className="wc-community-thumb" src={item.recipe.imageUrl} alt="" loading="lazy" />}
              <div>
                <strong>{item.caption.length > 120 ? `${item.caption.slice(0, 120)}…` : item.caption}</strong>
                <span>
                  by {item.author.name || 'Unknown user'} · {formatDate(item.createdAt)}
                  {item.openReportCount > 0 && ` · ${item.openReportCount} open report${item.openReportCount === 1 ? '' : 's'}`}
                  {item.removed && ' · Removed'}
                </span>
              </div>
              <button type="button" className="wc-staff-button primary" onClick={() => setSelected(item)}>Review</button>
            </li>
          ))}
        </ul>
      )}

      {state.pagination && state.pagination.totalPages > 1 && (
        <ManagementPagination pagination={state.pagination} noun="post" onPageChange={setPage} />
      )}

      {selected && (
        <PostDialog
          summary={selected}
          onClose={() => setSelected(null)}
          onChanged={reload}
          onAuthorityLost={onAuthorityLost}
        />
      )}
    </div>
  );
}
