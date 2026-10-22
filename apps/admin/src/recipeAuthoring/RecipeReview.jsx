import { useEffect, useRef, useState } from 'react';
import { Camera, Flame, CheckCircle2, ChevronRight, CircleAlert, Clock, ListChecks, NotebookText, SlidersHorizontal, Image as ImageIcon } from 'lucide-react';
import { getRecipe } from '../recipeApi.js';
import { categoryLabel, DIETARY_TAG_LABELS, DIFFICULTY_LABELS, regionLabel, UNIT_LABELS } from '../recipeOptions.js';
import { NUTRIENT_FIELDS, combineDuration, formatDuration, statusLabel } from './recipeAuthoringModel.js';
import { attributionLines } from '../recipeAttribution.js';

const shown = (value, suffix = '') => value === '' || value == null ? '—' : `${value}${suffix}`;
const CLASSIFICATION_LABELS = {
  exact_duplicate: 'Exact duplicates',
  near_exact_duplicate: 'Near-exact duplicates',
  possible_variant: 'Possible variants',
};

function lifecycleLabel(recipe) {
  const labels = [recipe.publicationStatus === 'draft' ? 'Draft' : 'Published'];
  if (!recipe.isActive) labels.push('Archived');
  if (recipe.publicationStatusSource === 'legacy') labels.push('Legacy status');
  return labels.join(' · ');
}

function Evidence({ evidence }) {
  const rows = [
    ['Title exact', evidence.titleExact],
    ['Ingredient multiset exact', evidence.ingredientMultisetExact],
    ['Instruction sequence exact', evidence.instructionSequenceExact],
    ['Exact fingerprint payload', evidence.fingerprintEqual],
  ];
  return <dl className="wc-duplicate-evidence">{rows.map(([label, matches]) => <div key={label}><dt>{label}</dt><dd>{matches ? 'Yes' : 'No'}</dd></div>)}</dl>;
}

function DuplicateReviewResultState({
  review, status, error, acknowledgedDigest, busy, onAcknowledge,
  expandedId = null, onToggleExpanded = () => {}, onShowExisting = () => {},
}) {
  const groups = Object.keys(CLASSIFICATION_LABELS).map((classification) => ({
    classification,
    candidates: review?.candidates?.filter((candidate) => candidate.classification === classification) || [],
  })).filter(({ candidates }) => candidates.length > 0);
  const requiresAcknowledgement = Boolean(review && (review.truncated || review.candidates.length > 0));
  const checked = Boolean(review && acknowledgedDigest === review.resultDigest);

  return <>
    {error && <p className="wc-author-field-error" role="alert">{error}</p>}
    {status === 'stale' && <p className="wc-author-notice" role="status">The saved review changed. Fresh comparison evidence is shown below; review it and check again before publishing.</p>}
    {review?.truncated && <p className="wc-author-notice" role="status">Checked the newest {review.candidateLimit} of {review.candidateUniverseCount} eligible Recipes. Older eligible Recipes were not compared.</p>}
    {status === 'no_qualifying_evidence' && !review?.truncated && <p role="status">No qualifying duplicate or variant evidence was found in the checked candidate window.</p>}
    {review && <p className="wc-author-muted">Compared {review.comparedCount} of {review.candidateUniverseCount} eligible Recipes.</p>}
    {groups.map(({ classification, candidates }) => <section key={classification} className="wc-duplicate-group" aria-labelledby={`duplicate-${classification}`}>
      <h4 id={`duplicate-${classification}`}>{CLASSIFICATION_LABELS[classification]}</h4>
      <ul>{candidates.map((candidate) => <li key={candidate.recipe.id} className="wc-duplicate-candidate">
        <div><strong>{candidate.recipe.title}</strong><span className="wc-pill">{lifecycleLabel(candidate.recipe)}</span></div>
        <Evidence evidence={candidate.evidence} />
        <div className="wc-duplicate-actions">
          <button type="button" className="wc-btn-secondary" onClick={() => onToggleExpanded(candidate.recipe.id)}>Compare</button>
          <button type="button" className="wc-btn-secondary" onClick={() => onShowExisting(candidate.recipe.id)}>View existing Recipe</button>
        </div>
        {expandedId === candidate.recipe.id && <p className="wc-author-muted">This classification compares the exact normalized title, canonical Ingredient-usage multiset, and ordered instruction sequence shown above. No score or fuzzy matching is used.</p>}
      </li>)}</ul>
    </section>)}
    {requiresAcknowledgement && <label className="wc-author-check wc-duplicate-acknowledgement"><input type="checkbox" checked={checked} disabled={busy || status === 'stale'} onChange={(event) => onAcknowledge(event.target.checked)} /> I reviewed this result and want to continue as a distinct Recipe or variant.</label>}
  </>;
}

