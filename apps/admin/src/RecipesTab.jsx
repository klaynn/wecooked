import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Archive, ArchiveRestore, ArrowRight, ChefHat, Clock, Lock, Pencil, Plus, Search, X } from 'lucide-react';
import { ApiError } from './apiClient.js';
import { archiveRecipe, getRecipe, listRecipes, restoreRecipe } from './recipeApi.js';
import { archiveRecipeAndRefresh, restoreRecipeAndRefresh } from './recipeCatalogMutations.js';
import IngredientPicker from './IngredientPicker.jsx';
import {
  DIETARY_TAG_LABELS, DIFFICULTY_LABELS, MAX_PREP_TIME_MINUTES,
  RECIPE_CATEGORIES, RECIPE_DIETARY_TAGS, RECIPE_DIFFICULTIES, RECIPE_REGIONS,
  RECIPE_SORTS, RECIPE_STATUS_FILTERS, categoryLabel, regionLabel,
} from './recipeOptions.js';
import RecipeAuthoringWizard from './recipeAuthoring/RecipeAuthoringWizard.jsx';
import RecipeDetailsModal from './recipeAuthoring/RecipeDetailsModal.jsx';
import { formatDuration, statusLabel } from './recipeAuthoring/recipeAuthoringModel.js';
import { completionMessage, reviewState } from './moderatorProbation.js';
import { attributionLines, editedByBadge } from './recipeAttribution.js';
import ManagementPagination from './ManagementPagination.jsx';
import RecipeDraftReview from './RecipeDraftReview.jsx';

