import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search, Plus, Pencil, X, Check, AlertCircle, Carrot,
  Archive, ArchiveRestore, AlertTriangle, Lock, Replace,
} from 'lucide-react';
import { FREE_TEXT_MIN, validateFreeText } from '@wecooked/contracts';
import { ApiError } from './apiClient.js';
import {
  listIngredients, createIngredient, updateIngredient, archiveIngredient, restoreIngredient,
  findIngredientAliasCollisions,
} from './ingredientApi.js';
import {
  INGREDIENT_CATEGORIES, INGREDIENT_ALLERGEN_TAGS, INGREDIENT_SORTS,
  INGREDIENT_STATUS_FILTERS, CATEGORY_LABELS, ALLERGEN_LABELS, DEFAULT_CATEGORY,
} from './ingredientOptions.js';
import { listSubstitutions } from './substitutionApi.js';
import ManagementPagination from './ManagementPagination.jsx';
import { Button } from './components/ui/button.jsx';

const PAGE_LIMIT = 20;
const INGREDIENT_CATEGORY_VALUES = new Set(
  INGREDIENT_CATEGORIES.map(({ value }) => value),
);
export const INGREDIENT_FORM_LIMITS = Object.freeze({
  name: 100,
  aliases: 20,
  alias: 100,
});

// Turns any thrown error into one safe, human sentence. Backend `AppError`
// messages are already safe to show; our ApiError network message is ours;
// anything else collapses to a generic line. Mongo internals (E11000, etc.)
// never reach here — the API maps them to stable codes/messages first.
function toMessage(err) {
  if (err instanceof ApiError) {
    if (err.isNetworkError) return err.message;
    if (err.isUnauthorized) return 'Your session has expired. Please sign in again.';
    if (err.isForbidden) {
      return err.message || 'Your account does not have permission to do that.';
    }
    return err.message;
  }
  return 'Something went wrong. Please try again.';
}

function arraysEqual(a = [], b = []) {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

export function analyzeAliases(text = '') {
  const parts = String(text).split(',');
  const entries = parts.map((alias) => alias.trim()).filter(Boolean);
  const aliases = [];
  const seen = new Set();

  for (const entry of entries) {
    // Mirror the service's whitespace normalization and case-insensitive
    // duplicate key while preserving the first-seen spelling/casing.
    const normalized = entry.replace(/\s+/g, ' ');
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      aliases.push(normalized);
    }
  }

  return {
    aliases,
    entries,
    duplicateCount: entries.length - aliases.length,
    hasBlankEntries: String(text).trim() !== '' && parts.some((part) => !part.trim()),
  };
}

export function validateIngredientForm(form) {
  const errors = {};
  const name = String(form.name ?? '').trim();
  const aliasAnalysis = analyzeAliases(form.aliasesText);
  const allergenValues = new Set(INGREDIENT_ALLERGEN_TAGS.map(({ value }) => value));

  if (!name) {
    errors.name = 'Ingredient name is required.';
  } else if (name.length < FREE_TEXT_MIN.ingredientName) {
    errors.name = `Ingredient name must be at least ${FREE_TEXT_MIN.ingredientName} characters.`;
  } else if (name.length > INGREDIENT_FORM_LIMITS.name) {
    errors.name = `Ingredient name must be ${INGREDIENT_FORM_LIMITS.name} characters or fewer.`;
  } else {
    const [problem] = validateFreeText(name, { requireLetter: true, quality: true });
    if (problem) errors.name = problem;
  }

  if (aliasAnalysis.entries.length > INGREDIENT_FORM_LIMITS.aliases) {
    errors.aliases = `You can add up to ${INGREDIENT_FORM_LIMITS.aliases} aliases.`;
  } else if (aliasAnalysis.entries.some((alias) => alias.length < FREE_TEXT_MIN.alias)) {
    errors.aliases = `Each alias must be at least ${FREE_TEXT_MIN.alias} characters.`;
  } else if (aliasAnalysis.entries.some((alias) => alias.length > INGREDIENT_FORM_LIMITS.alias)) {
    errors.aliases = `Each alias must be ${INGREDIENT_FORM_LIMITS.alias} characters or fewer.`;
  } else {
    const [problem] = aliasAnalysis.entries.flatMap((alias) => validateFreeText(alias.replace(/\s+/g, ' '), { requireLetter: true, quality: true }));
    if (problem) errors.aliases = problem;
  }

  if (!INGREDIENT_CATEGORY_VALUES.has(form.category)) errors.category = 'Choose a valid category.';
  if (!Array.isArray(form.allergenTags)
      || form.allergenTags.some((tag) => !allergenValues.has(tag))) {
    errors.allergenTags = 'Choose only supported allergen tags.';
  }
  if (typeof form.isActive !== 'boolean') errors.isActive = 'Choose a valid status.';

  return errors;
}

export function ingredientFormValues(form) {
  return {
    name: String(form.name ?? '').trim(),
    aliases: analyzeAliases(form.aliasesText).aliases,
    category: form.category,
    allergenTags: form.allergenTags,
  };
}