function DuplicateReviewPanel({
  recipeMeta, readiness, review, status, error, acknowledgedDigest, focusRequest,
  needsSave, unresolvedIngredientCount, busy, onCheck, onAcknowledge,
}) {
  const headingRef = useRef(null);
  const [expandedId, setExpandedId] = useState(null);
  const [view, setView] = useState({ status: 'idle', recipe: null, error: '' });
  useEffect(() => { if (focusRequest) headingRef.current?.focus(); }, [focusRequest]);

  const showExisting = async (id) => {
    setView({ status: 'loading', recipe: null, error: '' });
    try {
      setView({ status: 'ready', recipe: await getRecipe(id), error: '' });
    } catch (requestError) {
      setView({ status: 'error', recipe: null, error: requestError?.message || 'The existing Recipe could not be loaded.' });
    }
  };
  const canCheck = recipeMeta.recipeId && recipeMeta.publicationStatus === 'draft' && recipeMeta.isActive
    && readiness.complete && !needsSave && !busy;

  return <section className="wc-duplicate-review" aria-labelledby="duplicate-review-heading" aria-busy={status === 'checking'}>
    <div className="wc-author-section-intro">
      <div><h3 id="duplicate-review-heading" ref={headingRef} tabIndex="-1">Duplicate and variant review</h3><p>Comparison uses saved canonical Recipe content and deterministic v1 rules.</p></div>
      <button type="button" className="wc-btn-secondary" disabled={!canCheck} onClick={onCheck}>{status === 'checking' ? 'Checking…' : status === 'error' ? 'Retry duplicate check' : review ? 'Check again' : 'Check for duplicates and variants'}</button>
    </div>
    {needsSave && <p className="wc-author-notice">Save changes before checking for duplicates and variants.</p>}
    {unresolvedIngredientCount > 0 && <p className="wc-author-notice">This check uses only saved canonical Recipe ingredients. Unresolved imported ingredient rows were not compared.</p>}
    {status === 'checking' && <p role="status">Checking the eligible Recipe window…</p>}
    <DuplicateReviewResultState review={review} status={status} error={error}
      acknowledgedDigest={acknowledgedDigest} busy={busy} onAcknowledge={onAcknowledge}
      expandedId={expandedId}
      onToggleExpanded={(id) => setExpandedId(expandedId === id ? null : id)}
      onShowExisting={showExisting} />
    {view.status === 'loading' && <p role="status">Loading existing Recipe…</p>}
    {view.status === 'error' && <p className="wc-author-field-error" role="alert">{view.error}</p>}
    {view.status === 'ready' && <aside className="wc-duplicate-existing" aria-label="Existing Recipe details"><div><h4>{view.recipe.title}</h4><button type="button" className="wc-btn-secondary" onClick={() => setView({ status: 'idle', recipe: null, error: '' })}>Close details</button></div><p>{view.recipe.description}</p><p><strong>Status:</strong> {statusLabel(view.recipe)}</p><p><strong>Ingredients:</strong> {view.recipe.ingredients?.length || 0} · <strong>Instructions:</strong> {view.recipe.instructions?.length || 0}</p></aside>}
  </section>;
}

