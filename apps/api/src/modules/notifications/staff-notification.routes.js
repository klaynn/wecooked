const { Router } = require('express');
const { z } = require('zod');
const { authenticate } = require('../../middleware/authenticate.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { noStore } = require('../../middleware/no-store.middleware');
const { AppError } = require('../../shared/errors/app-error');
const { asyncHandler } = require('../../shared/http/async-handler');
const { sendSuccess } = require('../../shared/http/response');
const { objectIdSchema } = require('../../shared/validation/object-id');
const { CAPABILITIES, hasCapability } = require('../../shared/security/capabilities');
const service = require('./staff-notification.service');

// Admins and moderators only; ordinary users have their own notification feed.
function requireStaff(req, res, next) {
  const role = req.auth?.role;
  if (hasCapability(role, CAPABILITIES.CATALOG_WRITE) || hasCapability(role, CAPABILITIES.CATALOG_REVIEW)) return next();
  return next(new AppError('You do not have permission to perform this action.', { statusCode: 403, code: 'FORBIDDEN' }));
}

const emptyQuery = z.object({}).strict();
const emptyBody = z.object({}).strict().default({});

const listSchema = z.object({
  query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(service.LIST_LIMIT) }).strict(),
  body: emptyBody,
});
const readSchema = z.object({
  params: z.object({ notificationId: objectIdSchema }).strict(),
  query: emptyQuery,
  body: emptyBody,
});
const readAllSchema = z.object({ query: emptyQuery, body: emptyBody });

const router = Router();
const guard = [noStore, authenticate, requireStaff];

router.get('/', ...guard, validate(listSchema), asyncHandler(async (req, res) => {
  sendSuccess(res, await service.list(req.auth.userId, { limit: req.validated.query.limit }));
}));
router.patch('/read-all', ...guard, validate(readAllSchema), asyncHandler(async (req, res) => {
  sendSuccess(res, await service.markAllRead(req.auth.userId));
}));
router.patch('/:notificationId/read', ...guard, validate(readSchema), asyncHandler(async (req, res) => {
  sendSuccess(res, await service.markRead(req.auth.userId, req.validated.params.notificationId));
}));

module.exports = router;
