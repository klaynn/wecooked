import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Archive, ArchiveRestore, ChefHat, Plus, Search, X } from 'lucide-react';
import { ApiError } from './apiClient.js';
import { archiveRecipe, listRecipes, restoreRecipe } from './recipeApi.js';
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
import ManagementPagination from './ManagementPagination.jsx';
import RecipeDraftReview from './RecipeDraftReview.jsx';
import { Card } from './components/ui/card.jsx';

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
  return { filters, patchFilters, reload, ...state };
}

export default function RecipesTab({ canWrite = false, canUploadRecipeImage = false, onAuthorityLost }) {
  const [view, setView] = useState('catalog');
  const { filters, patchFilters, reload, items, pagination, loading, error } = useRecipes(view === 'catalog');
  const [modal, setModal] = useState(null);
  const [draftRefreshToken, setDraftRefreshToken] = useState(0);
  const [confirmArchive, setConfirmArchive] = useState(null);
  const [rowState, setRowState] = useState({ id: null, error: '' });
  const [notice, setNotice] = useState('');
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
      <header className="wc-page-heading">
        <div><p className="wc-page-eyebrow">Recipe management</p><h1>Draft review</h1><p>Review saved Drafts against current server readiness before publishing.</p></div>
        <div className="wc-view-tabs" role="group" aria-label="Recipe view">
          <button className="wc-btn-secondary" aria-pressed="false" onClick={() => setView('catalog')}>Catalog</button>
          <button className="wc-btn-secondary active" aria-pressed="true">Draft review</button>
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
  return <div className="wc-management-page wc-recipes-page">
    <header className="wc-page-heading">
      <div><p className="wc-page-eyebrow">Recipe management</p><h1>Recipes</h1><p>Browse, filter, and maintain the staff recipe catalog.</p></div>
      {canWrite && <div className="wc-view-tabs" role="group" aria-label="Recipe view"><button className="wc-btn-secondary active" aria-pressed="true">Catalog</button><button className="wc-btn-secondary" aria-pressed="false" onClick={() => setView('draftReview')}>Draft review</button></div>}
    </header>
    <Card className="wc-catalog-controls">
      <div className="wc-catalog-filter-row">
      {!canWrite && <span className="wc-pill active">Read-only</span>}
      <div className="wc-search"><Search size={15} aria-hidden="true" /><input aria-label="Search recipe titles and descriptions" placeholder="Search title or description…" value={filters.search} onChange={(e) => patchFilters({ search: e.target.value })} /></div>
      {canWrite && <button type="button" className="wc-btn-primary wc-add-recipe" onClick={() => open('new')}><Plus size={16} /> Add recipe</button>}
      </div>
      <div className="wc-catalog-filters">
      <select className="wc-rcp-select" aria-label="Filter by region" value={filters.region} onChange={(e) => patchFilters({ region: e.target.value })}><option value="">Any region</option>{RECIPE_REGIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <select className="wc-rcp-select" aria-label="Filter by category" value={filters.category} onChange={(e) => patchFilters({ category: e.target.value })}><option value="">Any category</option>{RECIPE_CATEGORIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <select className="wc-rcp-select" aria-label="Filter by difficulty" value={filters.difficulty} onChange={(e) => patchFilters({ difficulty: e.target.value })}><option value="">Any difficulty</option>{RECIPE_DIFFICULTIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <select className="wc-rcp-select" aria-label="Filter by dietary tag" value={filters.dietaryTag} onChange={(e) => patchFilters({ dietaryTag: e.target.value })}><option value="">Any dietary tag</option>{RECIPE_DIETARY_TAGS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <input className="wc-rcp-num" type="number" min="0" max={MAX_PREP_TIME_MINUTES} aria-label="Filter by maximum prep time" placeholder="Max prep (min)" value={filters.maxPrepTimeMinutes} onChange={(e) => patchFilters({ maxPrepTimeMinutes: e.target.value })} />
      <IngredientPicker value={filters.ingredient} onChange={(ingredient) => patchFilters({ ingredient })} placeholder="Uses ingredient…" ariaLabel="Filter by ingredient used" searchStatus="all" compact />
      <select className="wc-rcp-select" aria-label="Lifecycle" value={filters.status} onChange={(e) => patchFilters({ status: e.target.value })}>{RECIPE_STATUS_FILTERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <select className="wc-rcp-select" aria-label="Sort recipes" value={filters.sort} onChange={(e) => patchFilters({ sort: e.target.value })}>{RECIPE_SORTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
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
    </Card>

    {notice && <div className="wc-rcp-notice" role="status">{notice}</div>}
    {error && <div className="wc-rcp-error"><AlertCircle size={15} />{error}<button className="wc-btn-secondary" onClick={reload}>Retry</button></div>}
    {!error && !loading && <ManagementPagination pagination={pagination} noun="recipe" onPageChange={(page) => patchFilters({ page })} />}
    {!error && filters.status === 'active' && items.length > 0 && <div className="wc-rcp-count-note">The active view hides any recipe whose required ingredient has since been archived, so a page can show fewer than {PAGE_LIMIT} rows and the total can be a slight overcount. Switch status to “All” to see and fix those.</div>}
    {!error && <Card className="wc-catalog-table-card"><div className="wc-table-wrap">{loading && !items.length ? <div className="wc-rcp-status">Loading recipes…</div> : !items.length ? <div className="wc-empty"><ChefHat size={28} /><div>{hasActiveCriteria ? 'No recipes match these filters.' : 'No recipes are available in this view.'}{hasActiveCriteria && <button type='button' className='wc-recipe-empty-reset' onClick={clearFilters}>Clear filters and show active recipes</button>}</div></div> : <table className="wc-table"><thead><tr><th>Title</th><th>Category</th><th>Region</th><th>Difficulty</th><th>Prep</th><th>Cook</th><th>Servings</th><th>Dietary</th><th>Status</th><th>Actions</th></tr></thead><tbody>{items.map((recipe) => <tr key={recipe.id}>
      <td>{recipe.title}</td><td>{categoryLabel(recipe.category) || emDash}</td><td>{regionLabel(recipe.region) || emDash}</td><td>{recipe.difficulty ? <span className={`wc-pill ${recipe.difficulty}`}>{DIFFICULTY_LABELS[recipe.difficulty] || recipe.difficulty}</span> : emDash}</td><td>{recipe.prepTimeMinutes == null ? emDash : `${recipe.prepTimeMinutes}m`}</td><td>{recipe.cookTimeMinutes == null ? emDash : formatDuration(recipe.cookTimeMinutes)}</td><td>{recipe.servings ?? emDash}</td>
      <td className="wc-rcp-tags">{recipe.dietaryTags?.length ? recipe.dietaryTags.map((tag) => <span className="wc-tag" key={tag}>{DIETARY_TAG_LABELS[tag] || tag}</span>) : emDash}</td><td><span className={`wc-pill ${recipe.isActive ? 'active' : 'inactive'}`}>{statusLabel(recipe)}</span>{reviewState(recipe) && <span className={`wc-pill wc-review-pill ${reviewState(recipe).kind}`} title={reviewState(recipe).detail}>{reviewState(recipe).label}</span>}</td>
      <td>{rowState.id === recipe.id && rowState.error ? <div className="wc-rcp-confirm"><span className="wc-rcp-error">{rowState.error}</span><button className="wc-btn-secondary" onClick={reload}>Reload table</button><button className="wc-btn-secondary" onClick={() => setRowState({ id: null, error: '' })}>Dismiss</button></div> : confirmArchive?.id === recipe.id ? <div className="wc-rcp-confirm"><span>{recipe.publicationStatus === 'draft' ? 'Archive this Draft? Its publication state will be preserved.' : 'Archive this Published recipe? It will be hidden from users, but remain Published.'}</span><button className="wc-btn-primary" onClick={() => lifecycle(recipe, 'archive')}>Archive</button><button className="wc-btn-secondary" onClick={() => setConfirmArchive(null)}>Cancel</button></div> : <div className="wc-rcp-actions">
        <button className="wc-btn-secondary" onClick={() => open(recipe)}>{canWrite ? (recipe.publicationStatus === 'draft' ? (recipe.isActive ? 'Resume' : 'Edit draft') : 'Edit') : 'View'}</button>
        {canWrite && (recipe.isActive ? <button className="wc-icon-btn danger" aria-label={`Archive ${recipe.title}`} onClick={() => setConfirmArchive(recipe)}><Archive size={15} /></button> : <button className="wc-btn-secondary" onClick={() => lifecycle(recipe, 'restore')}><ArchiveRestore size={15} />{recipe.publicationStatus === 'draft' ? 'Restore Draft' : 'Restore Published recipe'}</button>)}
      </div>}</td></tr>)}</tbody></table>}</div></Card>}
    {modal && canWrite && <RecipeAuthoringWizard recipe={modal === 'new' ? null : modal} canUploadRecipeImage={canUploadRecipeImage} onAuthorityLost={onAuthorityLost} onClose={close} onSaved={reload} onPublished={(recipe) => { setNotice(completionMessage(recipe)); reload(); close(); }} />}
    {modal && !canWrite && <RecipeDetailsModal recipeId={modal.id} onClose={close} />}
  </div>;
}
