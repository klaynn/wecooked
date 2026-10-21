const { z } = require('zod');
const { RECIPE_REGIONS, RECIPE_CATEGORIES } = require('@wecooked/contracts');
const { objectIdSchema } = require('../../shared/validation/object-id');
const { DIFFICULTIES, DIETARY_TAGS } = require('../recipes/recipe.model');

// Public, unauthenticated reads are the one place a caller cannot be held
// accountable, so every bound is deliberately tighter than the signed-in API:
// small pages, a page ceiling (a client can reach at most
// PUBLIC_MAX_PAGE * PUBLIC_MAX_LIMIT rows of a list), short search text, and
// strict objects that reject any parameter that is not listed here.
const PUBLIC_MAX_LIMIT = 20;
const PUBLIC_MAX_PAGE = 25;
const PUBLIC_MAX_SEARCH_LENGTH = 60;

const pageSchema = z.coerce.number().int().min(1).max(PUBLIC_MAX_PAGE).default(1);
const limitSchema = z.coerce.number().int().min(1).max(PUBLIC_MAX_LIMIT).default(PUBLIC_MAX_LIMIT);

const listPublicRecipesSchema = z.object({
  query: z
    .object({
      search: z.string().trim().min(1).max(PUBLIC_MAX_SEARCH_LENGTH).optional(),
      region: z.enum(RECIPE_REGIONS, 'Invalid recipe region.').optional(),
      category: z.enum(RECIPE_CATEGORIES, 'Invalid recipe category.').optional(),
      difficulty: z.enum(DIFFICULTIES, 'Invalid difficulty.').optional(),
      dietaryTag: z.enum(DIETARY_TAGS, 'Invalid dietary tag.').optional(),
      sort: z.enum(['titleAsc', 'newest', 'topRated'], 'Invalid sort value.').default('titleAsc'),
      page: pageSchema,
      limit: limitSchema,
    })
    .strict(),
});

const publicRecipeParamsSchema = z.object({
  params: z.object({ recipeId: objectIdSchema }).strict(),
  query: z.object({}).strict(),
});

const listPublicSubstitutionsSchema = z.object({
  query: z
    .object({
      sourceIngredientId: objectIdSchema.optional(),
      page: pageSchema,
      limit: limitSchema,
    })
    .strict(),
});

const publicOverviewSchema = z.object({
  query: z.object({}).strict(),
});

module.exports = {
  PUBLIC_MAX_LIMIT,
  PUBLIC_MAX_PAGE,
  PUBLIC_MAX_SEARCH_LENGTH,
  listPublicRecipesSchema,
  publicRecipeParamsSchema,
  listPublicSubstitutionsSchema,
  publicOverviewSchema,
};