// Plain-language names for the overview rows, in the order a moderator fills them in.
const HUB_ROWS = [
  ['basics', 'Name and photo', ImageIcon],
  ['details', 'Cooking facts', SlidersHorizontal],
  ['ingredients', 'Ingredients', ListChecks],
  ['instructions', 'Method', NotebookText],
];

function hubSummary(step, form) {
  const ingredients = (form.ingredients || []).filter((row) => row.ingredient?.id);
  const steps = (form.instructions || []).map((text) => text.trim()).filter(Boolean);
  if (step === 'basics') return form.title ? `${form.title}${form.imageUrl ? ' · photo added' : ' · no photo yet'}` : 'Add a photo, a name and a short description';
  if (step === 'details') {
    const bits = [formatDuration(combineDuration(form.cookTimeHours, form.cookTimeMinutePart)), form.servings ? `serves ${form.servings}` : '', DIFFICULTY_LABELS[form.difficulty] || ''].filter((bit) => bit && bit !== '—');
    return bits.length ? bits.join(' · ') : 'Time, servings and difficulty';
  }
  if (step === 'ingredients') return ingredients.length ? `${ingredients.length} ${ingredients.length === 1 ? 'ingredient' : 'ingredients'}: ${ingredients.slice(0, 3).map((row) => row.ingredient.name).join(', ')}${ingredients.length > 3 ? '…' : ''}` : 'Nothing added yet';
  return steps.length ? `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}. Starts: ${steps[0].slice(0, 60)}${steps[0].length > 60 ? '…' : ''}` : 'No steps yet';
}