const PAGE_LIMIT = 20;
function message(error) {
  if (error instanceof ApiError) {
    if (error.isUnauthorized) return 'Your session has expired. Please sign in again.';
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}

function useRecipes(enabled = true) {
  const [filters, setFilters] = useState({ search: '', region: '', category: '', difficulty: '', dietaryTag: '', maxPrepTimeMinutes: '', ingredient: null, status: 'active', sort: 'titleAsc', page: 1 });
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState({ items: [], pagination: null, loading: true, error: '' });
  const reload = useCallback(() => setNonce((value) => value + 1), []);
  const patchFilters = useCallback((patch) => setFilters((current) => ({ ...current, ...patch, page: 'page' in patch ? patch.page : 1 })), []);
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    const timer = setTimeout(async () => {
      setState((current) => ({ ...current, loading: true, error: '' }));
      try {
        const result = await listRecipes({
          search: filters.search.trim() || undefined, region: filters.region || undefined,
          category: filters.category || undefined, difficulty: filters.difficulty || undefined,
          dietaryTag: filters.dietaryTag || undefined, ingredientId: filters.ingredient?.id || undefined,
          maxPrepTimeMinutes: filters.maxPrepTimeMinutes === '' ? undefined : Number(filters.maxPrepTimeMinutes),
          status: filters.status, sort: filters.sort, page: filters.page, limit: PAGE_LIMIT,
        });
        if (active) setState({ items: result.recipes, pagination: result.pagination, loading: false, error: '' });
      } catch (error) { if (active) setState({ items: [], pagination: null, loading: false, error: message(error) }); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [enabled, filters, nonce]);
  return { filters, patchFilters, reload, nonce, ...state };
}

export default function RecipesTab({ canWrite = false, canUploadRecipeImage = false, onAuthorityLost }) {
  const [view, setView] = useState('catalog');
  const { filters, patchFilters, reload, nonce, items, pagination, loading, error } = useRecipes(view === 'catalog');
  const [modal, setModal] = useState(null);
  const [draftRefreshToken, setDraftRefreshToken] = useState(0);
  const [confirmArchive, setConfirmArchive] = useState(null);
  const [rowState, setRowState] = useState({ id: null, error: '' });
  const [notice, setNotice] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [detail, setDetail] = useState(null);
  const [counts, setCounts] = useState(null);
  const rowFlight = useRef(false);
  const opener = useRef(null);
  const draftWasSaved = useRef(false);
  const open = (value) => { opener.current = document.activeElement; setModal(value); };
  const close = () => {
    setModal(null);
    if (view === 'draftReview' && draftWasSaved.current) {
      draftWasSaved.current = false;
      setDraftRefreshToken((value) => value + 1);
    }
    requestAnimationFrame(() => opener.current?.focus?.());
  };

  const selectedRecipeId = (items.find((recipe) => recipe.id === selectedId) || items[0])?.id;
  useEffect(() => {
    if (!selectedRecipeId) { setDetail(null); return undefined; }
    let active = true;
    getRecipe(selectedRecipeId).then((recipe) => { if (active) setDetail(recipe); }).catch(() => { if (active) setDetail(null); });
    return () => { active = false; };
  }, [selectedRecipeId, nonce]);
  // Status counts start only after the first list response so leaving for Draft review
  // before the catalog has loaded issues no extra requests.
  const hasLoaded = pagination !== null;
  useEffect(() => {
    if (view !== 'catalog' || !hasLoaded) return undefined;
    let active = true;
    Promise.all(['active', 'inactive', 'all'].map((status) => listRecipes({ status, page: 1, limit: 1 })
      .then((result) => result.pagination?.total ?? null).catch(() => null)))
      .then(([activeCount, inactive, all]) => { if (active) setCounts({ active: activeCount, inactive, all }); });
    return () => { active = false; };
  }, [view, nonce, hasLoaded]);

  const lifecycle = async (recipe, action) => {
    if (rowFlight.current) return;
    rowFlight.current = true; setRowState({ id: recipe.id, error: '' }); setNotice('');
    try {
      const updated = action === 'archive'
        ? await archiveRecipeAndRefresh(recipe.id, recipe.updatedAt, reload, archiveRecipe)
        : await restoreRecipeAndRefresh(recipe.id, recipe.updatedAt, reload, restoreRecipe);
      setNotice(`${updated.title} is now ${action === 'archive' ? 'archived' : 'restored'}.`);
    } catch (error) {
      if (error instanceof ApiError && error.isForbidden) onAuthorityLost?.();
      setRowState({ id: recipe.id, error: error?.code === 'RECIPE_EDIT_CONFLICT' ? 'This recipe changed. Reload the table and try again.' : message(error) });
    } finally { rowFlight.current = false; setConfirmArchive(null); }
  };

  useEffect(() => {
    if (!loading && pagination && filters.page > Math.max(pagination.totalPages, 1)) {
      patchFilters({ page: Math.max(pagination.totalPages, 1) });
    }
  }, [filters.page, loading, pagination, patchFilters]);

  if (view === 'draftReview' && canWrite) {
    return <div className="wc-management-page wc-recipes-page wc-draft-page">
      <header className="wc-page-head wc-page-heading">
        <div className="wc-page-head-copy">
          <p className="wc-page-eyebrow">Catalog</p>
          <h1>Recipes</h1>
          <p>Review saved Drafts against current server readiness before publishing.</p>
        </div>
        <div className="wc-page-head-actions">
          <div className="wc-view-tabs" role="group" aria-label="Recipe view">
            <button className="wc-btn-secondary" aria-pressed="false" onClick={() => setView('catalog')}>Catalog</button>
            <button className="wc-btn-secondary active" aria-pressed="true">Draft review</button>
          </div>
        </div>
      </header>
      <RecipeDraftReview onOpenDraft={open} onAuthorityLost={onAuthorityLost} refreshToken={draftRefreshToken} />
      {modal && <RecipeAuthoringWizard
        recipe={modal}
        canUploadRecipeImage={canUploadRecipeImage}
        onAuthorityLost={onAuthorityLost}
        onClose={close}
        onSaved={() => { draftWasSaved.current = true; }}
        onPublished={(recipe) => {
          setNotice(completionMessage(recipe));
          draftWasSaved.current = true;
          close();
        }}
      />}
    </div>;
  }

  const emDash = <span className="wc-rcp-muted">—</span>;
  const clearFilters = () => patchFilters({
    search: '', region: '', category: '', difficulty: '', dietaryTag: '',
    maxPrepTimeMinutes: '', ingredient: null, status: 'active', sort: 'titleAsc',
  });
  const hasActiveCriteria = Boolean(
    filters.search.trim() || filters.region || filters.category || filters.difficulty
      || filters.dietaryTag || filters.maxPrepTimeMinutes !== '' || filters.ingredient
      || filters.status !== 'active',
  );
  const activeFilters = [
    ...(filters.search.trim() ? [{ key: 'search', label: `Search: ${filters.search.trim()}`, patch: { search: '' } }] : []),
    ...(filters.region ? [{ key: 'region', label: `Region: ${regionLabel(filters.region) || filters.region}`, patch: { region: '' } }] : []),
    ...(filters.category ? [{ key: 'category', label: `Category: ${categoryLabel(filters.category) || filters.category}`, patch: { category: '' } }] : []),
    ...(filters.difficulty ? [{ key: 'difficulty', label: `Difficulty: ${DIFFICULTY_LABELS[filters.difficulty] || filters.difficulty}`, patch: { difficulty: '' } }] : []),
    ...(filters.dietaryTag ? [{ key: 'dietaryTag', label: `Dietary: ${DIETARY_TAG_LABELS[filters.dietaryTag] || filters.dietaryTag}`, patch: { dietaryTag: '' } }] : []),
    ...(filters.maxPrepTimeMinutes !== '' ? [{ key: 'maxPrepTimeMinutes', label: `Max prep: ${filters.maxPrepTimeMinutes} min`, patch: { maxPrepTimeMinutes: '' } }] : []),
    ...(filters.ingredient ? [{ key: 'ingredient', label: `Ingredient: ${filters.ingredient.name || 'Selected'}`, patch: { ingredient: null } }] : []),
    ...(filters.status !== 'active' ? [{
      key: 'status',
      label: `Lifecycle: ${RECIPE_STATUS_FILTERS.find((item) => item.value === filters.status)?.label || filters.status}`,
      patch: { status: 'active' },
    }] : []),
    ...(filters.sort !== 'titleAsc' ? [{
      key: 'sort',
      label: `Sort: ${RECIPE_SORTS.find((item) => item.value === filters.sort)?.label || filters.sort}`,
      patch: { sort: 'titleAsc' },
    }] : []),
  ];
  const statusTabs = [
    ['active', 'Active', counts?.active],
    ['inactive', 'Archived', counts?.inactive],
    ['all', 'All', counts?.all],
  ];
  const pageOffset = ((filters.page || 1) - 1) * PAGE_LIMIT;
  const selected = items.find((recipe) => recipe.id === selectedId) || items[0] || null;
  const detailMatches = Boolean(detail && selected && detail.id === selected.id);
  const selectedIngredients = (detailMatches ? detail.ingredients : selected?.ingredients) || [];
  const stepCount = detailMatches ? detail.instructions?.length : selected?.instructions?.length;
  const totalMinutes = (selected?.prepTimeMinutes || 0) + (selected?.cookTimeMinutes || 0);
  const lifecycleLabel = (recipe) => (recipe.isActive === false ? 'Archived' : recipe.publicationStatus === 'draft' ? 'Draft' : 'Active');
  const ingredientName = (line) => line?.ingredient?.name || line?.name || line?.ingredientName || '';

  return <div className="wc-management-page wc-recipes-page wc-rcp2">
    <header className="wc-page-head wc-rcp2-head">
      <div className="wc-page-head-copy wc-rcp2-head-copy">
        <p className="wc-page-eyebrow wc-rcp2-eyebrow">Catalog</p>
        <h1>Recipes</h1>
        <p>Browse the catalog, preview a recipe, then open it to review or edit.</p>
      </div>
      <div className="wc-page-head-actions wc-rcp2-head-actions">
        {!canWrite && <span className="wc-rcp2-readonly"><Lock size={13} aria-hidden="true" /> Read-only</span>}
        {canWrite && <div className="wc-view-tabs" role="group" aria-label="Recipe view"><button className="wc-btn-secondary active" aria-pressed="true">Catalog</button><button className="wc-btn-secondary" aria-pressed="false" onClick={() => setView('draftReview')}>Draft review</button></div>}
        {canWrite && <button type="button" className="wc-btn-primary wc-add-recipe" onClick={() => open('new')}><Plus size={16} /> Add recipe</button>}
      </div>
    </header>

    <div className="wc-toolbar wc-rcp2-toolbar">
      <div className="wc-search"><Search size={15} aria-hidden="true" /><input aria-label="Search recipe titles and descriptions" maxLength={150} placeholder="Find a recipe…" value={filters.search} onChange={(e) => patchFilters({ search: e.target.value })} /></div>
      <div className="wc-seg-tabs wc-rcp2-tabs" role="group" aria-label="Recipe lifecycle">
        {statusTabs.map(([value, label, count]) => <button key={value} type="button" aria-pressed={filters.status === value}
          onClick={() => patchFilters({ status: value })}>{label} <span>{count ?? '—'}</span></button>)}
      </div>
      <select className="wc-rcp-select" aria-label="Sort recipes" value={filters.sort} onChange={(e) => patchFilters({ sort: e.target.value })}>{RECIPE_SORTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
    </div>

    <div className="wc-rcp2-chips" role="group" aria-label="Recipe category">
      <button type="button" aria-pressed={filters.category === ''} onClick={() => patchFilters({ category: '' })}><ChefHat size={15} aria-hidden="true" /> All recipes</button>
      {RECIPE_CATEGORIES.map((item) => <button key={item.value} type="button" aria-pressed={filters.category === item.value}
        onClick={() => patchFilters({ category: filters.category === item.value ? '' : item.value })}>{item.label}</button>)}
    </div>

    <div className="wc-rcp2-filters">
      <IngredientPicker value={filters.ingredient} onChange={(ingredient) => patchFilters({ ingredient })} placeholder="Uses ingredient…" ariaLabel="Filter by ingredient used" searchStatus="all" compact />
      <select className="wc-rcp-select" aria-label="Filter by region" value={filters.region} onChange={(e) => patchFilters({ region: e.target.value })}><option value="">Any region</option>{RECIPE_REGIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <select className="wc-rcp-select" aria-label="Filter by difficulty" value={filters.difficulty} onChange={(e) => patchFilters({ difficulty: e.target.value })}><option value="">Any difficulty</option>{RECIPE_DIFFICULTIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <select className="wc-rcp-select" aria-label="Filter by dietary tag" value={filters.dietaryTag} onChange={(e) => patchFilters({ dietaryTag: e.target.value })}><option value="">Any dietary tag</option>{RECIPE_DIETARY_TAGS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <input className="wc-rcp-num" type="number" min="0" max={MAX_PREP_TIME_MINUTES} aria-label="Filter by maximum prep time" placeholder="Max prep (min)" value={filters.maxPrepTimeMinutes} onChange={(e) => patchFilters({ maxPrepTimeMinutes: e.target.value })} />
    </div>
    {activeFilters.length > 0 && <div className="wc-recipe-active-filters" role="group" aria-label="Active recipe filters">
      <span className="wc-recipe-active-label">Showing:</span>
      {activeFilters.map((filter) => <button
        key={filter.key}
        type="button"
        className="wc-recipe-filter-chip"
        aria-label={`Clear ${filter.key === 'maxPrepTimeMinutes' ? 'maximum prep time' : filter.key === 'dietaryTag' ? 'dietary' : filter.key} filter`}
        onClick={() => patchFilters(filter.patch)}
      >{filter.label}<X size={13} aria-hidden="true" /></button>)}
      <button type="button" className="wc-recipe-clear-filters" onClick={clearFilters}>Clear filters</button>
    </div>}

    {notice && <div className="wc-rcp-notice" role="status">{notice}</div>}
    {error && <div className="wc-rcp-error"><AlertCircle size={15} />{error}<button className="wc-btn-secondary" onClick={reload}>Retry</button></div>}
    {!error && !loading && <ManagementPagination pagination={pagination} noun="recipe" onPageChange={(page) => patchFilters({ page })} />}
    {!error && filters.status === 'active' && items.length > 0 && <div className="wc-rcp-count-note">The active view hides any recipe whose required ingredient has since been archived, so a page can show fewer than {PAGE_LIMIT} recipes and the total can be a slight overcount. Switch status to “All” to see and fix those.</div>}

    {!error && (loading && !items.length
      ? <div className="wc-rcp-status">Loading recipes…</div>
      : !items.length
        ? <div className="wc-empty"><ChefHat size={28} /><div>{hasActiveCriteria ? 'No recipes match these filters.' : 'No recipes are available in this view.'}{hasActiveCriteria && <button type="button" className="wc-recipe-empty-reset" onClick={clearFilters}>Clear filters and show active recipes</button>}</div></div>
        : <div className="wc-rcp2-layout">
          <ul className="wc-rcp2-list" aria-label="Recipes">
            {items.map((recipe, index) => <li key={recipe.id}>
              <button type="button" className={`wc-rcp2-card ${selected?.id === recipe.id ? 'selected' : ''}`} aria-pressed={selected?.id === recipe.id} onClick={() => setSelectedId(recipe.id)}>
                <span className="wc-rcp2-num">{String(pageOffset + index + 1).padStart(2, '0')}</span>
                <span className="wc-rcp2-thumb" aria-hidden="true">{recipe.imageUrl ? <img src={recipe.imageUrl} alt="" /> : <ChefHat size={22} />}</span>
                <span className="wc-rcp2-body">
                  <span className="wc-rcp2-title"><strong>{recipe.title}</strong>{regionLabel(recipe.region) && <em>{regionLabel(recipe.region)}</em>}</span>
                  {recipe.description && <span className="wc-rcp2-desc">{recipe.description}</span>}
                  <span className="wc-rcp2-meta">
                    {(recipe.prepTimeMinutes != null || recipe.cookTimeMinutes != null) && <span><Clock size={13} aria-hidden="true" /> {formatDuration((recipe.prepTimeMinutes || 0) + (recipe.cookTimeMinutes || 0))}</span>}
                    {recipe.servings != null && <span>Serves {recipe.servings}</span>}
                    {recipe.difficulty && <span>{DIFFICULTY_LABELS[recipe.difficulty] || recipe.difficulty}</span>}
                    {categoryLabel(recipe.category) && <span>{categoryLabel(recipe.category)}</span>}
                  </span>
                </span>
                <span className={`wc-rcp2-status ${lifecycleLabel(recipe).toLowerCase()}`}>{lifecycleLabel(recipe)}</span>
                {editedByBadge(recipe) && <span className="wc-pill wc-edited-pill" title="Last changed by someone other than the person who created it">{editedByBadge(recipe)}</span>}
                {reviewState(recipe) && <span className={`wc-pill wc-review-pill ${reviewState(recipe).kind}`} title={reviewState(recipe).detail}>{reviewState(recipe).label}</span>}
              </button>
            </li>)}
          </ul>

          {selected && <aside className="wc-rcp2-preview" aria-label={`Preview of ${selected.title}`}>
            <div className="wc-rcp2-photo">{selected.imageUrl ? <img src={selected.imageUrl} alt="" /> : <ChefHat size={42} aria-hidden="true" />}</div>
            <div className="wc-rcp2-preview-body">
              <p className="wc-rcp2-eyebrow">{[categoryLabel(selected.category), regionLabel(selected.region)].filter(Boolean).join(' · ') || 'Recipe'}</p>
              <h2>{selected.title}</h2>
              <p className="wc-rcp2-preview-desc">{selected.description || 'No description yet.'}</p>
              <dl className="wc-rcp2-facts">
                <div><dt>Time</dt><dd>{totalMinutes ? formatDuration(totalMinutes) : '—'}</dd></div>
                <div><dt>Serves</dt><dd>{selected.servings ?? '—'}</dd></div>
                <div><dt>{stepCount != null ? 'Steps' : 'Difficulty'}</dt><dd>{stepCount != null ? stepCount : (DIFFICULTY_LABELS[selected.difficulty] || '—')}</dd></div>
              </dl>
              {selectedIngredients.length > 0 && <>
                <h3>Ingredients <span>{selectedIngredients.length} total</span></h3>
                <ul className="wc-rcp2-ingredients">{selectedIngredients.slice(0, 6).map((line, index) => <li key={line.ingredientId || index}>{ingredientName(line) || 'Ingredient'}</li>)}</ul>
                {selectedIngredients.length > 6 && <p className="wc-rcp2-more">+ {selectedIngredients.length - 6} more in the full recipe</p>}
              </>}
              {attributionLines(selected).length > 0 && <ul className="wc-rcp2-attribution" aria-label="Who worked on this recipe">{attributionLines(selected).map((line) => <li key={line.key} className={line.other ? 'other' : undefined}>{line.text}</li>)}</ul>}
              {selected.dietaryTags?.length > 0 && <div className="wc-rcp2-tags">{selected.dietaryTags.map((tag) => <span className="wc-tag" key={tag}>{DIETARY_TAG_LABELS[tag] || tag}</span>)}</div>}

              {rowState.id === selected.id && rowState.error
                ? <div className="wc-rcp-confirm"><span className="wc-rcp-error">{rowState.error}</span><button className="wc-btn-secondary" onClick={reload}>Reload list</button><button className="wc-btn-secondary" onClick={() => setRowState({ id: null, error: '' })}>Dismiss</button></div>
                : confirmArchive?.id === selected.id
                  ? <div className="wc-rcp-confirm"><span>{selected.publicationStatus === 'draft' ? 'Archive this Draft? Its publication state will be preserved.' : 'Archive this Published recipe? It will be hidden from users, but remain Published.'}</span><button className="wc-btn-primary" onClick={() => lifecycle(selected, 'archive')}>Archive</button><button className="wc-btn-secondary" onClick={() => setConfirmArchive(null)}>Cancel</button></div>
                  : <div className="wc-rcp2-actions">
                    <button type="button" className="wc-btn-primary" onClick={() => setViewing(selected)}>Open recipe <ArrowRight size={15} aria-hidden="true" /></button>
                    {canWrite && <button type="button" className="wc-btn-secondary" onClick={() => open(selected)}><Pencil size={14} aria-hidden="true" /> {selected.publicationStatus === 'draft' ? (selected.isActive ? 'Resume' : 'Edit draft') : 'Edit'}</button>}
                    {canWrite && (selected.isActive
                      ? <button type="button" className="wc-icon-btn danger" aria-label={`Archive ${selected.title}`} onClick={() => setConfirmArchive(selected)}><Archive size={15} /></button>
                      : <button type="button" className="wc-btn-secondary" onClick={() => lifecycle(selected, 'restore')}><ArchiveRestore size={15} />{selected.publicationStatus === 'draft' ? 'Restore Draft' : 'Restore Published recipe'}</button>)}
                  </div>}
            </div>
          </aside>}
        </div>)}

    {modal && canWrite && <RecipeAuthoringWizard recipe={modal === 'new' ? null : modal} canUploadRecipeImage={canUploadRecipeImage} onAuthorityLost={onAuthorityLost} onClose={close} onSaved={reload} onPublished={(recipe) => { setNotice(completionMessage(recipe)); reload(); close(); }} />}
    {modal && !canWrite && <RecipeDetailsModal recipeId={modal.id} onClose={close} />}
    {viewing && <RecipeDetailsModal recipeId={viewing.id} onClose={() => setViewing(null)} />}
  </div>;
}
