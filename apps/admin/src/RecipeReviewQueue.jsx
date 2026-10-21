import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ClipboardCheck, X } from 'lucide-react';
import { RECIPE_REVIEW_REJECTION_MAX_CHARS, FREE_TEXT_MIN, validateFreeText } from '@wecooked/contracts';
import { ApiError } from './apiClient.js';
import {
  approveRecipeReview,
  getRecipe,
  listRecipeReviewQueue,
  rejectRecipeReview,
} from './recipeApi.js';
import { REVIEW_REASON_PRESETS, appendPreset } from './reviewReasonPresets.js';
import { staffErrorMessage } from './staffErrorMessage.js';

function formatDate(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function ingredientLine(entry) {
  const amount = [entry.quantity, entry.unit].filter((part) => part !== null && part !== undefined && part !== '').join(' ');
  const name = entry.ingredient?.name || 'Unknown ingredient';
  return `${amount ? `${amount} ` : ''}${name}${entry.note ? `, ${entry.note}` : ''}${entry.optional ? ' (optional)' : ''}`;
}

function ReviewDialog({ item, onClose, onDecided, onAuthorityLost }) {
  const [state, setState] = useState({ status: 'loading', recipe: null, error: '' });
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const flight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getRecipe(item.id)
      .then((recipe) => { if (!cancelled) setState({ status: 'ready', recipe, error: '' }); })
      .catch((requestError) => {
        if (cancelled) return;
        if (requestError instanceof ApiError && requestError.isForbidden) onAuthorityLost?.();
        setState({ status: 'error', recipe: null, error: staffErrorMessage(requestError, 'This recipe could not be loaded.') });
      });
    return () => { cancelled = true; };
  }, [item.id, onAuthorityLost]);

  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [busy, onClose]);

  const recipe = state.recipe;
  // Publishing needs a photo. A recipe submitted before that rule cannot be approved, only sent back.
  const missingPhoto = Boolean(recipe) && !recipe.imageUrl;
  const trimmedReason = reason.trim();
  const [reasonProblem] = !trimmedReason ? []
    : trimmedReason.length < FREE_TEXT_MIN.rejectionReason ? [`Write at least ${FREE_TEXT_MIN.rejectionReason} characters.`]
    : validateFreeText(trimmedReason, { requireLetter: true, allowNewlines: true, quality: true, maxWord: 45 });

  async function decide(kind) {
    if (flight.current || !recipe) return;
    if (kind === 'reject' && (!trimmedReason || reasonProblem || trimmedReason.length > RECIPE_REVIEW_REJECTION_MAX_CHARS)) return;
    flight.current = true; setBusy(true); setError('');
    try {
      // The decision is bound to the exact version that was read.
      if (kind === 'approve') await approveRecipeReview(recipe.id, recipe.updatedAt);
      else await rejectRecipeReview(recipe.id, recipe.updatedAt, trimmedReason);
      onDecided(kind === 'approve' ? `${recipe.title} was approved and published.` : `${recipe.title} was returned to its author with your feedback.`);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.isForbidden) onAuthorityLost?.();
      setError(requestError?.code === 'RECIPE_EDIT_CONFLICT'
        ? 'This recipe changed after you opened it. Close and open it again to review the latest version.'
        : staffErrorMessage(requestError, 'The decision could not be saved. Try again.'));
    } finally { flight.current = false; setBusy(false); }
  }

  return (
    <div className="wc-staff-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div className="wc-staff-modal wc-review-dialog" role="dialog" aria-modal="true" aria-labelledby="review-dialog-title">
        <button type="button" className="wc-staff-modal-close" onClick={onClose} disabled={busy} aria-label="Close dialog"><X size={18} /></button>
        <h2 id="review-dialog-title">{item.title}</h2>
        <p className="wc-review-dialog__meta">
          Submitted by <strong>{item.submittedBy?.name || 'a moderator'}</strong> on {formatDate(item.submittedAt)}
        </p>

        {state.status === 'loading' && <p className="wc-staff-details__legacy">Loading recipe…</p>}
        {state.status === 'error' && <div className="wc-staff-alert" role="alert"><AlertCircle size={15} /> {state.error}</div>}

        {recipe && (
          <div className="wc-review-dialog__body">
            <dl className="wc-staff-details__facts">
              <div><dt>Region</dt><dd>{recipe.region || '—'}</dd></div>
              <div><dt>Category</dt><dd>{recipe.category || '—'}</dd></div>
              <div><dt>Difficulty</dt><dd>{recipe.difficulty || '—'}</dd></div>
              <div><dt>Servings</dt><dd>{recipe.servings ?? '—'}</dd></div>
              <div><dt>Prep / cook</dt><dd>{recipe.prepTimeMinutes ?? '—'} min / {recipe.cookTimeMinutes ?? '—'} min</dd></div>
              <div><dt>Dietary</dt><dd>{recipe.dietaryTags?.length ? recipe.dietaryTags.join(', ') : '—'}</dd></div>
            </dl>
            {recipe.imageUrl
              ? <img className="wc-review-dialog__image" src={recipe.imageUrl} alt={`${recipe.title}`} loading="lazy" referrerPolicy="no-referrer" />
              : <div className="wc-staff-alert" role="alert"><AlertCircle size={15} /> This recipe has no photo, and a recipe needs one to be published. It can’t be approved — send it back and ask the author to add a photo.</div>}
            <h3>Description</h3>
            <p className="wc-staff-details__statement">{recipe.description || '—'}</p>
            <h3>Ingredients</h3>
            <ul className="wc-review-dialog__list">
              {(recipe.ingredients || []).map((entry, index) => <li key={`${entry.ingredient?.id || 'x'}-${index}`}>{ingredientLine(entry)}</li>)}
            </ul>
            <h3>Instructions</h3>
            <ol className="wc-review-dialog__list">
              {(recipe.steps || []).map((step) => <li key={step.order}>{step.text}</li>)}
            </ol>
          </div>
        )}

        {rejecting && (
          <div className="wc-staff-reason-field">
            <label htmlFor="review-rejection-reason">What should the author change?</label>
            <div className="wc-review-presets" role="group" aria-label="Common feedback">
              {REVIEW_REASON_PRESETS.map((preset) => (
                <button key={preset} type="button" className="wc-staff-button secondary" disabled={busy}
                  onClick={() => setReason((current) => appendPreset(current, preset))}>{preset}</button>
              ))}
            </div>
            <textarea
              id="review-rejection-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={RECIPE_REVIEW_REJECTION_MAX_CHARS}
              rows={4}
              autoFocus
              disabled={busy}
            />
            <span>{reason.length}/{RECIPE_REVIEW_REJECTION_MAX_CHARS} characters</span>
            {reasonProblem && <span role="alert">{reasonProblem}</span>}
          </div>
        )}
        {error && <div className="wc-staff-alert" role="alert"><AlertCircle size={15} /> {error}</div>}

        <div className="wc-staff-modal-actions">
          <button type="button" className="wc-staff-button secondary" onClick={onClose} disabled={busy}>Close</button>
          {recipe && !rejecting && <>
            <button type="button" className="wc-staff-button danger" onClick={() => { if (missingPhoto && !reason) setReason(REVIEW_REASON_PRESETS[0]); setRejecting(true); }} disabled={busy}>Request changes</button>
            <button type="button" className="wc-staff-button primary" onClick={() => decide('approve')} disabled={busy || missingPhoto} title={missingPhoto ? 'Add a photo first — send this back to the author.' : undefined}>
              <CheckCircle2 size={14} /> {busy ? 'Working…' : 'Approve and publish'}
            </button>
          </>}
          {recipe && rejecting && <>
            <button type="button" className="wc-staff-button secondary" onClick={() => { setRejecting(false); setReason(''); setError(''); }} disabled={busy}>Back</button>
            <button type="button" className="wc-staff-button danger" onClick={() => decide('reject')} disabled={busy || !trimmedReason || Boolean(reasonProblem)}>
              {busy ? 'Working…' : 'Send back to author'}
            </button>
          </>}
        </div>
      </div>
    </div>
  );
}

