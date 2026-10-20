import { Fragment, useEffect, useRef, useState } from 'react';
import { Search, X, AlertCircle } from 'lucide-react';
import { ApiError } from './apiClient.js';
import { listIngredients } from './ingredientApi.js';
import { CATEGORY_LABELS } from './ingredientOptions.js';

// ---------------------------------------------------------------------------
// Canonical ingredient picker.
//
// Recipes and substitutions both reference canonical Ingredients by public id.
// The admin never types a Mongo id — this combobox searches the Ingredient REST
// API by name and hands back a { id, name } pair. `SubstitutionsTab.jsx` still
// carries its own inline equivalent from an earlier slice; unifying the two is
// deferred low-risk cleanup (it would mean editing a shipped slice).
//
// The `.wc-ipick-*` styling lives in the consuming tab's <style> block
// (RecipesTab.jsx) so multiple mounted instances don't each emit a <style>.
//
// `searchStatus` controls which ingredients the search offers:
//   - 'active' (default) — recipe create / ingredient-array replacement,
//     because the backend rejects a recipe that references an archived
//     ingredient on create, on any ingredients-array replacement, and on
//     reactivation (RECIPE_INGREDIENT_INACTIVE / RECIPE_INGREDIENT_NOT_FOUND).
//   - 'all' — list filters, so an admin can narrow a view to a specific
//     archived ingredient. Archived hits are labelled so the admin is never
//     misled into treating one as an active, selectable choice.
// ---------------------------------------------------------------------------

const PICKER_LIMIT = 100;

let pickerSequence = 0;

// Bold the part of a name that matches what was typed (text content stays the plain name).
function Highlight({ text, query }) {
  const needle = query.trim();
  if (!needle) return text;
  const at = text.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return text;
  return <>{text.slice(0, at)}<mark>{text.slice(at, at + needle.length)}</mark>{text.slice(at + needle.length)}</>;
}

// Side note for an option: the alias that matched (if the name did not) and the category.
function optionMeta(ing, query) {
  const needle = query.trim().toLowerCase();
  const parts = [];
  if (needle && !ing.name.toLowerCase().includes(needle)) {
    const alias = (ing.aliases || []).find((value) => value.toLowerCase().includes(needle));
    if (alias) parts.push(`also called “${alias}”`);
  }
  const category = CATEGORY_LABELS?.[ing.category];
  if (category) parts.push(category);
  return parts.join(' · ');
}

function toSafeMessage(err) {
  if (err instanceof ApiError) {
    if (err.isNetworkError) return err.message;
    if (err.isUnauthorized) return 'Your session has expired. Please sign in again.';
    return err.message;
  }
  return 'Something went wrong. Please try again.';
}

export default function IngredientPicker({
  value,
  onChange,
  placeholder = 'Search ingredients…',
  ariaLabel,
  autoFocus = false,
  compact = false,
  disabled = false,
  searchStatus = 'active',
  unavailableLabel = 'Unavailable',
  onCreate,
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Monotonic request id — a slow earlier search must never overwrite a newer
  // result.
  const reqIdRef = useRef(0);
  const blurTimerRef = useRef(null);
  const [active, setActive] = useState(0);
  const listId = useRef(`wc-ipick-${++pickerSequence}`).current;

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
          limit: PICKER_LIMIT,
        });
        if (cancelled || reqId !== reqIdRef.current) return;
        const browsing = !query.trim();
        const ordered = browsing
          ? [...ingredients].sort((a, b) => (CATEGORY_LABELS?.[a.category] || 'zzz').localeCompare(CATEGORY_LABELS?.[b.category] || 'zzz') || a.name.localeCompare(b.name))
          : ingredients;
        setResults(ordered);
        setActive(0);
        setLoading(false);
      } catch (err) {
        if (cancelled || reqId !== reqIdRef.current) return;
        setResults([]);
        setError(toSafeMessage(err));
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
  useEffect(() => {
    if (!open) return;
    document.getElementById?.(`${listId}-opt-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open, listId]);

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
    const unavailable = value.unavailable === true;
    return (
      <div className={`wc-ipick ${compact ? 'compact' : ''}`}>
        <div className={`wc-ipick-selected ${unavailable ? 'unavailable' : ''}`}>
          <span className="wc-ipick-name">{unavailable ? unavailableLabel : value.name}</span>
          {!disabled && (
            <button
              type="button"
              className="wc-ipick-clear"
              onClick={clear}
              aria-label={`Clear ${ariaLabel || 'ingredient'}`}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`wc-ipick ${compact ? 'compact' : ''}`}>
      <div className={`wc-ipick-input ${disabled ? 'disabled' : ''}`}>
        <Search size={14} />
        <input
          type="text"
          value={query}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoFocus={autoFocus}
          disabled={disabled}
          role="combobox"
          aria-expanded={open && !disabled}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && results[active] ? `${listId}-opt-${active}` : undefined}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!open) setOpen(true);
              else if (results.length) setActive((index) => Math.min(index + 1, results.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (results.length) setActive((index) => Math.max(index - 1, 0));
            } else if (e.key === 'Enter' && open && !loading && results[active]) {
              e.preventDefault();
              select(results[active]);
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onBlur={() => {
            blurTimerRef.current = setTimeout(() => setOpen(false), 150);
          }}
        />
      </div>

      {open && !disabled && (
        <div className="wc-ipick-menu" role="listbox" id={listId}>
          {loading ? (
            <div className="wc-ipick-note">Searching…</div>
          ) : error ? (
            <div className="wc-ipick-note error">
              <AlertCircle size={13} /> {error}
            </div>
          ) : results.length === 0 ? (
            <div className="wc-ipick-note">
              {searchStatus === 'active' ? 'No active ingredients' : 'No ingredients'}
              {query.trim() ? ' match.' : ' found.'}
            </div>
          ) : (
            <>
              {results.map((ing, index) => (
                <Fragment key={ing.id}>
                  {!query.trim() && (index === 0 || results[index - 1].category !== ing.category) && CATEGORY_LABELS?.[ing.category]
                    && <div className="wc-ipick-group" role="presentation">{CATEGORY_LABELS[ing.category]}</div>}
                <button
                  type="button"
                  id={`${listId}-opt-${index}`}
                  role="option"
                  aria-selected={index === active}
                  data-meta={optionMeta(ing, query) || undefined}
                  className={`wc-ipick-option${index === active ? ' active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => select(ing)}
                >
                  <span><Highlight text={ing.name} query={query} /></span>
                  {ing.isActive === false && <span className="wc-ipick-opt-tag">archived</span>}
                </button>
                </Fragment>
              ))}
              {results.length >= PICKER_LIMIT && <div className="wc-ipick-note hint">Showing the first {PICKER_LIMIT}. Keep typing to narrow it down.</div>}
            </>
          )}
          {typeof onCreate === 'function' && query.trim().length >= 2 && !loading && (
            <button type="button" className="wc-ipick-create"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { const name = query.trim(); setOpen(false); setQuery(''); onCreate(name); }}>
              <span aria-hidden="true">+</span> Can’t find it? Add “{query.trim()}” as a new ingredient
            </button>
          )}
        </div>
      )}
    </div>
  );
}