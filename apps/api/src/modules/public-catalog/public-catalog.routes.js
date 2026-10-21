const { Router } = require('express');
const controller = require('./public-catalog.controller');
const { validate } = require('../../middleware/validate.middleware');
const { createRateLimiter } = require('../../middleware/rate-limiter');
const {
  listPublicRecipesSchema,
  publicRecipeParamsSchema,
  listPublicSubstitutionsSchema,
  publicOverviewSchema,
} = require('./public-catalog.validation');

// Read-only, unauthenticated guest surface. Every route is GET and none reads
// req.auth: there is no session to attribute, so the limiter is the only
// abuse control and is stricter than the app-wide baseline (300 / 15 min / IP).
// Writes, personal data and staff views never appear under /public.
const PUBLIC_RATE_LIMIT = Object.freeze({ windowMs: 15 * 60 * 1000, limit: 120 });
const publicCatalogRateLimiter = createRateLimiter({ ...PUBLIC_RATE_LIMIT });

const router = Router();

router.use(publicCatalogRateLimiter);

router.get('/overview', validate(publicOverviewSchema), controller.getOverview);
router.get('/recipes', validate(listPublicRecipesSchema), controller.listRecipes);
router.get('/recipes/:recipeId', validate(publicRecipeParamsSchema), controller.getRecipe);
router.get('/substitutions', validate(listPublicSubstitutionsSchema), controller.listSubstitutions);

module.exports = router;
module.exports.PUBLIC_RATE_LIMIT = PUBLIC_RATE_LIMIT;