export function ingredientAliasCollisionSignature(form, ingredient) {
  const values = ingredientFormValues(form);
  return JSON.stringify({
    name: values.name.toLowerCase().replace(/\s+/gu, ' '),
    aliases: values.aliases.map((alias) => alias.toLowerCase().replace(/\s+/gu, ' ')),
    ingredientId: ingredient?.id || null,
  });
}

function collisionWarningsEqual(left = [], right = []) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function AliasCollisionWarnings({ state }) {
  const warnings = state.warnings || [];
  const stale = Boolean(state.stale);
  return (
    <div id="ingredient-alias-collisions" className="wc-ing-collision-region" aria-live="polite">
      {state.status === 'checking' && <div className="wc-ing-modal-hint">Checking catalog alias conflicts…</div>}
      {state.status === 'unavailable' && (
        <div className="wc-ing-collision-unavailable">
          Alias conflicts could not be checked. You can still save, but review the catalog when the check is available.
        </div>
      )}
      {stale && warnings.length > 0 && (
        <div className="wc-ing-modal-hint">Previously found warnings are stale while the current values are checked.</div>
      )}
      {warnings.map((warning, index) => {
        const self = warning.collisionType === 'SELF_ALIAS_TO_CANONICAL';
        return (
          <div className={self ? 'wc-ing-collision-self' : 'wc-ing-collision-strong'} key={`${warning.alias}:${warning.collisionType}:${index}`}>
            {self ? (
              <><strong>{warning.alias}</strong> is the same as this Ingredient&apos;s canonical name and is redundant.</>
            ) : (
              <>
                <strong>{warning.alias}</strong> conflicts with{' '}
                {warning.conflicts.map((conflict, conflictIndex) => (
                  <span key={`${conflict.ingredientName}:${conflictIndex}`}>
                    {conflictIndex > 0 ? '; ' : ''}
                    {conflict.ingredientName} ({conflict.status === 'active' ? 'Active' : conflict.status === 'archived' ? 'Archived' : 'Status unknown'}, matched by {conflict.matchedOn === 'canonical' ? 'canonical name' : 'alias'})
                  </span>
                ))}
                {warning.truncated && <>; {warning.totalConflicts - warning.conflicts.length} additional owner{warning.totalConflicts - warning.conflicts.length === 1 ? '' : 's'}</>}.
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Maps backend VALIDATION_ERROR details ([{ field, message }]) onto the form's
// fields. Field paths look like "name", "aliases.0", "allergenTags.1".
export function ingredientFieldErrorsFromDetails(details = []) {
  const out = {};
  for (const d of details) {
    const field = String(d.field || '');
    if (field === 'name') out.name = d.message;
    else if (field.startsWith('aliases')) out.aliases = d.message;
    else if (field === 'category') out.category = d.message;
    else if (field.startsWith('allergenTags')) out.allergenTags = d.message;
  }
  return out;
}

export function clearIngredientFieldError(errors, field) {
  const next = { ...errors };
  delete next[field];
  return next;
}

export function ingredientCategoryLabel(category) {
  if (CATEGORY_LABELS[category]) return CATEGORY_LABELS[category];
  if (category === 'other') return 'Other (legacy)';
  return category;
}

export function editableIngredientCategory(category) {
  return INGREDIENT_CATEGORY_VALUES.has(category) ? category : '';
}

function useIngredients() {
  const [filters, setFilters] = useState({
    search: '',
    category: '',
    allergen: '',
    status: 'active',
    sort: 'nameAsc',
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
        const { ingredients, pagination } = await listIngredients({
          search: filters.search.trim() || undefined,
          category: filters.category || undefined,
          allergen: filters.allergen || undefined,
          status: filters.status,
          sort: filters.sort,
          page: filters.page,
          limit: PAGE_LIMIT,
        });
        if (!cancelled) {
          setState({ items: ingredients, pagination, loading: false, error: null });
        }
      } catch (err) {
        if (!cancelled) {
          setState({ items: [], pagination: null, loading: false, error: toMessage(err) });
        }
      }
    };

    // Debounce so typing in the search box doesn't fire a request per keystroke.
    const timer = setTimeout(run, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filters, nonce]);

  const create = useCallback(
    async (values) => {
      const ingredient = await createIngredient(values);
      reload();
      return ingredient;
    },
    [reload],
  );

  const update = useCallback(
    async (id, patch) => {
      const ingredient = await updateIngredient(id, patch);
      reload();
      return ingredient;
    },
    [reload],
  );

  const archive = useCallback(
    async (id) => {
      const ingredient = await archiveIngredient(id);
      reload();
      return ingredient;
    },
    [reload],
  );

  const restore = useCallback(
    async (id) => {
      const ingredient = await restoreIngredient(id);
      reload();
      return ingredient;
    },
    [reload],
  );

  return { filters, patchFilters, ...state, nonce, reload, create, update, archive, restore };
}

export default function IngredientsTab({ canWrite = false, onAuthorityLost }) {
  const {
    filters, patchFilters, items, pagination, loading, error,
    nonce, reload, create, update, archive, restore,
  } = useIngredients();
  const [overview, setOverview] = useState({ items: [], swaps: {}, complete: false, swapsComplete: false });

  const [modal, setModal] = useState(null); // null | 'new' | ingredient object
  const [confirmArchiveId, setConfirmArchiveId] = useState(null);
  const [rowError, setRowError] = useState(null); // { id, message }
  const [notice, setNotice] = useState('');
  const modalOpenerRef = useRef(null);

  useEffect(() => {
    if (!modal) modalOpenerRef.current?.focus();
  }, [modal]);

  // Catalog-wide totals (stat strip, category shelves, swap counts) are computed from the full
  // lists, read-only and bounded. They start only after the first page of results has loaded, and
  // a total that could not be read completely is hidden instead of shown as a smaller number.
  const hasLoaded = pagination !== null;
  useEffect(() => {
    if (!hasLoaded) return undefined;
    let active = true;
    (async () => {
      const MAX_PAGES = 10;
      const all = [];
      let complete = false;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        try {
          const result = await listIngredients({ status: 'all', sort: 'nameAsc', page, limit: 100 });
          all.push(...result.ingredients);
          if (page >= (result.pagination?.totalPages || 1)) { complete = true; break; }
        } catch { break; }
      }
      const swaps = {};
      let swapsComplete = false;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        try {
          const result = await listSubstitutions({ status: 'active', page, limit: 100 });
          (result.substitutions || []).forEach((sub) => {
            [sub.sourceIngredient?.id, sub.substituteIngredient?.id].forEach((id) => { if (id) swaps[id] = (swaps[id] || 0) + 1; });
          });
          if (page >= (result.pagination?.totalPages || 1)) { swapsComplete = true; break; }
        } catch { break; }
      }
      if (active) setOverview({ items: all, swaps, complete, swapsComplete });
    })();
    return () => { active = false; };
  }, [nonce, hasLoaded]);

  const openModal = (target, opener) => {
    modalOpenerRef.current = opener;
    setModal(target);
  };

  useEffect(() => {
    if (!loading && pagination && filters.page > Math.max(pagination.totalPages, 1)) {
      patchFilters({ page: Math.max(pagination.totalPages, 1) });
    }
  }, [filters.page, loading, pagination, patchFilters]);

  const runRowAction = async (id, action, successMessage) => {
    setRowError(null);
    try {
      await action();
      setNotice(successMessage);
    } catch (err) {
      if (err instanceof ApiError && err.isForbidden) onAuthorityLost?.();
      setRowError({ id, message: toMessage(err) });
    }
  };

  const handleSubmit = async (payload) => {
    if (modal === 'new') {
      return create(payload);
    }
    return update(modal.id, payload);
  };

  const clearFilters = () => patchFilters({
    search: '', category: '', allergen: '', status: 'active', sort: 'nameAsc',
  });
  const hasActiveCriteria = Boolean(
    filters.search.trim() || filters.category || filters.allergen || filters.status !== 'active',
  );
  const hasNonDefaultFilters = Boolean(
    hasActiveCriteria || filters.sort !== 'nameAsc',
  );
  const activeFilters = [
    ...(filters.search.trim() ? [{ key: 'search', label: `Search: ${filters.search.trim()}`, patch: { search: '' } }] : []),
    ...(filters.category ? [{ key: 'category', label: `Category: ${CATEGORY_LABELS[filters.category] || filters.category}`, patch: { category: '' } }] : []),
    ...(filters.allergen ? [{ key: 'allergen', label: `Allergen: ${ALLERGEN_LABELS[filters.allergen] || filters.allergen}`, patch: { allergen: '' } }] : []),
    ...(filters.status !== 'active' ? [{
      key: 'status',
      label: `Status: ${INGREDIENT_STATUS_FILTERS.find((item) => item.value === filters.status)?.label || filters.status}`,
      patch: { status: 'active' },
    }] : []),
    ...(filters.sort !== 'nameAsc' ? [{
      key: 'sort',
      label: `Sort: ${INGREDIENT_SORTS.find((item) => item.value === filters.sort)?.label || filters.sort}`,
      patch: { sort: 'nameAsc' },
    }] : []),
  ];

  const activeOverview = overview.items.filter((item) => item.isActive !== false);
  const shelfCounts = new Map();
  activeOverview.forEach((item) => shelfCounts.set(item.category, (shelfCounts.get(item.category) || 0) + 1));
  const knownCategories = INGREDIENT_CATEGORIES.map(({ value }) => value);
  // Every approved category is always a filter; categories outside the taxonomy appear only if data uses them.
  const shelves = [
    ...knownCategories,
    ...[...shelfCounts.keys()].filter((value) => !knownCategories.includes(value)),
  ];
  const allergenCounts = new Map();
  activeOverview.forEach((item) => (item.allergenTags || []).forEach((tag) => allergenCounts.set(tag, (allergenCounts.get(tag) || 0) + 1)));
  const known = (value) => (overview.complete ? value : '—');
  const stats = [
    [known(activeOverview.length), 'ingredients in the catalog'],
    [known(shelfCounts.size), 'categories'],
    [known(activeOverview.filter((item) => item.aliases?.length).length), 'with a local name'],
    [known(activeOverview.filter((item) => item.allergenTags?.length).length), 'carry allergen tags'],
  ];
  const statusTabs = [
    ['active', 'Active', known(activeOverview.length)],
    ['inactive', 'Archived', known(overview.items.length - activeOverview.length)],
    ['all', 'All', known(overview.items.length)],
  ];
  const groups = [];
  const grouped = new Map();
  items.forEach((ing) => {
    if (!grouped.has(ing.category)) { grouped.set(ing.category, []); groups.push(ing.category); }
    grouped.get(ing.category).push(ing);
  });
  const order = (category) => { const index = knownCategories.indexOf(category); return index < 0 ? 999 : index; };
  groups.sort((a, b) => order(a) - order(b));

  const renderFooter = (ing) => {
    if (!canWrite) return null;
    if (rowError && rowError.id === ing.id) {
      return <div className="wc-confirm-row">
        <span className="wc-ing-row-error" role="alert">{rowError.message}</span>
        <button className="wc-confirm-no" onClick={() => setRowError(null)}>Dismiss</button>
      </div>;
    }
    if (confirmArchiveId === ing.id) {
      return <div className="wc-confirm-row">
        <span>Archive {ing.name}?</span>
        <button type="button" className="wc-confirm-yes" onClick={async () => {
          await runRowAction(ing.id, () => archive(ing.id), `${ing.name} archived.`);
          setConfirmArchiveId(null);
        }}>Archive</button>
        <button type="button" className="wc-confirm-no" onClick={() => setConfirmArchiveId(null)}>Cancel</button>
      </div>;
    }
    return null;
  };

  return (
    <div className="wc-management-page wc-ingredients-page wc-ing2">
      <header className="wc-page-head wc-ing2-head">
        <div className="wc-page-head-copy wc-ing2-head-copy">
          <p className="wc-page-eyebrow wc-ing2-eyebrow">Catalog</p>
          <h1>Ingredients</h1>
          <p>The canonical ingredients every recipe and swap points to, with their local names, categories and allergen tags.</p>
        </div>
        <div className="wc-page-head-actions wc-ing2-head-actions">
          {!canWrite && <span className="wc-ing2-readonly"><Lock size={13} aria-hidden="true" /> Read-only</span>}
          {canWrite && (
            <Button className="wc-btn-primary wc-ing-add" onClick={(event) => openModal('new', event.currentTarget)}>
              <Plus size={16} /> Add ingredient
            </Button>
          )}
        </div>
      </header>

      <dl className="wc-ing2-stats">
        {stats.map(([value, label]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>

      <div className="wc-ing2-toolbar">
        <div className="wc-search">
          <Search size={15} aria-hidden="true" />
          <input aria-label="Search ingredients by name or alias" maxLength={100} placeholder="Search a name or local alias, like “bawang”"
            value={filters.search} onChange={(e) => patchFilters({ search: e.target.value })} />
        </div>
        <div className="wc-ing2-tabs" role="group" aria-label="Ingredient status">
          {statusTabs.map(([value, label, count]) => <button key={value} type="button" aria-pressed={filters.status === value}
            onClick={() => patchFilters({ status: value })}>{label} <span>{count}</span></button>)}
        </div>
        <select className="wc-ing-select" value={filters.sort} onChange={(e) => patchFilters({ sort: e.target.value })} aria-label="Sort ingredients">
          {INGREDIENT_SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>

      {activeFilters.length > 0 && (
        <div className="wc-ing-active-filters" role="group" aria-label="Active ingredient filters">
          <span className="wc-ing-active-label">Showing:</span>
          {activeFilters.map((filter) => (
            <button key={filter.key} type="button" className="wc-ing-filter-chip"
              aria-label={`Clear ${filter.key} filter${filter.key === 'search' ? '' : ` (${filter.label.split(': ')[1]})`}`}
              onClick={() => patchFilters(filter.patch)}>
              <span>{filter.label}</span><X size={13} aria-hidden="true" />
            </button>
          ))}
          {hasNonDefaultFilters && <button type="button" className="wc-ing-clear-filters" onClick={clearFilters}>Clear filters</button>}
        </div>
      )}

      {notice && <div className="wc-ing-notice" role="status">{notice}</div>}
      {error && (
        <div className="wc-ing-error" role="alert">
          <AlertCircle size={15} /> {error}
          <button className="wc-btn-secondary" onClick={reload}>Retry</button>
        </div>
      )}

      {!error && (
        <div className="wc-ing2-layout" aria-busy={loading}>
          <aside className="wc-ing2-side" aria-label="Ingredient filters">
            <section className="wc-ing2-panel">
              <h2>Categories</h2>
              <button type="button" className="wc-ing2-shelf" aria-pressed={filters.category === ''} onClick={() => patchFilters({ category: '' })}>
                <i className="dot all" /><span>All categories</span><b>{known(activeOverview.length)}</b>
              </button>
              {shelves.map((value) => <button key={value} type="button" className="wc-ing2-shelf" aria-pressed={filters.category === value}
                onClick={() => patchFilters({ category: filters.category === value ? '' : value })}>
                <i className="dot" style={{ '--hue': (knownCategories.indexOf(value) + 1) * 47 }} /><span>{ingredientCategoryLabel(value)}</span><b>{known(shelfCounts.get(value) || 0)}</b>
              </button>)}
            </section>
            <section className="wc-ing2-panel">
              <h2>Allergen tags</h2>
              <div className="wc-ing2-allergens" role="group" aria-label="Filter by allergen">
                {INGREDIENT_ALLERGEN_TAGS.map(({ value, label }) => <button key={value} type="button" aria-pressed={filters.allergen === value}
                  onClick={() => patchFilters({ allergen: filters.allergen === value ? '' : value })}>{label} <span>{known(allergenCounts.get(value) || 0)}</span></button>)}
              </div>
            </section>
          </aside>

          <div className="wc-ing2-main">
            {!loading && <ManagementPagination pagination={pagination} noun="ingredient" onPageChange={(page) => patchFilters({ page })} />}
            {loading && items.length > 0 && <div className="wc-ing-refresh-status" role="status">Updating ingredient results…</div>}
            {loading && items.length === 0 ? (
              <div className="wc-ing-status-line" role="status">Loading ingredients…</div>
            ) : items.length === 0 ? (
              <div className="wc-empty">
                <Carrot size={28} aria-hidden="true" />
                <div>
                  {hasActiveCriteria ? 'No ingredients match these filters.' : canWrite ? 'No ingredients yet. Add one to build the catalog.' : 'No ingredients are currently available.'}
                  {hasActiveCriteria && <button type="button" className="wc-ing-empty-reset" onClick={clearFilters}>Clear filters and show active ingredients</button>}
                </div>
              </div>
            ) : groups.map((category) => <section className="wc-ing2-group" key={category} aria-label={ingredientCategoryLabel(category)}>
              <h2>{ingredientCategoryLabel(category)} <span>{grouped.get(category).length} {grouped.get(category).length === 1 ? 'item' : 'items'}</span></h2>
              <ul className="wc-ing2-grid">
                {grouped.get(category).map((ing) => {
                  const swaps = overview.swaps[ing.id] || 0;
                  const footer = renderFooter(ing);
                  return <li key={ing.id} className={`wc-ing2-card ${ing.isActive ? '' : 'archived'}`}>
                    <div className="wc-ing2-card-top">
                      <span className="wc-ing2-avatar" style={{ '--hue': (knownCategories.indexOf(ing.category) + 1) * 47 }} aria-hidden="true">{ing.name.charAt(0).toUpperCase()}</span>
                      <span className="wc-ing2-name"><strong>{ing.name}</strong>
                        <em>{ing.aliases?.length ? `aka ${ing.aliases.join(', ')}` : 'No local name yet'}</em></span>
                      {canWrite && !footer ? <span className="wc-row-actions">
                        <button className="wc-icon-btn" onClick={(event) => openModal(ing, event.currentTarget)} aria-label={`Edit ${ing.name}`}><Pencil size={15} /></button>
                        {ing.isActive ? (
                          <button className="wc-icon-btn danger" onClick={() => { setRowError(null); setConfirmArchiveId(ing.id); }} aria-label={`Archive ${ing.name}`}><Archive size={15} /></button>
                        ) : (
                          <button className="wc-icon-btn" onClick={() => runRowAction(ing.id, () => restore(ing.id), `${ing.name} restored.`)} aria-label={`Restore ${ing.name}`}><ArchiveRestore size={15} /></button>
                        )}
                      </span> : <span className={`wc-ing2-dot ${ing.isActive ? '' : 'off'}`} title={ing.isActive ? 'Active' : 'Archived'} aria-label={ing.isActive ? 'Active' : 'Archived'} />}
                    </div>
                    {footer || <div className="wc-ing2-tags">
                      {(ing.allergenTags || []).map((tag) => <span className="allergen" key={tag}><AlertTriangle size={11} aria-hidden="true" /> {ALLERGEN_LABELS[tag] || tag}</span>)}
                      {swaps > 0 && <span className="swap" title={overview.swapsComplete ? undefined : 'At least this many'}><Replace size={11} aria-hidden="true" /> {swaps} {swaps === 1 ? 'swap' : 'swaps'}</span>}
                      {!ing.allergenTags?.length && (swaps === 0 ? !overview.swapsComplete : false) && <span className="none">No allergen tags</span>}
                      {!ing.allergenTags?.length && swaps === 0 && overview.swapsComplete && <span className="none">No allergen tags · no swaps</span>}
                      {!ing.isActive && <span className="none">Archived</span>}
                    </div>}
                  </li>;
                })}
              </ul>
            </section>)}

          </div>
        </div>
      )}

      {canWrite && modal && (
        <IngredientModal
          ingredient={modal === 'new' ? null : modal}
          onClose={() => setModal(null)}
          onSubmit={handleSubmit}
          onSuccess={(saved) => setNotice(`${saved?.name || (modal === 'new' ? 'Ingredient' : modal.name)} ${modal === 'new' ? 'added' : 'updated'}.`)}
          onAuthorityLost={onAuthorityLost}
        />
      )}
    </div>
  );
}

export function ingredientModalInitialForm(ingredient, initialValues) {
  return {
    name: initialValues ? String(initialValues.name ?? '').trim() : ingredient?.name ?? '',
    aliasesText: initialValues ? (initialValues.aliases || []).join(', ') : (ingredient?.aliases || []).join(', '),
    category: initialValues?.category ?? (ingredient ? editableIngredientCategory(ingredient.category) : DEFAULT_CATEGORY),
    allergenTags: initialValues?.allergenTags || ingredient?.allergenTags || [],
    isActive: ingredient ? ingredient.isActive : true,
  };
}

export async function submitIngredientForm({ form, ingredient, onSubmit }) {
  const fieldErrors = validateIngredientForm(form);
  if (Object.keys(fieldErrors).length > 0) return { status: 'validation', fieldErrors };

  const values = ingredientFormValues(form);
  let payload = values;
  if (ingredient) {
    payload = {};
    if (values.name !== ingredient.name) payload.name = values.name;
    if (!arraysEqual(values.aliases, ingredient.aliases || [])) payload.aliases = values.aliases;
    if (values.category !== ingredient.category) payload.category = values.category;
    if (!arraysEqual(values.allergenTags, ingredient.allergenTags || [])) payload.allergenTags = values.allergenTags;
    if (form.isActive !== ingredient.isActive) payload.isActive = form.isActive;
    if (Object.keys(payload).length === 0) return { status: 'unchanged' };
  }

  try {
    return { status: 'success', ingredient: await onSubmit(payload), payload };
  } catch (error) {
    return {
      status: 'error',
      error,
      fieldErrors: error instanceof ApiError && error.isValidationError
        ? ingredientFieldErrorsFromDetails(error.details)
        : {},
    };
  }
}

function ingredientFormIsUnchanged(form, ingredient) {
  if (!ingredient) return false;
  const values = ingredientFormValues(form);
  return values.name === ingredient.name
    && arraysEqual(values.aliases, ingredient.aliases || [])
    && values.category === ingredient.category
    && arraysEqual(values.allergenTags, ingredient.allergenTags || [])
    && form.isActive === ingredient.isActive;
}

export function ingredientSubmitErrorMessage(error, editing = false) {
  if (!editing && error instanceof ApiError && error.code === 'INGREDIENT_ALREADY_EXISTS') {
    return 'An Ingredient with this name already exists. Review the Ingredient catalog, including archived records.';
  }
  return toMessage(error);
}

export function IngredientModal({ ingredient, initialValues, sourceContext, elevated = false, onClose, onSubmit, onSuccess, onAuthorityLost }) {
  const editing = Boolean(ingredient);

  const [form, setForm] = useState(() => ingredientModalInitialForm(ingredient, initialValues));
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const dialogRef = useRef(null);
  const collisionGenerationRef = useRef(0);
  const collisionOverrideRef = useRef(null);
  const [collisionState, setCollisionState] = useState({ status: 'idle', signature: null, warnings: [], stale: false });
  const aliasAnalysis = analyzeAliases(form.aliasesText);
  const canonicalNameLength = form.name.trim().length;
  const collisionSignature = ingredientAliasCollisionSignature(form, ingredient);
  const collisionInputValid = !validateIngredientForm(form).name && !validateIngredientForm(form).aliases;

  useEffect(() => {
    if (!dialogRef.current) return;
    const controls = [...dialogRef.current.querySelectorAll('button, input, select')];
    const firstInvalid = controls.find((control) => {
      if (control.getAttribute('aria-invalid') === 'true') return true;
      let parent = control.parentNode;
      while (parent && parent !== dialogRef.current) {
        if (parent.getAttribute?.('role') === 'group' && parent.getAttribute('aria-invalid') === 'true') return true;
        parent = parent.parentNode;
      }
      return false;
    });
    firstInvalid?.focus();
  }, [fieldErrors]);

  useEffect(() => {
    collisionOverrideRef.current = null;
    const generation = ++collisionGenerationRef.current;
    setCollisionState((current) => ({
      ...current,
      status: collisionInputValid ? 'checking' : 'idle',
      signature: null,
      stale: current.warnings.length > 0,
    }));
    if (!collisionInputValid) return undefined;

    const timer = setTimeout(async () => {
      const values = ingredientFormValues(form);
      try {
        const warnings = await findIngredientAliasCollisions({
          name: values.name,
          aliases: values.aliases,
          ingredientId: ingredient?.id,
        });
        if (generation !== collisionGenerationRef.current) return;
        setCollisionState({ status: 'success', signature: collisionSignature, warnings, stale: false });
      } catch (error) {
        if (generation !== collisionGenerationRef.current) return;
        if (error instanceof ApiError && error.isForbidden) onAuthorityLost?.();
        setCollisionState((current) => ({ ...current, status: 'unavailable', signature: collisionSignature, stale: current.warnings.length > 0 }));
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [collisionSignature, collisionInputValid, ingredient?.id, onAuthorityLost]);

  const clearFieldError = (field) => {
    setFieldErrors((errors) => clearIngredientFieldError(errors, field));
    setFormError('');
  };

  const toggleAllergen = (tag) => {
    clearFieldError('allergenTags');
    setForm((f) => ({
      ...f,
      allergenTags: f.allergenTags.includes(tag)
        ? f.allergenTags.filter((t) => t !== tag)
        : [...f.allergenTags, tag],
    }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (savingRef.current) return;
    setFormError('');
    const localErrors = validateIngredientForm(form);
    setFieldErrors(localErrors);
    if (Object.keys(localErrors).length > 0) return;
    if (ingredientFormIsUnchanged(form, ingredient)) {
      onClose();
      return;
    }
    savingRef.current = true;
    setSaving(true);

    const signature = ingredientAliasCollisionSignature(form, ingredient);
    if (collisionOverrideRef.current !== signature) {
      const generation = ++collisionGenerationRef.current;
      const values = ingredientFormValues(form);
      try {
        const warnings = await findIngredientAliasCollisions({
          name: values.name,
          aliases: values.aliases,
          ingredientId: ingredient?.id,
        });
        if (generation !== collisionGenerationRef.current) return;
        const alreadyDisplayed = collisionState.status === 'success'
          && collisionState.signature === signature
          && collisionWarningsEqual(collisionState.warnings, warnings);
        setCollisionState({ status: 'success', signature, warnings, stale: false });
        if (warnings.length > 0 && !alreadyDisplayed) {
          collisionOverrideRef.current = signature;
          savingRef.current = false;
          setSaving(false);
          return;
        }
      } catch (error) {
        if (generation !== collisionGenerationRef.current) return;
        if (error instanceof ApiError && error.isForbidden) onAuthorityLost?.();
        setCollisionState((current) => ({ ...current, status: 'unavailable', signature, stale: current.warnings.length > 0 }));
        collisionOverrideRef.current = signature;
        savingRef.current = false;
        setSaving(false);
        return;
      }
    }
    collisionOverrideRef.current = null;
    const result = await submitIngredientForm({ form, ingredient, onSubmit });
    if (result.status === 'success') {
      onSuccess?.(result.ingredient);
      onClose();
    } else if (result.status === 'unchanged') {
      onClose();
    } else if (result.status === 'validation') {
      setFieldErrors(result.fieldErrors);
    } else {
      const { error } = result;
      if (error instanceof ApiError && error.isForbidden) onAuthorityLost?.();
      setFieldErrors(result.fieldErrors);
      if (error instanceof ApiError && error.isValidationError) {
        setFormError('Please fix the highlighted fields.');
      } else setFormError(ingredientSubmitErrorMessage(error, editing));
    }
    savingRef.current = false;
    setSaving(false);
  };

  const requestClose = () => { if (!savingRef.current) onClose(); };
  const handleDialogKeyDown = (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); requestClose(); return; }
    if (event.key !== 'Tab') return;
    const controls = [...dialogRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])')];
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  return (
    <div className={`wc-modal-overlay${sourceContext || elevated ? ' wc-author-ingredient-modal' : ''}`} onMouseDown={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) requestClose(); }} onKeyDown={(event) => event.stopPropagation()}>
      <div ref={dialogRef} className="wc-modal wc-ingredient-dialog" role="dialog" aria-modal="true" aria-labelledby="ingredient-modal-title" onMouseDown={(event) => event.stopPropagation()} onKeyDown={handleDialogKeyDown}>
        <div className="wc-modal-header">
          <div>
            <p className="wc-ing-dialog-eyebrow">Ingredient catalog</p>
            <h2 id="ingredient-modal-title">{editing ? 'Edit ingredient' : 'Add ingredient'}</h2>
          </div>
          <button type="button" className="wc-modal-close" disabled={saving} onClick={requestClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {sourceContext && <div className="wc-ing-import-context"><strong>Imported source</strong><span>{sourceContext}</span></div>}

        {editing && !ingredient.isActive && (
          <div className="wc-ing-archived-note">
            This ingredient is archived — hidden from the app and from recipe/substitution
            pickers, but not deleted. Set its status back to Active to restore it.
          </div>
        )}

        <form onSubmit={submit}>
          <section className="wc-ing-form-section" aria-labelledby="ingredient-identity-heading">
            <h3 id="ingredient-identity-heading">Identity</h3>
          <div className="wc-field">
            <label htmlFor="ingredient-name">Name</label>
            <input
              id="ingredient-name"
              disabled={saving}
              value={form.name}
              onChange={(e) => {
                clearFieldError('name');
                setForm({ ...form, name: e.target.value });
              }}
              placeholder="e.g. Butter"
              required
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby="ingredient-name-hint ingredient-name-error"
              autoFocus
            />
            <div id="ingredient-name-hint" className="wc-ing-modal-hint">
              {canonicalNameLength >= INGREDIENT_FORM_LIMITS.name * 0.8 && <>{canonicalNameLength}/{INGREDIENT_FORM_LIMITS.name} trimmed characters.</>}
            </div>
            <div id="ingredient-name-error" className="wc-ing-field-error" role="alert">{fieldErrors.name || ''}</div>
          </div>
          <div className="wc-field">
            <label htmlFor="ingredient-aliases">Aliases</label>
            <input
              id="ingredient-aliases"
              disabled={saving}
              value={form.aliasesText}
              onChange={(e) => {
                clearFieldError('aliases');
                setForm({ ...form, aliasesText: e.target.value });
              }}
              placeholder="e.g. sweet cream butter, unsalted butter"
              aria-invalid={Boolean(fieldErrors.aliases)}
              aria-describedby="ingredient-aliases-hint ingredient-aliases-error ingredient-alias-collisions"
            />
            <div id="ingredient-aliases-hint" className="wc-ing-modal-hint">
              Optional. Separate with commas.
              {aliasAnalysis.entries.length >= INGREDIENT_FORM_LIMITS.aliases * 0.8 && <> {aliasAnalysis.entries.length}/{INGREDIENT_FORM_LIMITS.aliases} entries; {INGREDIENT_FORM_LIMITS.alias} characters each.</>}
              {aliasAnalysis.duplicateCount > 0 && (
                <> {aliasAnalysis.duplicateCount} case-insensitive duplicate{aliasAnalysis.duplicateCount === 1 ? '' : 's'} will be removed, keeping the first spelling.</>
              )}
            </div>
            <div id="ingredient-aliases-error" className="wc-ing-field-error" role="alert">{fieldErrors.aliases || ''}</div>
            <AliasCollisionWarnings state={collisionState} />
          </div>
          </section>

          <section className="wc-ing-form-section" aria-labelledby="ingredient-classification-heading">
            <h3 id="ingredient-classification-heading">Classification</h3>
          <div className="wc-field">
            <label htmlFor="ingredient-category">Category</label>
            {editing && !INGREDIENT_CATEGORY_VALUES.has(ingredient.category) && (
              <div className="wc-ing-modal-hint">
                Current legacy category: {ingredientCategoryLabel(ingredient.category)}. Choose an
                approved category before saving.
              </div>
            )}
            <select
              id="ingredient-category"
              disabled={saving}
              value={form.category}
              onChange={(e) => {
                clearFieldError('category');
                setForm({ ...form, category: e.target.value });
              }}
              aria-invalid={Boolean(fieldErrors.category)}
              aria-describedby="ingredient-category-error"
              required
            >
              {form.category === '' && (
                <option value="" disabled>Choose a category</option>
              )}
              {INGREDIENT_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
            <div id="ingredient-category-error" className="wc-ing-field-error" role="alert">{fieldErrors.category || ''}</div>
          </div>

          <div className="wc-field">
            <span id="ingredient-allergens-label" className="wc-ing-field-label">Allergen tags</span>
            <div className="wc-chip-group" role="group" aria-labelledby="ingredient-allergens-label" aria-describedby="ingredient-allergens-hint ingredient-allergens-error" aria-invalid={Boolean(fieldErrors.allergenTags)}>
              {INGREDIENT_ALLERGEN_TAGS.map((tag) => (
                <button
                  type="button"
                  key={tag.value}
                  disabled={saving}
                  className={`wc-chip ${form.allergenTags.includes(tag.value) ? 'selected' : ''}`}
                  onClick={() => toggleAllergen(tag.value)}
                  aria-pressed={form.allergenTags.includes(tag.value)}
                >
                  {tag.label}
                </button>
              ))}
            </div>
            <div id="ingredient-allergens-hint" className="wc-ing-modal-hint">
              Set by you, never guessed.
            </div>
            <div id="ingredient-allergens-error" className="wc-ing-field-error" role="alert">{fieldErrors.allergenTags || ''}</div>
          </div>
          </section>

          {editing && (
            <section className="wc-ing-form-section" aria-labelledby="ingredient-availability-heading">
              <h3 id="ingredient-availability-heading">Availability</h3>
              <div className="wc-field">
                <span id="ingredient-status-label" className="wc-ing-field-label">Status</span>
                <div className="wc-status-toggle" role="group" aria-labelledby="ingredient-status-label">
                  <button
                    type="button"
                    disabled={saving}
                    className={form.isActive ? 'selected active-opt' : ''}
                    onClick={() => setForm({ ...form, isActive: true })}
                    aria-pressed={form.isActive}
                  >
                    Active
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    className={!form.isActive ? 'selected inactive-opt' : ''}
                    onClick={() => setForm({ ...form, isActive: false })}
                    aria-pressed={!form.isActive}
                  >
                    Archived
                  </button>
                </div>
              </div>
            </section>
          )}

          {formError && (
            <div className="wc-auth-error" role="alert"><AlertCircle size={14} /> {formError}</div>
          )}

          <div className="wc-modal-actions">
            <button type="button" className="wc-btn-secondary" disabled={saving} onClick={requestClose}>
              Cancel
            </button>
            <button type="submit" className="wc-btn-primary" disabled={saving}>
              <Check size={15} /> {saving ? 'Saving…' : editing ? 'Save changes' : 'Add ingredient'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
