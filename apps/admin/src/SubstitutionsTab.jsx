import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search, Plus, Pencil, X, Check, AlertCircle, Replace,
  Archive, ArchiveRestore,
} from 'lucide-react';
import { ApiError } from './apiClient.js';
import {
  listSubstitutions, listExactSubstitutionPair, createSubstitution, updateSubstitution,
  archiveSubstitution, restoreSubstitution,
} from './substitutionApi.js';
import { listIngredients } from './ingredientApi.js';
import {
  SUBSTITUTION_STATUS_FILTERS, SUBSTITUTION_SORTS,
  MAX_CONTEXTS, MAX_CONTEXT_LENGTH, MAX_NOTES_LENGTH,
} from './substitutionOptions.js';
import ManagementPagination from './ManagementPagination.jsx';
import { Card } from './components/ui/card.jsx';

export { ApiError };

const PAGE_LIMIT = 20;
const INGREDIENT_PICKER_LIMIT = 10;
const DUPLICATE_LOOKUP_DEADLINE_MS = 5000;

// Turns any thrown error into one safe, human sentence. Backend `AppError`
// messages are already safe to show (the API maps Mongo internals like E11000
// to stable codes/messages first); our ApiError network message is ours;
// anything else collapses to a generic line. Same helper shape as
// IngredientsTab.
function toMessage(err) {
  if (err instanceof ApiError) {
    if (err.isNetworkError) return err.message;
    if (err.isUnauthorized) return 'Your session has expired. Please sign in again.';
    if (err.isForbidden) {
      return err.message || 'Your account does not have permission to do that.';
    }
    // 404 / 409 / 400-non-validation all carry a safe backend message.
    return err.message;
  }
  return 'Something went wrong. Please try again.';
}

function arraysEqual(a = [], b = []) {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

// contexts + aliases share the same "comma-separated free text" entry style.
export function parseContexts(text = '') {
  return text
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
}

// Maps backend VALIDATION_ERROR details ([{ field, message }]) onto the form's
// fields. Field paths (see validate.middleware.js) look like
// "sourceIngredientId", "ratio.substituteAmount", "contexts.0", "notes".
export function substitutionFieldErrorsFromDetails(details = []) {
  const out = {};
  for (const d of details) {
    const field = String(d.field || '');
    if (field === 'sourceIngredientId') out.source = d.message;
    else if (field === 'substituteIngredientId') out.substitute = d.message;
    else if (field.startsWith('ratio')) out.ratio = d.message;
    else if (field.startsWith('contexts')) out.contexts = d.message;
    else if (field === 'notes') out.notes = d.message;
  }
  return out;
}

export function clearSubstitutionFieldErrors(errors, fields) {
  const next = { ...errors };
  for (const field of fields) delete next[field];
  return next;
}

function ratiosEqual(a, b) {
  return a.sourceAmount === b.sourceAmount && a.substituteAmount === b.substituteAmount;
}

function formatRatio(ratio) {
  if (!ratio) return '—';
  return `${ratio.sourceAmount} : ${ratio.substituteAmount}`;
}

function duplicateSignature(sourceId, substituteId, currentId) {
  return `${sourceId}\u0000${substituteId}\u0000${currentId || 'create'}`;
}

async function exactDuplicateLookup(sourceId, substituteId, currentId) {
  let deadlineTimer;
  const deadline = new Promise((_, reject) => {
    deadlineTimer = setTimeout(() => reject(new Error('DUPLICATE_LOOKUP_TIMEOUT')), DUPLICATE_LOOKUP_DEADLINE_MS);
  });

  try {
    const result = await Promise.race([
      listExactSubstitutionPair(sourceId, substituteId),
      deadline,
    ]);
    const match = result[0] || null;
    if (!match || match.id === currentId) return null;
    return match;
  } finally {
    clearTimeout(deadlineTimer);
  }
}

// A finite number strictly greater than zero — mirrors the backend
// ratioAmountSchema so the admin gets immediate feedback, without changing the
// authoritative check.
export function isPositiveAmount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}

export function validateSubstitutionForm(form) {
  const errors = {};
  if (!form.source) errors.source = 'Choose a source ingredient.';
  if (!form.substitute) errors.substitute = 'Choose a substitute ingredient.';
  if (form.source && form.substitute && form.source.id === form.substitute.id) {
    errors.substitute = 'Source and substitute must be different ingredients.';
  }
  if (!isPositiveAmount(form.sourceAmount) || !isPositiveAmount(form.substituteAmount)) {
    errors.ratio = 'Ratio must be greater than 0.';
  }

  const contexts = parseContexts(form.contextsText);
  if (contexts.length > MAX_CONTEXTS) {
    errors.contexts = `You can add up to ${MAX_CONTEXTS} contexts.`;
  } else if (contexts.some((context) => context.length > MAX_CONTEXT_LENGTH)) {
    errors.contexts = `Each context must be ${MAX_CONTEXT_LENGTH} characters or fewer.`;
  }

  if (String(form.notes ?? '').trim().length > MAX_NOTES_LENGTH) {
    errors.notes = `Notes must be ${MAX_NOTES_LENGTH} characters or fewer.`;
  }
  if (form.isActive !== undefined && typeof form.isActive !== 'boolean') {
    errors.isActive = 'Choose a valid status.';
  }
  return errors;
}

export function substitutionFormValues(form) {
  return {
    sourceIngredientId: form.source.id,
    substituteIngredientId: form.substitute.id,
    ratio: {
      sourceAmount: Number(form.sourceAmount),
      substituteAmount: Number(form.substituteAmount),
    },
    contexts: parseContexts(form.contextsText),
    notes: String(form.notes ?? '').trim(),
  };
}

