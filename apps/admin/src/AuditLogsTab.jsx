import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { ApiError } from './apiClient.js';
import {
  AUDIT_EVENT_TYPES,
  AUDIT_OUTCOMES,
  AUDIT_TARGET_TYPES,
  listAuditLogs,
  validateAuditLogResponse,
} from './auditLogApi.js';
import {
  EVENT_CATEGORIES,
  TARGET_LABELS,
  describeRecord,
  eventCategory,
  eventLabel,
  friendlyTime,
  outcomeText,
} from './auditDescribe.js';

const PAGE_LIMIT = 20;
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

const EVENT_GROUPS = EVENT_CATEGORIES.map((category) => ({
  ...category,
  events: AUDIT_EVENT_TYPES.filter((value) => category.match.test(value)),
})).filter((group) => group.events.length > 0);

export const EMPTY_AUDIT_FILTERS = Object.freeze({
  eventType: '',
  actorUserId: '',
  targetType: '',
  targetId: '',
  outcome: '',
  from: '',
  to: '',
});

const LOCAL_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

export function localDateTimeToIso(value) {
  if (!value) return undefined;
  const match = LOCAL_DATE_TIME_PATTERN.exec(value);
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText = '0', fraction = ''] = match;
  const expected = {
    year: Number(yearText),
    month: Number(monthText) - 1,
    day: Number(dayText),
    hour: Number(hourText),
    minute: Number(minuteText),
    second: Number(secondText),
    millisecond: Number(fraction.padEnd(3, '0')),
  };
  if (expected.year < 1) return null;

  const parsed = new Date(0);
  parsed.setFullYear(expected.year, expected.month, expected.day);
  parsed.setHours(expected.hour, expected.minute, expected.second, expected.millisecond);

  if (
    Number.isNaN(parsed.getTime())
    || parsed.getFullYear() !== expected.year
    || parsed.getMonth() !== expected.month
    || parsed.getDate() !== expected.day
    || parsed.getHours() !== expected.hour
    || parsed.getMinutes() !== expected.minute
    || parsed.getSeconds() !== expected.second
    || parsed.getMilliseconds() !== expected.millisecond
  ) {
    return null;
  }
  return parsed.toISOString();
}

export function validateAuditFilters(draft) {
  const actorUserId = draft.actorUserId.trim();
  const targetId = draft.targetId.trim();
  if (actorUserId && !OBJECT_ID_PATTERN.test(actorUserId)) {
    return { error: 'Actor ID must be a 24-character identifier.', filters: null };
  }
  if (targetId && !OBJECT_ID_PATTERN.test(targetId)) {
    return { error: 'Target ID must be a 24-character identifier.', filters: null };
  }

  const from = localDateTimeToIso(draft.from);
  const to = localDateTimeToIso(draft.to);
  if (from === null || to === null) {
    return { error: 'Enter a valid date and time.', filters: null };
  }
  if (from && to && new Date(from) > new Date(to)) {
    return { error: 'The end date must be at or after the start date.', filters: null };
  }

  return {
    error: '',
    filters: {
      eventType: draft.eventType || undefined,
      actorUserId: actorUserId || undefined,
      targetType: draft.targetType || undefined,
      targetId: targetId || undefined,
      outcome: draft.outcome || undefined,
      from,
      to,
    },
  };
}

export function nextAuditCursorHistory(history, requestedCursor) {
  if (typeof requestedCursor !== 'string' || requestedCursor.length === 0) return null;
  if (history.includes(requestedCursor)) return null;
  return [...history, requestedCursor];
}

function safeErrorState(error) {
  if (error instanceof ApiError) {
    if (error.isForbidden) {
      return {
        kind: 'forbidden',
        message: 'Your account does not have permission to view Audit Logs.',
      };
    }
    if (error.isUnauthorized) {
      return {
        kind: 'unauthorized',
        message: 'Your session has ended. Please sign in again.',
      };
    }
    if (error.isNetworkError) {
      return {
        kind: 'error',
        message: 'Audit Logs could not be reached. Check your connection and try again.',
      };
    }
  }
  return { kind: 'error', message: 'Audit Logs could not be loaded. Please try again.' };
}