// Admin-only. Lists probation moderators' recipes waiting for a decision. Renders nothing
// when the queue is empty and healthy so the Recipes tab stays uncluttered.
export default function RecipeReviewQueue({ onCountChange, onAuthorityLost }) {
  const [state, setState] = useState({ items: [], total: 0, loading: true, error: '' });
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState('');
  const countRef = useRef(onCountChange);
  countRef.current = onCountChange;

  const load = useCallback(() => {
    let cancelled = false;
    setState((current) => ({ ...current, loading: true, error: '' }));
    listRecipeReviewQueue({ page: 1, limit: 20 })
      .then(({ recipes, pagination }) => {
        if (cancelled) return;
        const total = pagination?.total ?? recipes.length;
        setState({ items: recipes, total, loading: false, error: '' });
        countRef.current?.(total);
      })
      .catch((requestError) => {
        if (cancelled) return;
        if (requestError instanceof ApiError && requestError.isForbidden) onAuthorityLost?.();
        setState((current) => ({ ...current, loading: false, error: staffErrorMessage(requestError, 'The review queue could not be loaded.') }));
      });
    return () => { cancelled = true; };
  }, [onAuthorityLost]);

  useEffect(() => load(), [load]);

  if (state.loading && !state.items.length && !state.error) return null;
  if (!state.error && !state.items.length && !notice) return null;

  return (
    <section className="wc-review-queue" aria-labelledby="review-queue-title">
      <header>
        <ClipboardCheck size={18} aria-hidden="true" />
        <h2 id="review-queue-title">Recipes awaiting review{state.total ? ` (${state.total})` : ''}</h2>
      </header>
      {notice && <div className="wc-rcp-notice" role="status">{notice}</div>}
      {state.error && <div className="wc-staff-alert" role="alert"><AlertCircle size={15} /> {state.error} <button type="button" className="wc-staff-button secondary" onClick={load}>Retry</button></div>}
      {state.items.length > 0 && (
        <ul className="wc-review-queue__list">
          {state.items.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <span>by {item.submittedBy?.name || 'a moderator'} · submitted {formatDate(item.submittedAt)}</span>
              </div>
              <button type="button" className="wc-staff-button primary" onClick={() => setSelected(item)}>Review</button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <ReviewDialog
          item={selected}
          onClose={() => setSelected(null)}
          onAuthorityLost={onAuthorityLost}
          onDecided={(message) => { setSelected(null); setNotice(message); load(); }}
        />
      )}
    </section>
  );
}
