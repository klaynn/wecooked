import { createContext, useContext } from 'react';

// Probation state for the signed-in moderator, from GET /staff/me:
// { active, approvedRecipes, required }. Provided once by the portal so the recipe
// authoring screens can switch Publish to "Submit for review" without prop drilling.
export const ProbationContext = createContext(null);

export function useProbation() {
  return useContext(ProbationContext);
}

// "3 of 10 recipes approved" while on probation; null otherwise.
export function describeProbation(probation) {
  if (!probation?.active) return null;
  const approved = Number.isInteger(probation.approvedRecipes) ? probation.approvedRecipes : 0;
  return `${approved} of ${probation.required} recipes approved`;
}

// Compact progress for a moderator row in the Staff tab.
export function describeProbationProgress(probation) {
  if (!probation) return null;
  if (!probation.active) return 'Probation complete';
  return `On probation: ${describeProbation(probation)}`;
}

// What the author should see about a recipe's review. Review only exists on drafts.
export function reviewState(recipe) {
  const review = recipe?.review;
  if (!review || recipe.publicationStatus !== 'draft') return null;
  if (review.status === 'pending') {
    return { kind: 'pending', label: 'Pending review', detail: 'Waiting for an admin to review it.' };
  }
  if (review.status === 'rejected') {
    return {
      kind: 'rejected',
      label: 'Changes requested',
      detail: review.rejectionReason || 'An admin asked for changes.',
    };
  }
  return null;
}

// What a moderator should see at a glance about their own drafts. `recipes` are drafts from the
// staff list; only ones this user created count.
export function summarizeOwnRecipes(recipes, userId) {
  const own = (Array.isArray(recipes) ? recipes : []).filter((recipe) => userId && recipe?.createdBy === userId
    && recipe.isActive !== false && recipe.publicationStatus === 'draft');
  const pending = own.filter((recipe) => reviewState(recipe)?.kind === 'pending');
  const changesRequested = own.filter((recipe) => reviewState(recipe)?.kind === 'rejected');
  return {
    drafts: own.length - pending.length - changesRequested.length,
    pending: pending.length,
    changesRequested: changesRequested.length,
    attention: changesRequested.slice(0, 5).map((recipe) => ({ id: recipe.id, title: recipe.title, detail: reviewState(recipe).detail })),
  };
}

// A recipe awaiting review is locked for everyone, so what the admin reads is what ships.
export function isLockedForReview(recipe) {
  return reviewState(recipe)?.kind === 'pending';
}

// Message after the authoring flow finishes, which either published or submitted.
export function completionMessage(recipe) {
  return recipe?.review?.status === 'pending' && recipe.publicationStatus === 'draft'
    ? `${recipe.title} was submitted for review.`
    : `${recipe.title} was published.`;
}