export function createAuditLogsState() {
  return {
    generation: 0,
    items: [],
    pagination: null,
    loading: true,
    error: null,
  };
}

export function auditLogsStateTransition(state, action) {
  if (action.type === 'request-started') {
    if (!Number.isSafeInteger(action.generation) || action.generation <= state.generation) {
      return state;
    }
    return {
      generation: action.generation,
      items: [],
      pagination: null,
      loading: true,
      error: null,
    };
  }
  if (action.generation !== state.generation) return state;
  if (action.type === 'request-succeeded') {
    return {
      generation: state.generation,
      items: action.response.auditLogs,
      pagination: action.response.pagination,
      loading: false,
      error: null,
    };
  }
  if (action.type === 'request-failed') {
    return {
      generation: state.generation,
      items: [],
      pagination: null,
      loading: false,
      error: safeErrorState(action.error),
    };
  }
  return state;
}

export function isAuditAuthorityLoss(error) {
  const kind = safeErrorState(error).kind;
  return kind === 'forbidden' || kind === 'unauthorized';
}

export function applyAuditFiltersState(draft) {
  const validated = validateAuditFilters(draft);
  return validated.filters
    ? { filterError: '', filters: validated.filters }
    : { filterError: validated.error, filters: null };
}

export function resetAuditFiltersState() {
  return {
    draft: { ...EMPTY_AUDIT_FILTERS },
    filterError: '',
    filters: {},
  };
}

function useAuditLogs({ filters, cursor, request, onAuthorityLost }) {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState(createAuditLogsState);
  const generationRef = useRef(0);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    // Clear records immediately so old-filter data is never presented as the
    // result for a newly submitted filter or cursor.
    setState((current) => auditLogsStateTransition(current, {
      type: 'request-started',
      generation,
    }));

    request({ ...filters, cursor: cursor || undefined, limit: PAGE_LIMIT })
      .then(validateAuditLogResponse)
      .then((response) => {
        if (cancelled || generation !== generationRef.current) return;
        if (response.pagination.nextCursor && response.pagination.nextCursor === cursor) {
          throw new Error('Invalid audit cursor response.');
        }
        setState((current) => auditLogsStateTransition(current, {
          type: 'request-succeeded',
          generation,
          response,
        }));
      })
      .catch((error) => {
        if (cancelled || generation !== generationRef.current) return;
        setState((current) => auditLogsStateTransition(current, {
          type: 'request-failed',
          generation,
          error,
        }));
        if (isAuditAuthorityLoss(error)) {
          onAuthorityLost();
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cursor, filters, nonce, onAuthorityLost, request]);

  return { ...state, reload };
}

function formatTimestamp(value) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'Unavailable';
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(parsed);
}

