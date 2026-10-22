import { useEffect, useRef } from 'react';
import { AlertTriangle, ChevronLeft, X } from 'lucide-react';
import useRecipeAuthoring from './useRecipeAuthoring.js';
import { AUTHORING_STEPS } from './recipeAuthoringModel.js';
import { shouldShowPublishAcknowledgement } from './recipeAuthoringState.js';
import { isLockedForReview, reviewState, useProbation } from '../moderatorProbation.js';
import RecipeAuthoringSteps from './RecipeAuthoringSteps.jsx';
import { attributionLines } from '../recipeAttribution.js';
import './recipeAuthoring.css';
import './recipeAuthoringHx.css';

// The overview is the existing "review" step; every other step opens as its own focus screen.
const STEP_INTRO = {
  basics: ['Name and photo', 'The first thing cooks see.'],
  ingredients: ['Ingredients', 'List everything a cook needs to buy or have ready. Spice levels are optional.'],
  instructions: ['Method', 'One action per step. Cooks follow these in order.'],
  details: ['Cooking facts', 'Help cooks decide if this is the dish for tonight.'],
};

export default function RecipeAuthoringWizard({ recipe, onClose, onSaved, onPublished, canUploadRecipeImage, onAuthorityLost }) {
  const authoring = useRecipeAuthoring({ recipe, onSaved, onPublished, onAuthorityLost });
  const { state, busy, publish, requestClose, dispatch, reloadLatest } = authoring;
  // A moderator on probation submits for admin review instead of publishing.
  const probation = useProbation();
  const reviewSnapshot = { publicationStatus: state.publicationStatus, review: state.review };
  const reviewing = reviewState(reviewSnapshot);
  const locked = isLockedForReview(reviewSnapshot);
  const overview = state.currentStep === 'review';
  const dialogRef = useRef(null);
  // Leaving a section never loses edits: save first, and stay put (with the errors shown) if it can't save.
  const backToOverview = async () => {
    if (locked || !authoring.dirty || await authoring.saveCurrent()) authoring.setStep('review');
  };
  const doneWithSection = async () => {
    // Save this section, then return to the overview. If saving fails the errors stay on screen.
    if (locked || await authoring.saveCurrent()) authoring.setStep('review');
  };
  const acknowledgementRef = useRef(null);
  const close = () => requestClose(onClose);
  const missing = AUTHORING_STEPS.slice(0, 4).filter((step) => !authoring.readiness.sections[step]?.complete).length;
  const pill = !state.recipeId ? ['Not saved yet', ''] : reviewing ? [reviewing.label, 'is-review']
    : state.publicationStatus === 'draft' ? ['Draft', ''] : ['Published', 'is-live'];
  const saveText = !state.recipeId ? 'Not saved yet' : authoring.dirty ? 'Unsaved changes' : 'All changes saved';
  // A brand-new recipe opens on the overview, like every other recipe.
  useEffect(() => { if (!recipe?.id) authoring.setStep('review'); }, []); // eslint-disable-line react-hooks/exhaustive-deps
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
    <div ref={dialogRef} className={`wc-author-dialog wc-author-hx ${overview ? 'is-overview' : 'is-focus'}`} role="dialog" aria-modal="true" aria-labelledby="recipe-author-title" tabIndex={-1} onKeyDown={keepFocusInsideDialog}>
      <header>{overview
        ? <div><span className="wc-author-kicker">{state.recipeId ? (state.publicationStatus === 'draft' ? 'Recipe Draft' : 'Published recipe') : 'New recipe'}</span><h1 id="recipe-author-title">{state.recipeId ? state.form.title || 'Untitled recipe' : 'Add recipe'}</h1><span className={'wc-author-pill ' + pill[1]}>{pill[0]}</span></div>
        : <div><button type="button" className="wc-author-back" disabled={busy || state.conflict} onClick={backToOverview}><ChevronLeft size={20} aria-hidden="true" /> Overview</button><h1 id="recipe-author-title" className="wc-vh">{state.recipeId ? state.form.title || 'Untitled recipe' : 'Add recipe'}</h1></div>}
        <div className="wc-author-headright">{!overview && <span className="wc-author-savestate" role="status">{saveText}</span>}<button type="button" className="wc-modal-close" aria-label="Close recipe authoring" disabled={busy} onClick={close}><X size={19} /></button></div></header>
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
      <footer>{overview
        ? <><span className="wc-author-savestate" role="status">{saveText}{state.recipeId && state.publicationStatus === 'draft' && missing > 0 ? ' · ' + missing + ' left to publish' : ''}</span><div>
          {state.publicationStatus === 'draft' ? <button type="button" className="wc-btn-primary" disabled={busy || locked || state.conflict || state.status === 'uncertain'} onClick={publish}>{state.status === 'publishing' || state.status === 'recovering' ? (probation?.active ? 'Submitting…' : 'Checking publication…') : probation?.active ? 'Submit for review' : 'Publish'}</button>
            : <button type="button" className="wc-btn-primary" onClick={close}>Close</button>}
        </div></>
        : <><span className="wc-author-savestate" role="status">{missing > 0 ? `${missing} ${missing === 1 ? 'section' : 'sections'} to finish` : 'Ready to publish'}</span><div>
          <button type="button" className="wc-btn-primary" disabled={busy || state.conflict || state.status === 'uncertain'} onClick={doneWithSection}>{state.status === 'saving' || state.status === 'uploading' ? 'Saving…' : locked ? 'Back to overview' : 'Save and finish section'}</button>
        </div></>}
      </footer>
    </div>

    {state.closeConfirmation && <div className="wc-author-confirm-overlay"><div className="wc-author-confirm" role="alertdialog" aria-modal="true" aria-labelledby="discard-title"><h2 id="discard-title">Discard unsaved changes?</h2><p>Your saved Draft or recipe will remain, but local changes will be lost.</p><div><button type="button" autoFocus className="wc-btn-secondary" onClick={() => dispatch({ type: 'CANCEL_CLOSE' })}>Keep editing</button><button type="button" className="wc-btn-primary" onClick={onClose}>Discard unsaved changes</button></div></div></div>}
    {state.reloadConfirmation && <div className="wc-author-confirm-overlay"><div className="wc-author-confirm" role="alertdialog" aria-modal="true" aria-labelledby="reload-title"><h2 id="reload-title">Replace local changes?</h2><p>Reloading will discard your unsaved local work.</p><div><button type="button" autoFocus className="wc-btn-secondary" onClick={() => dispatch({ type: 'CANCEL_RELOAD' })}>Keep editing</button><button type="button" className="wc-btn-primary" onClick={reloadLatest}>Reload latest version</button></div></div></div>}
  </div>;
}
