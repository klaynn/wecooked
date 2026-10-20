const { AppError } = require('../shared/errors/app-error');
const userService = require('../modules/users/user.service');
const recipeService = require('../modules/recipes/recipe.service');

// While a moderator is on probation their reach is deliberately narrow: they work on
// their own recipe drafts, new recipes go to an admin for review, and shared catalog
// data (existing ingredients, substitutions) is read-only. Rules:
//   'forbid'    - the action is not available at all during probation;
//   'own'       - allowed only on a recipe the moderator created;
//   'own-draft' - allowed only on their own draft that is not awaiting review.
// Everything is a no-op for admins, ordinary users and moderators who are off probation
// (including those promoted before probation existed). Must run after authenticate.

const MESSAGES = Object.freeze({
  forbid: 'This action is not available while you are on probation. An admin reviews new moderators’ work first.',
  own: 'While on probation you can only do this to recipes you created.',
  ownDraft: 'While on probation you can only edit your own drafts that are not awaiting review.',
});

function restricted(message) {
  return new AppError(message, { statusCode: 403, code: 'PROBATION_RESTRICTED' });
}

function probationGuard(rule) {
  if (!['forbid', 'own', 'own-draft'].includes(rule)) throw new TypeError('Unknown probation rule.');
  return async (req, res, next) => {
    try {
      if (req.auth?.role !== 'moderator') return next();
      const probation = await userService.getModeratorProbation(req.auth.userId);
      if (!probation.active) return next();
      if (rule === 'forbid') return next(restricted(MESSAGES.forbid));

      const recipe = await recipeService.describeRecipeForProbation(req.params.recipeId);
      // A missing recipe is the handler's normal 404, not a probation matter.
      if (!recipe) return next();
      if (!recipe.createdBy || recipe.createdBy !== String(req.auth.userId)) {
        return next(restricted(rule === 'own' ? MESSAGES.own : MESSAGES.ownDraft));
      }
      if (rule === 'own-draft' && (recipe.publicationStatus !== 'draft' || recipe.reviewStatus === 'pending')) {
        return next(restricted(MESSAGES.ownDraft));
      }
      return next();
    } catch (error) {
      // Fail closed: if probation cannot be determined, the action is not allowed.
      return next(error);
    }
  };
}

// Applies to every actor, not just moderators on probation: a recipe waiting for an admin
// cannot be edited by anyone until the admin decides. The service re-checks authoritatively.
async function blockWhileReviewPending(req, res, next) {
  try {
    const recipe = await recipeService.describeRecipeForProbation(req.params.recipeId);
    if (recipe && recipe.publicationStatus === 'draft' && recipe.reviewStatus === 'pending') {
      return next(new AppError('This recipe is waiting for admin review. Only the admin can approve it or send it back.', {
        statusCode: 409,
        code: 'RECIPE_REVIEW_PENDING',
      }));
    }
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { probationGuard, blockWhileReviewPending };