// ---------------------------------------------------------------------------
// Ingredient picker
//
// Substitutions reference canonical Ingredients by public id. The admin never
// types a Mongo id — this combobox searches the Ingredient REST API by name
// and hands back a { id, name } pair. In edit mode the current value comes
// straight from the substitution serializer's inlined { id, name }, so no
// fetch is needed to show it.
//
// `searchStatus` controls which ingredients the search offers:
//   - 'active' (default) — create / relationship-replacement, because the
//     backend rejects a substitution that references an archived ingredient
//     on create or reactivation (INGREDIENT_INACTIVE).
//   - 'all' — list filters, so an admin can narrow the Archived / All views to
//     a specific archived ingredient when cleaning those relationships up.
//     Archived hits are labelled so the admin is never misled into thinking
//     one is active.
// ---------------------------------------------------------------------------
function IngredientPicker({
  value,
  onChange,
  placeholder = 'Search ingredients…',
  ariaLabel,
  ariaInvalid = false,
  ariaDescribedBy,
  autoFocus = false,
  compact = false,
  disabled = false,
  searchStatus = 'active',
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Monotonic request id — a slow earlier search must never overwrite a newer
  // result (same stale-request guard as useSubstitutions below).
  const reqIdRef = useRef(0);
  const blurTimerRef = useRef(null);

  useEffect(() => {
    if (!open || value) return undefined;
    let cancelled = false;
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError(null);

    const run = async () => {
      try {
        const { ingredients } = await listIngredients({
          search: query.trim() || undefined,
          status: searchStatus,
          sort: 'nameAsc',
          page: 1,
          limit: INGREDIENT_PICKER_LIMIT,
        });
        if (cancelled || reqId !== reqIdRef.current) return;
        setResults(ingredients);
        setLoading(false);
      } catch (err) {
        if (cancelled || reqId !== reqIdRef.current) return;
        setResults([]);
        setError(toMessage(err));
        setLoading(false);
      }
    };

    const timer = setTimeout(run, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, open, value, searchStatus]);

  useEffect(() => () => clearTimeout(blurTimerRef.current), []);

  const select = (ing) => {
    onChange({ id: ing.id, name: ing.name });
    setOpen(false);
    setQuery('');
    setResults([]);
  };

  const clear = () => {
    onChange(null);
    setQuery('');
    setOpen(false);
  };

  if (value) {
    return (
      <div
        className={`wc-sub-picker ${compact ? 'compact' : ''}`}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
      >
        <div className="wc-sub-picker-selected">
          <span className="wc-sub-picker-name">{value.name}</span>
          {!disabled && (
            <button
              type="button"
              className="wc-sub-picker-clear"
              onClick={clear}
              aria-label={`Clear ${ariaLabel || 'ingredient'}`}
              aria-describedby={ariaDescribedBy}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`wc-sub-picker ${compact ? 'compact' : ''}`}
      aria-invalid={ariaInvalid}
      aria-describedby={ariaDescribedBy}
    >
      <div className="wc-sub-picker-input">
        <Search size={14} />
        <input
          type="text"
          value={query}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
          autoFocus={autoFocus}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onBlur={() => {
            // Delay so an option's onMouseDown/onClick still registers.
            blurTimerRef.current = setTimeout(() => setOpen(false), 150);
          }}
        />
      </div>

      {open && (
        <div className="wc-sub-picker-menu" role="listbox">
          {loading ? (
            <div className="wc-sub-picker-note">Searching…</div>
          ) : error ? (
            <div className="wc-sub-picker-note error">
              <AlertCircle size={13} /> {error}
            </div>
          ) : results.length === 0 ? (
            <div className="wc-sub-picker-note">
              {searchStatus === 'active' ? 'No active ingredients' : 'No ingredients'}
              {query.trim() ? ' match.' : ' found.'}
            </div>
          ) : (
            results.map((ing) => (
              <button
                type="button"
                key={ing.id}
                role="option"
                aria-selected="false"
                className="wc-sub-picker-option"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => select(ing)}
              >
                <span>{ing.name}</span>
                {ing.isActive === false && (
                  <span className="wc-sub-picker-opt-tag">archived</span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data hook
// ---------------------------------------------------------------------------
function useSubstitutions() {
  const [filters, setFilters] = useState({
    source: null, // { id, name } | null
    substitute: null, // { id, name } | null
    context: '',
    status: 'active',
    sort: 'newest',
    page: 1,
  });
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState({
    items: [],
    pagination: null,
    loading: true,
    error: null,
  });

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
        const { substitutions, pagination } = await listSubstitutions({
          sourceIngredientId: filters.source?.id || undefined,
          substituteIngredientId: filters.substitute?.id || undefined,
          context: filters.context.trim() || undefined,
          status: filters.status,
          sort: filters.sort,
          page: filters.page,
          limit: PAGE_LIMIT,
        });
        if (!cancelled) {
          setState({ items: substitutions, pagination, loading: false, error: null });
        }
      } catch (err) {
        if (!cancelled) {
          setState({ items: [], pagination: null, loading: false, error: toMessage(err) });
        }
      }
    };

    // Debounce so typing in the context box doesn't fire a request per keystroke.
    const timer = setTimeout(run, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filters, nonce]);

  const create = useCallback(
    async (values) => {
      await createSubstitution(values);
      reload();
    },
    [reload],
  );

  const update = useCallback(
    async (id, patch) => {
      await updateSubstitution(id, patch);
      reload();
    },
    [reload],
  );

  const archive = useCallback(
    async (id) => {
      await archiveSubstitution(id);
      reload();
    },
    [reload],
  );

  const restore = useCallback(
    async (id) => {
      await restoreSubstitution(id);
      reload();
    },
    [reload],
  );

  return { filters, patchFilters, ...state, reload, create, update, archive, restore };
}

// ---------------------------------------------------------------------------
// Tab
// ---------------------------------------------------------------------------
export default function SubstitutionsTab({ canWrite = false, onAuthorityLost }) {
  const {
    filters, patchFilters, items, pagination, loading, error,
    reload, create, update, archive, restore,
  } = useSubstitutions();

  const [modal, setModal] = useState(null); // null | 'new' | substitution object
  const [confirmArchiveId, setConfirmArchiveId] = useState(null);
  const [rowError, setRowError] = useState(null); // { id, message }
  const [busyRowId, setBusyRowId] = useState(null); // a row mutation is in flight
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!loading && pagination && filters.page > Math.max(pagination.totalPages, 1)) {
      patchFilters({ page: Math.max(pagination.totalPages, 1) });
    }
  }, [filters.page, loading, pagination, patchFilters]);

  const hasFilters = Boolean(
    filters.source || filters.substitute || filters.context || filters.status !== 'active',
  );
  const activeFilters = [
    filters.source && { key: 'source', label: `Source: ${filters.source.name}`, patch: { source: null } },
    filters.substitute && { key: 'substitute', label: `Substitute: ${filters.substitute.name}`, patch: { substitute: null } },
    filters.context.trim() && { key: 'context', label: `Context: ${filters.context.trim()}`, patch: { context: '' } },
    filters.status !== 'active' && {
      key: 'status',
      label: `Status: ${SUBSTITUTION_STATUS_FILTERS.find((status) => status.value === filters.status)?.label || filters.status}`,
      patch: { status: 'active' },
    },
  ].filter(Boolean);
  const clearFilters = () => patchFilters({ source: null, substitute: null, context: '', status: 'active' });

  // Serializes row mutations and blocks a double-submit: a second click while a
  // request is already in flight is ignored rather than firing a duplicate
  // archive/restore.
  const runRowAction = async (id, action, successMessage) => {
    if (busyRowId) return;
    setRowError(null);
    setNotice('');
    setBusyRowId(id);
    try {
      await action();
      setNotice(successMessage);
    } catch (err) {
      if (err instanceof ApiError && err.isForbidden) onAuthorityLost?.();
      setRowError({ id, message: toMessage(err) });
    } finally {
      setBusyRowId(null);
    }
  };

  const handleSubmit = async (payload) => {
    if (modal === 'new') {
      await create(payload);
      setNotice('Substitution added.');
    } else {
      await update(modal.id, payload);
      setNotice('Substitution updated.');
    }
  };

  const showExistingSubstitution = ({ source, substitute }) => {
    setModal(null);
    patchFilters({
      source: { id: source.id, name: source.name },
      substitute: { id: substitute.id, name: substitute.name },
      context: '',
      status: 'all',
      page: 1,
    });
  };

  return (
    <div className="wc-management-page wc-substitutions-page">
      <style>{`
        .wc-sub-filters { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
        .wc-sub-select {
          padding: 9px 10px;
          border-radius: 8px;
          border: 1px solid var(--stone-light);
          background: var(--parchment);
          color: var(--ink);
          font-size: 13px;
        }
        .wc-sub-context-input {
          padding: 9px 10px;
          border-radius: 8px;
          border: 1px solid var(--stone-light);
          background: var(--parchment);
          color: var(--ink);
          font-size: 13px;
          width: 150px;
        }
        .wc-sub-context-input::placeholder { color: var(--stone); }
        .wc-sub-status-line {
          padding: 40px 20px;
          text-align: center;
          color: var(--stone);
          font-size: 13.5px;
        }
        .wc-sub-error {
          display: flex; align-items: center; gap: 8px;
          background: #E9D3CB; color: var(--clay);
          border-radius: 10px;
          padding: 10px 14px;
          font-size: 13px;
          margin-bottom: 16px;
        }
        .wc-sub-muted { color: var(--stone); font-size: 12.5px; }
        .wc-sub-notes-cell {
          max-width: 260px;
          color: var(--stone);
          font-size: 12.5px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .wc-sub-pagination {
          display: flex; align-items: center; justify-content: flex-end; gap: 12px;
          padding: 14px 4px 0;
          font-size: 13px; color: var(--stone);
        }
        .wc-sub-pagination button {
          display: flex; align-items: center;
          background: var(--parchment);
          border: 1px solid var(--stone-light);
          border-radius: 8px;
          padding: 6px 8px;
          color: var(--ink);
        }
        .wc-sub-pagination button:disabled { opacity: 0.4; cursor: default; }
        .wc-sub-filters .wc-confirm-row button:disabled,
        .wc-table .wc-confirm-row button:disabled,
        .wc-table .wc-icon-btn:disabled { opacity: 0.5; cursor: default; }
        .wc-sub-modal-hint { font-size: 11.5px; color: var(--stone); margin-top: 4px; line-height: 1.4; }
        .wc-sub-field-error { color: var(--clay); font-size: 12px; margin-top: 5px; }
        .wc-field input[aria-invalid="true"], .wc-field textarea[aria-invalid="true"] {
          border-color: var(--clay);
        }
        .wc-sub-archived-note {
          font-size: 12.5px; color: var(--stone); line-height: 1.5;
          background: var(--parchment); border: 1px solid var(--stone-light);
          border-radius: 8px; padding: 10px 12px; margin-bottom: 14px;
        }
        .wc-sub-duplicate-guidance {
          display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
          font-size: 12.5px; color: var(--clay); line-height: 1.5;
          background: #E9D3CB; border-radius: 8px; padding: 10px 12px; margin: -4px 0 14px;
        }
        .wc-sub-duplicate-guidance.unavailable { color: var(--stone); background: var(--parchment); border: 1px solid var(--stone-light); }
        .wc-sub-duplicate-guidance button { flex-shrink: 0; }
        .wc-sub-count-note {
          font-size: 11.5px; color: var(--stone); padding: 10px 4px 0; line-height: 1.4;
        }

        .wc-sub-picker { position: relative; }
        .wc-sub-picker.compact { width: 180px; }
        .wc-sub-picker-input {
          display: flex; align-items: center; gap: 7px;
          padding: 0 10px;
          border-radius: 8px;
          border: 1px solid var(--stone-light);
          background: var(--parchment);
        }
        .wc-sub-picker-input svg { color: var(--stone); flex-shrink: 0; }
        .wc-sub-picker-input input {
          border: none; background: transparent; outline: none;
          padding: 9px 0; flex: 1; min-width: 0; color: var(--ink); font-size: 13px;
        }
        .wc-sub-picker-input input::placeholder { color: var(--stone); }
        .wc-sub-picker-selected {
          display: flex; align-items: center; gap: 6px; justify-content: space-between;
          padding: 8px 10px;
          border-radius: 8px;
          border: 1px solid var(--stone-light);
          background: var(--parchment);
          font-size: 13px; color: var(--ink);
        }
        .wc-sub-picker[aria-invalid="true"] .wc-sub-picker-input,
        .wc-sub-picker[aria-invalid="true"] .wc-sub-picker-selected {
          border-color: var(--clay);
        }
        .wc-sub-picker-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .wc-sub-picker-clear {
          background: none; border: none; color: var(--stone); display: flex; padding: 2px; flex-shrink: 0;
        }
        .wc-sub-picker-clear:hover { color: var(--clay); }
        .wc-sub-picker-menu {
          position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 30;
          background: var(--cream);
          border: 1px solid var(--stone-light);
          border-radius: 8px;
          box-shadow: 0 12px 28px rgba(42,47,40,0.18);
          padding: 4px;
          max-height: 230px; overflow-y: auto;
        }
        .wc-sub-picker-option {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          width: 100%; text-align: left;
          background: none; border: none;
          padding: 8px 10px; border-radius: 6px;
          font-size: 13px; color: var(--ink);
        }
        .wc-sub-picker-option:hover { background: var(--parchment); }
        .wc-sub-picker-opt-tag {
          flex-shrink: 0;
          font-size: 10.5px; font-weight: 600;
          text-transform: uppercase; letter-spacing: 0.04em;
          color: var(--clay);
          background: #E9D3CB;
          border-radius: 999px;
          padding: 1px 7px;
        }
        .wc-sub-picker-note {
          display: flex; align-items: center; gap: 6px;
          padding: 9px 10px; font-size: 12.5px; color: var(--stone);
        }
        .wc-sub-picker-note.error { color: var(--clay); }
        .wc-sub-ratio-row { display: flex; gap: 12px; align-items: flex-end; }
        .wc-sub-ratio-row .wc-field { flex: 1; margin-bottom: 0; }
        .wc-sub-ratio-sep { padding: 0 2px 10px; color: var(--stone); font-weight: 600; }
      `}</style>

      <div className="wc-topbar wc-substitutions-header">
        <div className="wc-substitutions-title"><h1>Substitutions</h1><p>Manage one-way ingredient replacements and their supported uses.</p></div>
        <div className="wc-substitutions-header-actions">
          {!canWrite && <span className="wc-pill">Read-only</span>}
          {canWrite && <button type="button" className="wc-btn-primary" onClick={() => setModal('new')}><Plus size={16} aria-hidden="true" /> Add substitution</button>}
        </div>
        <Card className="wc-substitutions-controls" role="group" aria-label="Substitution filters">
        <div className="wc-topbar-actions wc-sub-filters">
          <div className="wc-sub-filter-field"><span>Source ingredient</span><IngredientPicker
            value={filters.source}
            onChange={(v) => patchFilters({ source: v })}
            placeholder="Source ingredient…"
            ariaLabel="Filter by source ingredient"
            searchStatus="all"
            compact
          /></div>
          <div className="wc-sub-filter-field"><span>Substitute ingredient</span><IngredientPicker
            value={filters.substitute}
            onChange={(v) => patchFilters({ substitute: v })}
            placeholder="Substitute ingredient…"
            ariaLabel="Filter by substitute ingredient"
            searchStatus="all"
            compact
          /></div>
          <label className="wc-sub-filter-field">Context
          <input
            className="wc-sub-context-input"
            placeholder="Context…"
            value={filters.context}
            onChange={(e) => patchFilters({ context: e.target.value })}
            aria-label="Filter by context"
          />
          </label>
          <label className="wc-sub-filter-field">Status
          <select
            className="wc-sub-select"
            value={filters.status}
            onChange={(e) => patchFilters({ status: e.target.value })}
            aria-label="Filter by status"
          >
            {SUBSTITUTION_STATUS_FILTERS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
          </label>
          <label className="wc-sub-filter-field">Sort
          <select
            className="wc-sub-select"
            value={filters.sort}
            onChange={(e) => patchFilters({ sort: e.target.value })}
            aria-label="Sort substitutions"
          >
            {SUBSTITUTION_SORTS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
          </label>
        </div>
        {activeFilters.length > 0 && <div className="wc-sub-active-filters" role="group" aria-label="Active substitution filters">
          <span className="wc-sub-active-label">Showing:</span>
          {activeFilters.map((filter) => <button key={filter.key} type="button" className="wc-sub-filter-chip" aria-label={`Clear ${filter.key} filter`} onClick={() => patchFilters(filter.patch)}><span>{filter.label}</span><X size={13} aria-hidden="true" /></button>)}
          <button type="button" className="wc-sub-clear-filters" onClick={clearFilters}>Clear filters</button>
        </div>}
        </Card>
      </div>

      {notice && <div className="wc-sub-notice" role="status"><span>{notice}</span><button type="button" aria-label="Dismiss substitution notice" onClick={() => setNotice('')}><X size={14} aria-hidden="true" /></button></div>}

      {error && (
        <div className="wc-sub-error" role="alert">
          <AlertCircle size={15} aria-hidden="true" /> <span>{error}</span>
          <button
            type="button"
            className="wc-btn-secondary"
            onClick={reload}
          >
            Retry
          </button>
        </div>
      )}

      {!error && !loading && (
        <ManagementPagination pagination={pagination} noun="substitution" onPageChange={(page) => patchFilters({ page })} />
      )}

      {!error && (
        <Card className="wc-substitutions-results" aria-busy={loading}>
        {loading && items.length > 0 && <div className="wc-sub-refresh-status" role="status">Updating substitution results…</div>}
        <div className="wc-table-wrap">
          {loading && items.length === 0 ? (
            <div className="wc-sub-status-line" role="status">Loading substitutions…</div>
          ) : items.length === 0 ? (
            <div className="wc-empty">
              <Replace size={28} aria-hidden="true" />
              <div>
                {hasFilters
                  ? 'No substitutions match these filters.'
                  : canWrite
                    ? 'No substitutions yet. Add one to describe how an ingredient can be swapped.'
                    : 'No substitutions are currently available.'}
                {hasFilters && <button type="button" className="wc-sub-empty-reset" onClick={clearFilters}>Clear filters and show active substitutions</button>}
              </div>
            </div>
          ) : (
            <table className="wc-table" aria-label="Substitutions">
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">Substitute</th>
                  <th scope="col">Ratio</th>
                  <th scope="col">Contexts</th>
                  <th scope="col">Notes</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="wc-visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((sub) => (
                  <tr key={sub.id}>
                    <td>
                      {sub.sourceIngredient?.name || (
                        <span className="wc-sub-muted">Unavailable</span>
                      )}
                    </td>
                    <td>
                      {sub.substituteIngredient?.name || (
                        <span className="wc-sub-muted">Unavailable</span>
                      )}
                    </td>
                    <td>{formatRatio(sub.ratio)}</td>
                    <td className="wc-sub-muted">
                      {sub.contexts && sub.contexts.length > 0 ? sub.contexts.join(', ') : '—'}
                    </td>
                    <td className="wc-sub-notes-cell" title={sub.notes || ''}>
                      {sub.notes || '—'}
                    </td>
                    <td>
                      <span className={`wc-pill ${sub.isActive ? 'active' : 'inactive'}`}>
                        {sub.isActive ? 'Active' : 'Archived'}
                      </span>
                    </td>
                    <td>
                      {!canWrite ? null : rowError && rowError.id === sub.id ? (
                        <div className="wc-confirm-row" role="alert">
                          <span style={{ color: 'var(--clay)' }}>{rowError.message}</span>
                          <button type="button" className="wc-confirm-no" onClick={() => setRowError(null)}>
                            Dismiss
                          </button>
                        </div>
                      ) : confirmArchiveId === sub.id ? (
                        <div className="wc-confirm-row">
                          <span>Archive?</span>
                          <button
                            type="button"
                            className="wc-confirm-yes"
                            disabled={busyRowId === sub.id}
                            onClick={async () => {
                              await runRowAction(sub.id, () => archive(sub.id), 'Substitution archived.');
                              setConfirmArchiveId(null);
                            }}
                          >
                            {busyRowId === sub.id ? 'Archiving…' : 'Yes'}
                          </button>
                          <button
                            type="button"
                            className="wc-confirm-no"
                            disabled={busyRowId === sub.id}
                            onClick={() => setConfirmArchiveId(null)}
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <div className="wc-row-actions">
                          <button
                            type="button"
                            className="wc-icon-btn"
                            disabled={Boolean(busyRowId)}
                            onClick={() => setModal(sub)}
                            aria-label="Edit substitution"
                          >
                            <Pencil size={15} />
                          </button>
                          {sub.isActive ? (
                            <button
                              type="button"
                              className="wc-icon-btn danger"
                              disabled={Boolean(busyRowId)}
                              onClick={() => { setRowError(null); setConfirmArchiveId(sub.id); }}
                              aria-label="Archive substitution"
                            >
                              <Archive size={15} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="wc-icon-btn"
                              disabled={busyRowId === sub.id}
                              onClick={() => runRowAction(sub.id, () => restore(sub.id), 'Substitution restored.')}
                              aria-label="Restore substitution"
                            >
                              <ArchiveRestore size={15} />
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        </Card>
      )}

      {!error && filters.status === 'active' && items.length > 0 && (
        <div className="wc-sub-count-note">
          The active view hides any substitution whose ingredient has since been archived, so a
          page can show fewer than {PAGE_LIMIT} rows and the total can be a slight overcount. Switch
          status to “All” to see and clean those up.
        </div>
      )}

      {canWrite && modal && (
        <SubstitutionModal
          substitution={modal === 'new' ? null : modal}
          onClose={() => setModal(null)}
          onSubmit={handleSubmit}
          onShowExisting={showExistingSubstitution}
          onAuthorityLost={onAuthorityLost}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Create / edit modal
// ---------------------------------------------------------------------------
export function SubstitutionModal({
  substitution, onClose, onSubmit, onShowExisting, onAuthorityLost,
}) {
  const editing = Boolean(substitution);
  const dialogRef = useRef(null);
  const openerRef = useRef(null);

  const [form, setForm] = useState(() => ({
    source: substitution?.sourceIngredient
      ? { id: substitution.sourceIngredient.id, name: substitution.sourceIngredient.name }
      : null,
    substitute: substitution?.substituteIngredient
      ? { id: substitution.substituteIngredient.id, name: substitution.substituteIngredient.name }
      : null,
    // Kept as strings while editing so partial input (e.g. "0.") doesn't fight
    // the user; converted to Number exactly once, at submit.
    sourceAmount: substitution ? String(substitution.ratio.sourceAmount) : '1',
    substituteAmount: substitution ? String(substitution.ratio.substituteAmount) : '',
    contextsText: (substitution?.contexts || []).join(', '),
    notes: substitution?.notes || '',
    isActive: substitution ? substitution.isActive : true,
  }));
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [duplicateState, setDuplicateState] = useState({ kind: 'idle', signature: '' });
  const duplicateGenerationRef = useRef(0);
  const contextCount = parseContexts(form.contextsText).length;
  const canonicalNotesLength = form.notes.trim().length;
  const currentDuplicateSignature = form.source && form.substitute
    ? duplicateSignature(form.source.id, form.substitute.id, substitution?.id)
    : '';
  const currentDuplicateSignatureRef = useRef(currentDuplicateSignature);
  currentDuplicateSignatureRef.current = currentDuplicateSignature;
  const duplicateIsCurrent = duplicateState.signature === currentDuplicateSignature;
  const knownDuplicate = duplicateIsCurrent && (
    duplicateState.kind === 'duplicate-active'
    || duplicateState.kind === 'duplicate-archived'
    || duplicateState.kind === 'duplicate-unknown'
  );

  useEffect(() => {
    openerRef.current = document.activeElement;
    const firstControl = dialogRef.current?.querySelectorAll?.(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )?.[0];
    firstControl?.focus();
    return () => openerRef.current?.focus?.();
  }, []);

  useEffect(() => {
    if (!Object.keys(fieldErrors).length) return;
    dialogRef.current?.querySelector?.('input[aria-invalid="true"], textarea[aria-invalid="true"], select[aria-invalid="true"]')?.focus?.();
  }, [fieldErrors]);

  const containDialogFocus = (event) => {
    if (event.key !== 'Tab') return;
    const controls = [...(dialogRef.current?.querySelectorAll?.(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) || [])].filter((control) => control.getAttribute('aria-hidden') !== 'true');
    if (!controls.length) {
      event.preventDefault();
      dialogRef.current?.focus();
      return;
    }
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  };

  const setField = (patch, errorFields = []) => {
    if ('source' in patch || 'substitute' in patch) {
      duplicateGenerationRef.current += 1;
      setDuplicateState({ kind: 'idle', signature: '' });
    }
    setForm((f) => ({ ...f, ...patch }));
    if (errorFields.length > 0) {
      setFieldErrors((errors) => clearSubstitutionFieldErrors(errors, errorFields));
    }
  };

  const setDuplicateFromMatch = (match, signature) => {
    setDuplicateState({
      kind: match.isActive ? 'duplicate-active' : 'duplicate-archived',
      signature,
      record: match,
    });
  };

  useEffect(() => {
    const sourceId = form.source?.id;
    const substituteId = form.substitute?.id;
    const generation = ++duplicateGenerationRef.current;

    if (!sourceId || !substituteId || sourceId === substituteId) {
      setDuplicateState({ kind: 'idle', signature: '' });
      return undefined;
    }

    const signature = duplicateSignature(sourceId, substituteId, substitution?.id);
    setDuplicateState({ kind: 'checking', signature });

    const run = async () => {
      try {
        const match = await exactDuplicateLookup(sourceId, substituteId, substitution?.id);
        if (generation !== duplicateGenerationRef.current) return;
        if (match) setDuplicateFromMatch(match, signature);
        else setDuplicateState({ kind: 'clear', signature });
      } catch (err) {
        if (generation !== duplicateGenerationRef.current) return;
        if (err instanceof ApiError && err.isForbidden) onAuthorityLost?.();
        setDuplicateState({ kind: 'unavailable', signature });
      }
    };
    run();

    return () => {
      duplicateGenerationRef.current += 1;
    };
  }, [form.source?.id, form.substitute?.id, substitution?.id]);

  const buildPayload = () => {
    const values = substitutionFormValues(form);

    if (!editing) {
      return values;
    }

    // PATCH: only send what actually changed, so an unchanged submit is a
    // no-op and the API never re-normalizes / re-validates fields needlessly.
    const patch = {};
    if (values.sourceIngredientId !== substitution.sourceIngredient?.id) {
      patch.sourceIngredientId = values.sourceIngredientId;
    }
    if (values.substituteIngredientId !== substitution.substituteIngredient?.id) {
      patch.substituteIngredientId = values.substituteIngredientId;
    }
    if (!ratiosEqual(values.ratio, substitution.ratio)) patch.ratio = values.ratio;
    if (!arraysEqual(values.contexts, substitution.contexts || [])) patch.contexts = values.contexts;
    if (values.notes !== (substitution.notes || '')) patch.notes = values.notes;
    if (form.isActive !== substitution.isActive) patch.isActive = form.isActive;
    return patch;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return; // guard against an Enter-key double submit
    setFormError('');
    setFieldErrors({});

    const errs = validateSubstitutionForm(form);
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    const payload = buildPayload();
    if (editing && Object.keys(payload).length === 0) {
      onClose();
      return;
    }

    const submitted = {
      source: form.source,
      substitute: form.substitute,
      signature: duplicateSignature(form.source.id, form.substitute.id, substitution?.id),
    };

    setSaving(true);
    const submissionGeneration = ++duplicateGenerationRef.current;
    try {
      const signature = submitted.signature;
      setDuplicateState({ kind: 'checking', signature });
      try {
        const match = await exactDuplicateLookup(
          submitted.source.id,
          submitted.substitute.id,
          substitution?.id,
        );
        if (
          submissionGeneration !== duplicateGenerationRef.current
          || currentDuplicateSignatureRef.current !== signature
        ) return;
        if (match) {
          setDuplicateFromMatch(match, signature);
          return;
        }
        setDuplicateState({ kind: 'clear', signature });
      } catch (lookupError) {
        if (
          submissionGeneration !== duplicateGenerationRef.current
          || currentDuplicateSignatureRef.current !== signature
        ) return;
        if (lookupError instanceof ApiError && lookupError.isForbidden) onAuthorityLost?.();
        setDuplicateState({ kind: 'unavailable', signature });
      }

      await onSubmit(payload);
      if (
        submissionGeneration !== duplicateGenerationRef.current
        || currentDuplicateSignatureRef.current !== signature
      ) return;
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.isForbidden) onAuthorityLost?.();
      if (err instanceof ApiError && err.code === 'SUBSTITUTION_ALREADY_EXISTS') {
        const signature = submitted.signature;
        if (
          submissionGeneration !== duplicateGenerationRef.current
          || currentDuplicateSignatureRef.current !== signature
        ) return;
        setDuplicateState({ kind: 'duplicate-unknown', signature });
        const generation = ++duplicateGenerationRef.current;
        try {
          const match = await exactDuplicateLookup(
            submitted.source.id,
            submitted.substitute.id,
            substitution?.id,
          );
          if (
            generation === duplicateGenerationRef.current
            && currentDuplicateSignatureRef.current === signature
            && match
          ) {
            setDuplicateFromMatch(match, signature);
          }
        } catch (lookupError) {
          if (
            generation === duplicateGenerationRef.current
            && currentDuplicateSignatureRef.current === signature
          ) {
            if (lookupError instanceof ApiError && lookupError.isForbidden) onAuthorityLost?.();
            setDuplicateState({ kind: 'duplicate-unknown', signature });
          }
        }
      } else if (err instanceof ApiError && err.isValidationError) {
        setFieldErrors(substitutionFieldErrorsFromDetails(err.details));
        setFormError('Please fix the highlighted fields.');
      } else {
        // 409 duplicate pair, 400 SUBSTITUTION_SAME_INGREDIENT / INGREDIENT_INACTIVE,
        // 404 INGREDIENT_NOT_FOUND — all carry a safe backend message.
        setFormError(toMessage(err));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="wc-modal-overlay wc-substitution-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } }}>
      <section ref={dialogRef} className="wc-modal wc-substitution-dialog" role="dialog" aria-modal="true" aria-labelledby="substitution-dialog-title" tabIndex={-1} onKeyDown={containDialogFocus}>
        <div className="wc-modal-header">
          <h2 id="substitution-dialog-title" className="wc-serif">{editing ? 'Edit substitution' : 'Add substitution'}</h2>
          <button type="button" className="wc-modal-close" onClick={onClose} aria-label="Close substitution dialog">
            <X size={18} />
          </button>
        </div>

        {editing && !substitution.isActive && (
          <div className="wc-sub-archived-note">
            This substitution is archived — hidden from the app, but not deleted. Set its status
            back to Active to restore it (both ingredients must still be active).
          </div>
        )}

        <form onSubmit={submit}>
          <div className="wc-sub-pair-fields" role="group" aria-label="Ingredient pair">
          <div className="wc-field">
            <label>Source ingredient</label>
            <IngredientPicker
              value={form.source}
              onChange={(v) => setField({ source: v }, ['source', 'substitute'])}
              placeholder="Search ingredients…"
              ariaLabel="Source ingredient"
              ariaInvalid={Boolean(fieldErrors.source)}
              ariaDescribedBy={`substitution-source-hint substitution-duplicate-guidance${fieldErrors.source ? ' substitution-source-error' : ''}`}
            />
            <div id="substitution-source-hint" className="wc-sub-modal-hint">
              The ingredient a recipe calls for. Only active ingredients can be used.
            </div>
            <div id="substitution-source-error" className="wc-sub-field-error" role={fieldErrors.source ? 'alert' : undefined}>{fieldErrors.source || ''}</div>
          </div>

          <div className="wc-field">
            <label>Substitute ingredient</label>
            <IngredientPicker
              value={form.substitute}
              onChange={(v) => setField({ substitute: v }, ['substitute'])}
              placeholder="Search ingredients…"
              ariaLabel="Substitute ingredient"
              ariaInvalid={Boolean(fieldErrors.substitute)}
              ariaDescribedBy={`substitution-substitute-hint substitution-duplicate-guidance${fieldErrors.substitute ? ' substitution-substitute-error' : ''}`}
            />
            <div id="substitution-substitute-hint" className="wc-sub-modal-hint">
              What can be used instead. This relationship is one-directional.
            </div>
            <div id="substitution-substitute-error" className="wc-sub-field-error" role={fieldErrors.substitute ? 'alert' : undefined}>{fieldErrors.substitute || ''}</div>
          </div>
          </div>

          <div id="substitution-duplicate-guidance" aria-live="polite" aria-atomic="true">
            {duplicateIsCurrent && duplicateState.kind === 'checking' && (
              <div className="wc-sub-modal-hint">Checking for an existing directed substitution...</div>
            )}
            {duplicateIsCurrent && duplicateState.kind === 'unavailable' && (
              <div className="wc-sub-duplicate-guidance unavailable">
                Duplicate status could not be checked. You can still save; the server will protect against duplicates.
              </div>
            )}
            {knownDuplicate && (
              <div className="wc-sub-duplicate-guidance">
                <div>
                  <strong>This directed substitution already exists.</strong>{' '}
                  {(duplicateState.record?.sourceIngredient?.name || form.source?.name)} {'->'}{' '}
                  {(duplicateState.record?.substituteIngredient?.name || form.substitute?.name)}.
                  {' '}Status: <strong>{duplicateState.kind === 'duplicate-active'
                    ? 'Active'
                    : duplicateState.kind === 'duplicate-archived' ? 'Archived' : 'Unknown'}</strong>.
                  {duplicateState.kind === 'duplicate-archived'
                    ? ' Show the existing record to restore or edit it explicitly.'
                    : duplicateState.kind === 'duplicate-active'
                      ? ' Show the existing record to edit it.'
                      : ' Its status could not be loaded, but the server confirmed the duplicate.'}
                </div>
                <button
                  type="button"
                  className="wc-btn-secondary"
                  onClick={() => onShowExisting?.({
                    source: duplicateState.record?.sourceIngredient || form.source,
                    substitute: duplicateState.record?.substituteIngredient || form.substitute,
                  })}
                >
                  Show existing substitution
                </button>
              </div>
            )}
          </div>

          <div className="wc-field">
            <label id="substitution-ratio-label">Ratio</label>
            <div className="wc-sub-ratio-row">
              <div className="wc-field">
                <input
                  type="number"
                  step="any"
                  value={form.sourceAmount}
                  onChange={(e) => setField({ sourceAmount: e.target.value }, ['ratio'])}
                  aria-label="Source amount"
                  aria-invalid={Boolean(fieldErrors.ratio)}
                  aria-describedby="substitution-ratio-label substitution-ratio-hint substitution-ratio-error"
                  required
                  placeholder="1"
                />
              </div>
              <span className="wc-sub-ratio-sep">:</span>
              <div className="wc-field">
                <input
                  type="number"
                  step="any"
                  value={form.substituteAmount}
                  onChange={(e) => setField({ substituteAmount: e.target.value }, ['ratio'])}
                  aria-label="Substitute amount"
                  aria-invalid={Boolean(fieldErrors.ratio)}
                  aria-describedby="substitution-ratio-label substitution-ratio-hint substitution-ratio-error"
                  required
                  placeholder="0.75"
                />
              </div>
            </div>
            <div id="substitution-ratio-hint" className="wc-sub-modal-hint">
              “{form.sourceAmount || '1'} : {form.substituteAmount || '?'}” means use that many parts
              substitute for every {form.sourceAmount || '1'} part source. Each amount must be a
              finite number greater than 0. No unit conversion is applied.
            </div>
            <div id="substitution-ratio-error" className="wc-sub-field-error" role={fieldErrors.ratio ? 'alert' : undefined}>{fieldErrors.ratio || ''}</div>
          </div>

          <div className="wc-field">
            <label htmlFor="substitution-contexts">Contexts</label>
            <input
              id="substitution-contexts"
              value={form.contextsText}
              onChange={(e) => setField({ contextsText: e.target.value }, ['contexts'])}
              placeholder="e.g. baking, frying"
              aria-invalid={Boolean(fieldErrors.contexts)}
              aria-describedby="substitution-contexts-hint substitution-contexts-error"
            />
            <div id="substitution-contexts-hint" className="wc-sub-modal-hint">
              Separate with commas. Optional — when this swap only applies to certain uses.{' '}
              {contextCount}/{MAX_CONTEXTS} contexts; {MAX_CONTEXT_LENGTH} characters each.
            </div>
            <div id="substitution-contexts-error" className="wc-sub-field-error" role={fieldErrors.contexts ? 'alert' : undefined}>{fieldErrors.contexts || ''}</div>
          </div>

          <div className="wc-field">
            <label htmlFor="substitution-notes">Notes</label>
            <textarea
              id="substitution-notes"
              className="wc-textarea"
              rows={3}
              value={form.notes}
              onChange={(e) => setField({ notes: e.target.value }, ['notes'])}
              placeholder="Optional guidance, e.g. “Adds a slight fruitiness — best in savoury dishes.”"
              aria-invalid={Boolean(fieldErrors.notes)}
              aria-describedby="substitution-notes-hint substitution-notes-error"
            />
            <div id="substitution-notes-hint" className="wc-sub-modal-hint">
              Optional. {canonicalNotesLength}/{MAX_NOTES_LENGTH} trimmed characters.
            </div>
            <div id="substitution-notes-error" className="wc-sub-field-error" role={fieldErrors.notes ? 'alert' : undefined}>{fieldErrors.notes || ''}</div>
          </div>

          {editing && (
            <div className="wc-field">
              <label>Status</label>
              <div className="wc-status-toggle" role="group" aria-label="Substitution status">
                <button
                  type="button"
                  className={form.isActive ? 'selected active-opt' : ''}
                  aria-pressed={form.isActive}
                  onClick={() => setField({ isActive: true })}
                >
                  Active
                </button>
                <button
                  type="button"
                  className={!form.isActive ? 'selected inactive-opt' : ''}
                  aria-pressed={!form.isActive}
                  onClick={() => setField({ isActive: false })}
                >
                  Archived
                </button>
              </div>
            </div>
          )}

          {formError && (
            <div className="wc-auth-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {formError}</div>
          )}

          <div className="wc-modal-actions">
            <button type="button" className="wc-btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="wc-btn-primary" disabled={saving || knownDuplicate}>
              <Check size={15} />{' '}
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add substitution'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