export default function RecipeReview({
  form, readiness, onNavigate, onManageExistingCooking, recipeMeta, readOnly = false,
  duplicateReview, duplicateReviewStatus, duplicateReviewError, duplicateAcknowledgedDigest,
  duplicateReviewFocusRequest, duplicateCheckNeedsSave, unresolvedIngredientCount,
  busy, onCheckDuplicates, onAcknowledgeDuplicateReview,
}) {
  const ingredients = (form.ingredients || []).filter((row) => row.ingredient?.id);
  const instructions = (form.instructions || []).map((text) => text.trim()).filter(Boolean);
  const hasExistingCooking = Boolean(form.cooking || form.servingTimePolicy);
  const editLink = (step) => (onNavigate && !readOnly ? <button type="button" className="wc-review-edit" onClick={() => onNavigate(step)}>Edit</button> : null);
  return (
    <div className="wc-author-review">
      <div className="wc-hub">
        <div className="wc-hub-dish">
          {form.imageUrl ? <img className="wc-hub-cover" src={form.imageUrl} alt="" /> : <div className="wc-hub-cover empty"><Camera size={30} aria-hidden="true" /><strong>No photo yet</strong><small>Cooks see this first</small></div>}
          <h2>{form.title || 'Untitled recipe'}</h2>
          <p>{form.description || 'No description yet.'}</p>
          <div className="wc-hub-pills"><span className="wc-pill active">{statusLabel(recipeMeta)}</span>
            {formatDuration(combineDuration(form.cookTimeHours, form.cookTimeMinutePart)) !== '—' && <span><Clock size={13} aria-hidden="true" /> {formatDuration(combineDuration(form.cookTimeHours, form.cookTimeMinutePart))}</span>}
            {form.servings && <span>Serves {form.servings}</span>}
            {DIFFICULTY_LABELS[form.difficulty] && <span>{DIFFICULTY_LABELS[form.difficulty]}</span>}
          </div>
        </div>
        <section className="wc-hub-list" aria-labelledby="readiness-heading">
          <div className="wc-hub-listhead"><h3 id="readiness-heading">What to fill in</h3><small>{HUB_ROWS.filter(([step]) => readiness.sections[step]?.complete).length} of {HUB_ROWS.length} done</small></div>
          {!recipeMeta?.recipeId && onNavigate && !readOnly && <div className="wc-hub-start"><b>Already have the recipe online?</b><span>Paste the page address and we fill in what we can. You can change anything after.</span><button type="button" className="wc-btn-secondary" onClick={() => onNavigate('basics')}>Start from a link</button></div>}
          <p className="wc-review-summary" role="status">{(() => {
            const todo = Object.values(readiness.sections).filter((item) => !item.complete).length;
            return todo === 0 ? 'All sections are filled in. You can publish when you are happy with it.' : `${todo} ${todo === 1 ? 'section needs' : 'sections need'} attention. Tap one to fix it.`;
          })()}</p>
          <div className="wc-author-readiness">
            {HUB_ROWS.map(([step, label, Icon]) => {
              const item = readiness.sections[step] || { complete: false, messages: [] };
              const content = <><span className="wc-hub-ico"><Icon size={19} aria-hidden="true" /></span><span className="wc-hub-text"><b>{label}</b><span>{hubSummary(step, form)}</span>{!item.complete && item.messages.length > 0 && <em><CircleAlert size={14} aria-hidden="true" /> {item.messages.join(' ')}</em>}</span><small className="wc-hub-state">{item.complete ? <><CheckCircle2 size={15} aria-hidden="true" /> Done</> : 'To do'}</small>{onNavigate && !readOnly && <ChevronRight size={18} aria-hidden="true" />}</>;
              return onNavigate && !readOnly ? <button type="button" key={step} className={item.complete ? 'complete' : 'incomplete'} aria-label={`${label}: ${item.complete ? 'Done' : 'To do'}. Open`} onClick={() => onNavigate(step)}>{content}</button>
                : <div key={step} className={item.complete ? 'complete' : 'incomplete'}>{content}</div>;
            })}
          </div>
          {onNavigate && !readOnly && <div className="wc-hub-spice"><span className="wc-hub-ico"><Flame size={19} aria-hidden="true" /></span><div className="wc-hub-text"><b>Spice levels <span className="wc-hub-opt">Optional</span></b><span>{form.cooking?.spiceAlternatives?.length ? `${form.cooking.spiceAlternatives.length} spice versions set` : 'Let cooks choose mild, medium, hot or extreme.'}</span></div><button type="button" className="wc-btn-secondary" onClick={() => { onNavigate('ingredients'); setTimeout(() => document.getElementById('wc-spice-card')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 150); }}>{form.cooking?.spiceAlternatives?.length ? 'Edit' : 'Set up'}</button></div>}
          <p className="wc-author-muted">These checks guide editing. The server runs the final publish check on the saved draft.</p>
        </section>
      </div>

      {!readOnly && recipeMeta?.publicationStatus === 'draft' && <DuplicateReviewPanel
        recipeMeta={recipeMeta} readiness={readiness} review={duplicateReview} status={duplicateReviewStatus}
        error={duplicateReviewError} acknowledgedDigest={duplicateAcknowledgedDigest}
        focusRequest={duplicateReviewFocusRequest} needsSave={duplicateCheckNeedsSave}
        unresolvedIngredientCount={unresolvedIngredientCount} busy={busy}
        onCheck={onCheckDuplicates} onAcknowledge={onAcknowledgeDuplicateReview}
      />}

      <details className="wc-hub-full" open={readOnly}><summary>Full recipe preview</summary>
      <div className="wc-author-summary-grid">
        <section><div className="wc-review-head"><h3>Details</h3>{editLink('details')}</div><dl>
          <div><dt>Difficulty</dt><dd>{DIFFICULTY_LABELS[form.difficulty] || shown(form.difficulty)}</dd></div>
          <div><dt>Prep</dt><dd>{shown(form.prepTimeMinutes, ' min')}</dd></div>
          <div><dt>Cook</dt><dd>{formatDuration(combineDuration(form.cookTimeHours, form.cookTimeMinutePart))}</dd></div>
          <div><dt>Servings</dt><dd>{shown(form.servings)}</dd></div>
          {form.region && <div><dt>Region</dt><dd>{regionLabel(form.region)}</dd></div>}
          {form.category && <div><dt>Category</dt><dd>{categoryLabel(form.category)}</dd></div>}
        </dl>{form.dietaryTags.length > 0 && <div className="wc-author-tags">{form.dietaryTags.map((tag) => <span className="wc-tag" key={tag}>{DIETARY_TAG_LABELS[tag] || tag}</span>)}</div>}</section>
        <section><div className="wc-review-head"><h3>Ingredients</h3>{editLink('ingredients')}</div>{ingredients.length ? <ul>{ingredients.map((row, index) => <li key={row.key || index}><strong>{row.ingredient.name}</strong> — {row.unit === 'toTaste' ? 'to taste' : `${row.quantity} ${UNIT_LABELS[row.unit] || row.unit}`}{row.optional ? ' (optional)' : ''}{row.note ? `, ${row.note}` : ''}</li>)}</ul> : <p className="wc-author-muted">None yet.</p>}</section>
      </div>
      <section><div className="wc-review-head"><h3>Instructions</h3>{editLink('instructions')}</div>{instructions.length ? <ol>{instructions.map((text, index) => <li key={`${index}-${text}`}>{text}</li>)}</ol> : <p className="wc-author-muted">None yet.</p>}</section>
      {hasExistingCooking && <details className="wc-cooking-review wc-legacy-cooking-review">
        <summary>Legacy cooking data and maintenance</summary>
        {form.servingTimePolicy && <p><strong>Serving-time policy:</strong> {form.servingTimePolicy.mode?.replaceAll('_', ' ') || 'heuristic'}{form.servingTimePolicy.mode === 'reviewed_batch' ? ` · ${form.servingTimePolicy.servingsPerBatch} servings per batch · ${form.servingTimePolicy.minutesPerBatch} minutes per batch` : ''}</p>}
        {form.servingTimePolicyNeedsReview && <p className="wc-author-hint">The working batch rule needs explicit review and save for this recipe context.</p>}
        {form.cooking && <p>Base level: {form.cooking.defaultSpiceLevel?.replace('_', ' ') || 'None (timers only)'} · {form.cooking.spiceAlternatives.length} authored alternatives · {form.cooking.stepTimers.length} Cook Mode timer presets.</p>}
        <p>Saved alternatives and step timers remain protected. Private generated spice drafts are reviewed separately and never replace this data automatically.</p>
        {!readOnly && form.cooking && <button type="button" className="wc-btn-secondary" onClick={onManageExistingCooking}>Open legacy cooking maintenance</button>}
      </details>}
      <section className="wc-author-nutrition-review"><h3>Nutrition</h3>
        {form.nutrition == null
          ? <p className="wc-author-muted">Authoritative nutrition is unavailable.</p>
          : <><p><strong>Basis:</strong> Per serving</p><dl>{NUTRIENT_FIELDS.map(([field, label, unit]) => <div key={field}><dt>{label}</dt><dd>{shown(form.nutrition[field], ` ${unit}`)}</dd></div>)}</dl><p><strong>Source:</strong> {form.nutritionSource.url ? <a href={form.nutritionSource.url} target="_blank" rel="noreferrer">{form.nutritionSource.label}</a> : form.nutritionSource.label}</p></>}
      </section>
      </details>
      {readOnly && recipeMeta && <section className="wc-author-audit"><h3>Staff record</h3><p>Created {recipeMeta.createdAt ? new Date(recipeMeta.createdAt).toLocaleString() : '—'} · Updated {recipeMeta.updatedAt ? new Date(recipeMeta.updatedAt).toLocaleString() : '—'}</p>{attributionLines(recipeMeta).length > 0 && <ul>{attributionLines(recipeMeta).map((line) => <li key={line.key}>{line.text}</li>)}</ul>}</section>}
    </div>
  );
}
