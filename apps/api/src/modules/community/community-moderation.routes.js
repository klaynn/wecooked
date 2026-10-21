const { Router } = require('express');
const controller = require('./community-moderation.controller');
const { validate } = require('../../middleware/validate.middleware');
const { authenticate } = require('../../middleware/authenticate.middleware');
const { requireCapability } = require('../../middleware/require-capability.middleware');
const { noStore } = require('../../middleware/no-store.middleware');
const { CAPABILITIES } = require('../../shared/security/capabilities');
const {
  listModerationPostsSchema,
  postParamsSchema,
  commentParamsSchema,
  removePostSchema,
  removeCommentSchema,
} = require('./community-moderation.validation');

// Admin review of Community content. Every route needs the community.moderate capability.
const router = Router();
const guard = [authenticate, requireCapability(CAPABILITIES.COMMUNITY_MODERATE), noStore];

router.get('/posts', ...guard, validate(listModerationPostsSchema), controller.listPosts);
router.get('/posts/:postId', ...guard, validate(postParamsSchema), controller.getPost);
router.post('/posts/:postId/remove', ...guard, validate(removePostSchema), controller.removePost);
router.post('/posts/:postId/restore', ...guard, validate(postParamsSchema), controller.restorePost);
router.post('/posts/:postId/dismiss-reports', ...guard, validate(postParamsSchema), controller.dismissReports);
router.post('/comments/:commentId/remove', ...guard, validate(removeCommentSchema), controller.removeComment);
router.post('/comments/:commentId/restore', ...guard, validate(commentParamsSchema), controller.restoreComment);

module.exports = router;
