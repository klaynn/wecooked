const { MODERATOR_PROBATION_APPROVED_RECIPES } = require('@wecooked/contracts');

/**
 * Probation state for a user document. A moderator is on probation from promotion
 * until `moderatorProbation.approvedRecipes` reaches the required count. Moderators
 * promoted before probation existed have no `moderatorProbation` and are never on
 * probation; non-moderators never are.
 */
function moderatorProbationState(user) {
  const required = MODERATOR_PROBATION_APPROVED_RECIPES;
  const probation = user?.moderatorProbation;
  if (user?.role !== 'moderator' || !probation || !probation.startedAt) {
    return { active: false, approvedRecipes: null, required };
  }
  const approvedRecipes = Number.isInteger(probation.approvedRecipes) && probation.approvedRecipes >= 0
    ? probation.approvedRecipes
    : 0;
  return { active: approvedRecipes < required, approvedRecipes, required };
}

module.exports = { moderatorProbationState };
