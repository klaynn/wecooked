import { useEffect, useRef } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, X } from 'lucide-react';
import useRecipeAuthoring from './useRecipeAuthoring.js';
import { AUTHORING_STEPS, STEP_LABELS } from './recipeAuthoringModel.js';
import { shouldShowPublishAcknowledgement } from './recipeAuthoringState.js';
import { isLockedForReview, reviewState, useProbation } from '../moderatorProbation.js';
import RecipeAuthoringSteps from './RecipeAuthoringSteps.jsx';
import { attributionLines } from '../recipeAttribution.js';
import './recipeAuthoring.css';

const STEP_INTRO = {
  basics: ['Name your recipe', 'A clear title, a short description and a photo.'],
  ingredients: ['What goes in it', 'Add each ingredient with its amount. Spice levels are optional.'],
  instructions: ['How it is made', 'One step per box, in order.'],
  details: ['Time, servings and extras', 'Difficulty, times, servings and dietary tags.'],
};

export default function RecipeAuthoringWizard({ recipe, onClose, onSaved, onPublished, canUploadRecipeImage, onAuthorityLost }) {
  const authoring = useRecipeAuthoring({ recipe, onSaved, onPublished, onAuthorityLost });
  const { state, busy, back, next, saveCurrent, publish, requestClose, dispatch, reloadLatest } = authoring;
  // A moderator on probation submits for admin review instead of publishing.
  const probation = useProbation();
  const reviewSnapshot = { publicationStatus: state.publicationStatus, review: state.review };
  const reviewing = reviewState(reviewSnapshot);
  const locked = isLockedForReview(reviewSnapshot);
  const stepIndex = AUTHORING_STEPS.indexOf(state.currentStep);
  const dialogRef = useRef(null);
  const acknowledgementRef = useRef(null);
  const close = () => requestClose(onClose);
  const missing = AUTHORING_STEPS.slice(0, 4).filter((step) => !authoring.readiness.sections[step]?.complete).length;
  const pill = !state.recipeId ? ['Not saved yet', ''] : reviewing ? [reviewing.label, 'is-review']
    : state.publicationStatus === 'draft' ? ['Draft', ''] : ['Published', 'is-live'];
  const saveText = !state.recipeId ? 'Not saved yet' : authoring.dirty ? 'Unsaved changes' : 'All changes saved';
  useEffect(() => {
    if (Object.keys(state.fieldErrors).length) dialogRef.current?.querySelector('[aria-invalid="true"]')?.focus();
  }, [state.fieldErrors]);
  useEffect(() => {
    const firstControl = dialogRef.current?.querySelectorAll?.(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )[0];
    firstControl?.focus();
  }, []);
  useEffect(() => {
    if (state.publishAcknowledgementError) acknowledgementRef.current?.focus();
  }, [state.publishAcknowledgementError]);

  const keepFocusInsideDialog = (event) => {
    if (event.key !== 'Tab') return;
    const focusScope = dialogRef.current?.querySelector('[role="alertdialog"][aria-modal="true"]') || dialogRef.current;
    const controls = [...(focusScope?.querySelectorAll?.(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) || [])].filter((control) => control.getAttribute('aria-hidden') !== 'true');
    if (!controls.length) {
      event.preventDefault();
      focusScope?.focus();
      return;
    }
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || !focusScope?.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !focusScope?.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  };

  return <div className="wc-author-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
    <div ref={dialogRef} className="wc-author-dialog" role="dialog" aria-modal="true" aria-labelledby="recipe-author-title" tabIndex={-1} onKeyDown={keepFocusInsideDialog}>
      <header><div><span className="wc-author-kicker">{state.recipeId ? (state.publicationStatus === 'draft' ? 'Recipe Draft' : 'Published recipe') : 'New recipe'}</span><h1 id="recipe-author-title">{state.recipeId ? state.form.title || 'Untitled recipe' : 'Add recipe'}</h1><span className={'wc-author-pill ' + pill[1]}>{pill[0]}</span></div><button type="button" className="wc-modal-close" aria-label="Close recipe authoring" disabled={busy} onClick={close}><X size={19} /></button></header>
      <nav className="wc-author-stepper" aria-label="Recipe authoring progress">{AUTHORING_STEPS.map((step, index) => {
        // A step is open once everything before it is complete (or it is behind/at the current step).
        const reachable = index <= stepIndex || AUTHORING_STEPS.slice(0, index).every((earlier) => authoring.readiness.sections[earlier]?.complete);
        const current = state.currentStep === step;
        const complete = Boolean(authoring.readiness.sections[step]?.complete);
        const stateLabel = current ? 'Current step' : complete ? 'Complete' : 'Needs attention';
        return <button type="button" key={step} className={current ? 'current' : `${index < stepIndex ? 'visited ' : ''}${complete ? 'complete' : 'incomplete'}`} data-state={current ? 'current' : complete ? 'complete' : 'incomplete'} aria-label={`${STEP_LABELS[step]}: ${stateLabel}`} aria-current={current ? 'step' : undefined} disabled={busy || state.conflict || !reachable || index === stepIndex} onClick={() => authoring.setStep(step)}><span>{index + 1}</span>{STEP_LABELS[step]}<small>{stateLabel}</small></button>;
      })}</nav>
      <div className="wc-author-column">
      <div className="wc-author-statusstrip">
      {state.publicationStatus === 'published' && <aside className="wc-author-published-warning" aria-label="Published Recipe edit warning">
        <strong>Recipe changes go live when you save.</strong>
        <span>Save Recipe Changes updates the published Recipe. Private Spice Drafts stay hidden until you explicitly confirm Publish Spice Changes.</span>
      </aside>}
      {reviewing && <aside className={`wc-author-banner review ${reviewing.kind}`} role="status" aria-label="Review status">
        <strong>{reviewing.label}.</strong>{' '}
        <span>{reviewing.kind === 'pending'
          ? 'An admin will review this recipe. It cannot be edited or published until they decide.'
          : `${reviewing.detail} Edit it and submit again.`}</span>
      </aside>}
      {attributionLines(recipe).length > 0 && <aside className="wc-author-banner attribution" aria-label="Who worked on this recipe">
        {attributionLines(recipe).map((line) => <span key={line.key} className={line.other ? 'other' : undefined}>{line.text}</span>)}
      </aside>}
      {!state.isActive && <div className="wc-author-banner archived">This recipe is archived. Saved changes will become visible when it is restored.</div>}
      {state.formError && <div className="wc-author-error" role="alert"><AlertTriangle size={17} /><span>{state.formError}</span></div>}
      {state.notice && <div className="wc-author-notice" role="status">{state.notice}</div>}
      {state.conflict && <div className="wc-author-conflict"><strong>This recipe was changed by another Moderator.</strong><p>Reload the latest version before making another change.</p><button type="button" className="wc-btn-secondary" onClick={reloadLatest}>Reload latest version</button><button type="button" className="wc-btn-secondary" onClick={close}>Close</button></div>}

      </div>
      {STEP_INTRO[state.currentStep] && <div className="wc-author-stephead"><h2>{STEP_INTRO[state.currentStep][0]}</h2><p>{STEP_INTRO[state.currentStep][1]}</p></div>}
      <main aria-busy={busy}><RecipeAuthoringSteps authoring={authoring} canUploadRecipeImage={canUploadRecipeImage} onAuthorityLost={onAuthorityLost} /></main>

      {shouldShowPublishAcknowledgement(state) && <div className={`wc-author-ack${state.publishAcknowledgementError ? ' error' : ''}`}><label><input ref={acknowledgementRef} type="checkbox" checked={state.publishAcknowledged} disabled={busy || state.conflict || state.status === 'uncertain'} aria-invalid={state.publishAcknowledgementError ? 'true' : undefined} aria-errormessage={state.publishAcknowledgementError ? 'publish-acknowledgement-error' : undefined} aria-describedby={state.publishAcknowledgementError ? 'publish-acknowledgement-error' : undefined} onChange={(e) => dispatch({ type: 'ACKNOWLEDGE', value: e.target.checked })} /> I confirm that this recipe belongs to Filipino cuisine.</label>{state.publishAcknowledgementError && <div id="publish-acknowledgement-error" className="wc-author-ack-error" role="alert">{state.publishAcknowledgementError}</div>}</div>}
      </div>
      <footer><div>{stepIndex > 0 && <button type="button" className="wc-btn-link" disabled={busy || state.conflict} onClick={back}><ChevronLeft size={16} /> Back</button>}</div><span className="wc-author-savestate" role="status">{saveText}{state.recipeId && state.publicationStatus === 'draft' && missing > 0 ? ' · ' + missing + ' left to publish' : ''}</span><div>
        <button type="button" className="wc-btn-secondary" disabled={busy || locked || state.conflict || state.status === 'uncertain'} onClick={() => saveCurrent()}>{state.status === 'saving' || state.status === 'uploading' ? 'Saving…' : state.publicationStatus === 'published' ? 'Save Recipe Changes' : 'Save Recipe'}</button>
        {state.currentStep !== 'review' ? <button type="button" className="wc-btn-primary" disabled={busy || state.conflict || state.status === 'uncertain'} onClick={next}>Next <ChevronRight size={16} /></button> : state.publicationStatus === 'draft' && <button type="button" className="wc-btn-primary" disabled={busy || locked || state.conflict || state.status === 'uncertain'} onClick={publish}>{state.status === 'publishing' || state.status === 'recovering' ? (probation?.active ? 'Submitting…' : 'Checking publication…') : probation?.active ? 'Submit for review' : 'Publish'}</button>}
      </div></footer>
    </div>

    {state.closeConfirmation && <div className="wc-author-confirm-overlay"><div className="wc-author-confirm" role="alertdialog" aria-modal="true" aria-labelledby="discard-title"><h2 id="discard-title">Discard unsaved changes?</h2><p>Your saved Draft or recipe will remain, but local changes will be lost.</p><div><button type="button" autoFocus className="wc-btn-secondary" onClick={() => dispatch({ type: 'CANCEL_CLOSE' })}>Keep editing</button><button type="button" className="wc-btn-primary" onClick={onClose}>Discard unsaved changes</button></div></div></div>}
    {state.reloadConfirmation && <div className="wc-author-confirm-overlay"><div className="wc-author-confirm" role="alertdialog" aria-modal="true" aria-labelledby="reload-title"><h2 id="reload-title">Replace local changes?</h2><p>Reloading will discard your unsaved local work.</p><div><button type="button" autoFocus className="wc-btn-secondary" onClick={() => dispatch({ type: 'CANCEL_RELOAD' })}>Keep editing</button><button type="button" className="wc-btn-primary" onClick={reloadLatest}>Reload latest version</button></div></div></div>}
  </div>;
}