function optionLabel(value) {
  // Events with no target (failed logins, authorization denials) carry null fields.
  if (typeof value !== 'string' || value === '') return '';
  return value
    .split(/[._]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function AuditLogsView({
  draft,
  filterError,
  onDraftChange,
  onApplyFilters,
  onResetFilters,
  items,
  pagination,
  loading,
  error,
  onRetry,
  cursorIndex,
  onPrevious,
  onNext,
}) {
  return (
    <div className="wc-audit wc-management-page">
      <header className="wc-page-head wc-audit-header">
        <div className="wc-page-head-copy">
          <p className="wc-page-eyebrow wc-audit-eyebrow">Monitoring</p>
          <h1>Audit logs</h1>
          <p>See what happened in the system: who did what, when, and whether it worked. Newest first. Read-only.</p>
        </div>
      </header>

      <form className="wc-audit-filters" onSubmit={onApplyFilters} aria-label="Audit log filters">
        <div className="wc-audit-filter-grid">
          <label>
            <span>What happened</span>
            <select value={draft.eventType} onChange={(event) => onDraftChange('eventType', event.target.value)}>
              <option value="">Anything</option>
              {EVENT_GROUPS.map((group) => (
                <optgroup key={group.id} label={group.label}>
                  {group.events.map((value) => (
                    <option key={value} value={value}>{eventLabel(value)}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label>
            <span>Result</span>
            <select value={draft.outcome} onChange={(event) => onDraftChange('outcome', event.target.value)}>
              <option value="">Any result</option>
              {AUDIT_OUTCOMES.map((value) => (
                <option key={value} value={value}>{outcomeText(value)}</option>
              ))}
            </select>
          </label>
          <label>
            <span>About</span>
            <select value={draft.targetType} onChange={(event) => onDraftChange('targetType', event.target.value)}>
              <option value="">Anything</option>
              {AUDIT_TARGET_TYPES.map((value) => (
                <option key={value} value={value}>{TARGET_LABELS[value] || optionLabel(value)}</option>
              ))}
            </select>
          </label>
          <label>
            <span>From</span>
            <input
              type="datetime-local"
              value={draft.from}
              onChange={(event) => onDraftChange('from', event.target.value)}
            />
          </label>
          <label>
            <span>To</span>
            <input
              type="datetime-local"
              value={draft.to}
              onChange={(event) => onDraftChange('to', event.target.value)}
            />
          </label>
        </div>
        <details className="wc-audit-advanced">
          <summary>Search by ID</summary>
          <div className="wc-audit-filter-grid">
            <label>
              <span>Person’s ID</span>
              <input
                value={draft.actorUserId}
                onChange={(event) => onDraftChange('actorUserId', event.target.value)}
                placeholder="24-character ID"
                autoComplete="off"
              />
            </label>
            <label>
              <span>Item’s ID</span>
              <input
                value={draft.targetId}
                onChange={(event) => onDraftChange('targetId', event.target.value)}
                placeholder="24-character ID"
                autoComplete="off"
              />
            </label>
          </div>
        </details>
        {filterError &&<p className="wc-audit-filter-error" role="alert">{filterError}</p>}
        <div className="wc-audit-filter-actions">
          <button type="submit" className="wc-audit-primary" disabled={loading}>Apply filters</button>
          <button type="button" className="wc-audit-secondary" onClick={onResetFilters}>
            <RotateCcw size={15} aria-hidden="true" /> Reset
          </button>
        </div>
      </form>

      <section className="wc-audit-results" aria-live="polite" aria-busy={loading}>
        {loading ? (
          <div className="wc-audit-state" role="status">Loading audit records…</div>
        ) : error ? (
          <div className={`wc-audit-state wc-audit-state-${error.kind}`} role={error.kind === 'error' ? 'alert' : 'status'}>
            {error.kind === 'forbidden' || error.kind === 'unauthorized'
              ? <ShieldAlert size={24} aria-hidden="true" />
              : <AlertCircle size={24} aria-hidden="true" />}
            <strong>{error.kind === 'forbidden' ? 'Access denied' : 'Audit Logs unavailable'}</strong>
            <span>{error.message}</span>
            {error.kind === 'error' && <button type="button" onClick={onRetry}>Try again</button>}
          </div>
        ) : items.length === 0 && !pagination?.hasMore ? (
          <div className="wc-audit-state">
            <strong>No audit records found</strong>
            <span>No records match the current filters.</span>
          </div>
        ) : (
          <>
            <nav className="wc-audit-pagination" aria-label="Audit log results">
              <span>{items.length} records in this result{pagination?.hasMore ? '; more results available' : ''}</span>
              <button type="button" onClick={onPrevious} disabled={loading || cursorIndex === 0}>Previous results</button>
              <button type="button" onClick={onNext} disabled={loading || !pagination?.hasMore || !pagination?.nextCursor}>More results</button>
            </nav>
            <div className="wc-audit-table-wrap">
              <table className="wc-audit-table">
                <caption>Activity in the system, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">What happened</th>
                    <th scope="col">Result</th>
                    <th scope="col">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((record) => {
                    const story = describeRecord(record);
                    const category = eventCategory(record.eventType);
                    return (
                      <tr key={record.id} className={`wc-audit-row wc-audit-row-${story.tone}`}>
                        <td data-label="When">
                          <time dateTime={record.createdAt} title={formatTimestamp(record.createdAt)}>
                            {friendlyTime(record.createdAt)}
                          </time>
                        </td>
                        <td data-label="What happened">
                          {category && <span className="wc-audit-category">{category.label}</span>}
                          <p className="wc-audit-story">
                            {story.actor && <strong>{story.actor}</strong>}
                            {story.role && <span className="wc-audit-role">{story.role}</span>}
                            {story.actor ? ` ${story.text}.` : story.text}
                          </p>
                          {story.reason && story.tone !== 'ok' && (
                            <p className="wc-audit-reason">{story.reason}</p>
                          )}
                        </td>
                        <td data-label="Result">
                          <span className={`wc-audit-outcome wc-audit-outcome-${record.outcome}`}>
                            {record.outcome === 'success'
                              ? <CheckCircle2 size={14} aria-hidden="true" />
                              : <AlertCircle size={14} aria-hidden="true" />}
                            {outcomeText(record.outcome)}
                          </span>
                        </td>
                        <td data-label="Details">
                          <details className="wc-audit-tech">
                            <summary>Technical details</summary>
                            <dl>
                              <dt>Event</dt>
                              <dd><code>{record.eventType}</code></dd>
                              <dt>Person</dt>
                              <dd><span className="wc-audit-id">{record.actorUserId || 'Not signed in'}</span></dd>
                              <dt>{TARGET_LABELS[record.targetType] || optionLabel(record.targetType) || 'Item'}</dt>
                              <dd><span className="wc-audit-id">{record.targetId || 'None'}</span></dd>
                              {record.reasonCode && (<><dt>Reason code</dt><dd><code>{record.reasonCode}</code></dd></>)}
                              <dt>Exact time</dt>
                              <dd>{formatTimestamp(record.createdAt)}</dd>
                            </dl>
                          </details>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default function AuditLogsTab({ onAuthorityLost, request = listAuditLogs }) {
  const [draft, setDraft] = useState({ ...EMPTY_AUDIT_FILTERS });
  const [filters, setFilters] = useState({});
  const [filterError, setFilterError] = useState('');
  const [cursorState, setCursorState] = useState({ history: [null], index: 0 });

  const authorityLostRef = useRef(onAuthorityLost);
  useEffect(() => {
    authorityLostRef.current = onAuthorityLost;
  }, [onAuthorityLost]);
  const notifyAuthorityLost = useCallback(() => {
    if (typeof authorityLostRef.current === 'function') authorityLostRef.current();
  }, []);

  const { items, pagination, loading, error, reload } = useAuditLogs({
    filters,
    cursor: cursorState.history[cursorState.index],
    request,
    onAuthorityLost: notifyAuthorityLost,
  });

  const updateDraft = useCallback((field, value) => {
    setDraft((current) => ({ ...current, [field]: value }));
  }, []);

  const applyFilters = useCallback((event) => {
    event.preventDefault();
    const next = applyAuditFiltersState(draft);
    setFilterError(next.filterError);
    if (!next.filters) return;
    setCursorState({ history: [null], index: 0 });
    setFilters(next.filters);
  }, [draft]);

  const resetFilters = useCallback(() => {
    const next = resetAuditFiltersState();
    setDraft(next.draft);
    setFilterError(next.filterError);
    setCursorState({ history: [null], index: 0 });
    setFilters(next.filters);
  }, []);

  const goToPrevious = useCallback(() => {
    setCursorState((current) => ({ ...current, index: Math.max(0, current.index - 1) }));
  }, []);

  const goToNext = useCallback(() => {
    if (!pagination?.hasMore || !pagination.nextCursor) return;
    setCursorState((current) => {
      const history = nextAuditCursorHistory(current.history.slice(0, current.index + 1), pagination.nextCursor);
      return history ? { history, index: current.index + 1 } : current;
    });
  }, [pagination]);

  return (
    <AuditLogsView
      draft={draft}
      filterError={filterError}
      onDraftChange={updateDraft}
      onApplyFilters={applyFilters}
      onResetFilters={resetFilters}
      items={items}
      pagination={pagination}
      loading={loading}
      error={error}
      onRetry={reload}
      cursorIndex={cursorState.index}
      onPrevious={goToPrevious}
      onNext={goToNext}
    />
  );
}
