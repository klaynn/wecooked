const { Router } = require('express');
const healthRoutes = require('../modules/health/health.routes');
const authRoutes = require('../modules/auth/auth.routes');
const userRoutes = require('../modules/users/user.routes');
const ingredientRoutes = require('../modules/ingredients/ingredient.routes');
const substitutionRoutes = require('../modules/substitutions/substitution.routes');
const recipeRoutes = require('../modules/recipes/recipe.routes');
const favoriteRoutes = require('../modules/favorites/favorite.routes');
const shoppingListRoutes = require('../modules/shopping-lists/shopping-list.routes');
const collectionRoutes = require('../modules/collections/collection.routes');
const reviewRoutes = require('../modules/reviews/review.routes');
const cookHistoryRoutes = require('../modules/cook-history/cook-history.routes');
const mealPlanRoutes = require('../modules/meal-plan/meal-plan.routes');
const staffNotificationRoutes = require('../modules/notifications/staff-notification.routes');
const communityRoutes = require('../modules/community/community.routes');
const communityModerationRoutes = require('../modules/community/community-moderation.routes');
const uploadRoutes = require('../modules/uploads/upload.routes');
const staffRoutes = require('../modules/moderator-applications/moderator-application.routes');
const auditRoutes = require('../modules/audit/audit.routes');
const analyticsRoutes = require('../modules/analytics/analytics.routes');
const aiUsageRoutes = require('../modules/ai-usage/ai-usage.routes');
const aiUsageService = require('../modules/ai-usage/ai-usage.service');
const assistantService = require('../modules/assistant/assistant.service');
const catalogInsightsRoutes = require('../modules/catalog-insights/catalog-insights.routes');
const assistantRoutes = require('../modules/assistant/assistant.routes');
const assistantHistoryRoutes = require('../modules/assistant/assistant-history.routes');
const notificationRoutes = require('../modules/notifications/notification.routes');
const publicCatalogRoutes = require('../modules/public-catalog/public-catalog.routes');

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/ingredients', ingredientRoutes);
router.use('/substitutions', substitutionRoutes);
router.use('/recipes', recipeRoutes);
router.use('/favorites', favoriteRoutes);
router.use('/shopping-list', shoppingListRoutes);
router.use('/collections', collectionRoutes);
// Registers its own full paths (/recipes/:recipeId/reviews, /reviews/:reviewId)
// rather than a single prefix — see review.routes.js.
router.use(reviewRoutes);
router.use('/cook-history', cookHistoryRoutes);
router.use('/meal-plan', mealPlanRoutes);
router.use('/community', communityRoutes);
router.use('/admin/community', communityModerationRoutes);
router.use('/admin/uploads', uploadRoutes);
router.use('/staff/notifications', staffNotificationRoutes);
router.use('/staff', staffRoutes);
router.use('/admin/audit-logs', auditRoutes);
router.use('/admin/analytics', analyticsRoutes);
router.use('/admin/ai-usage', aiUsageRoutes);
// Credits are counted where the assistant calls the provider; the assistant module itself stores nothing.
assistantService.setUsageListener(aiUsageService.recordUsage);
router.use('/catalog-insights', catalogInsightsRoutes);
router.use('/assistant', assistantRoutes);
router.use('/assistant/conversations', assistantHistoryRoutes);
router.use('/notifications', notificationRoutes);
// Unauthenticated, read-only guest overview. Keep every write route out of here.
router.use('/public', publicCatalogRoutes);

module.exports = router;
