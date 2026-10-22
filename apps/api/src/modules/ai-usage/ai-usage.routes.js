const { Router } = require('express');
const { noStore } = require('../../middleware/no-store.middleware');
const { authenticate } = require('../../middleware/authenticate.middleware');
const { requireCapability } = require('../../middleware/require-capability.middleware');
const { CAPABILITIES } = require('../../shared/security/capabilities');
const { AppError } = require('../../shared/errors/app-error');
const controller = require('./ai-usage.controller');

const router = Router();

function rejectQuery(req, res, next) {
  if (req.originalUrl.split('?').length > 1) {
    return next(new AppError('AI usage filters are not supported.', { statusCode: 400, code: 'VALIDATION_ERROR' }));
  }
  next();
}

router.get('/', noStore, authenticate, requireCapability(CAPABILITIES.MONITORING_READ), rejectQuery, controller.getUsage);

module.exports = router;
