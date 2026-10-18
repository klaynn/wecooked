const { Router } = require('express');
const { noStore } = require('../../middleware/no-store.middleware');
const { authenticate } = require('../../middleware/authenticate.middleware');
const { requireCapability, recordDenied } = require('../../middleware/require-capability.middleware');
const { auditReadRateLimiter } = require('../../middleware/rate-limiter');
const { validate } = require('../../middleware/validate.middleware');
const { CAPABILITIES } = require('../../shared/security/capabilities');
const auditController = require('./audit.controller');
const { listAuditLogsSchema } = require('./audit.validation');

const router = Router();
const monitoringReader = requireCapability(CAPABILITIES.MONITORING_READ);
function auditAuthenticate(req, res, next) {
  authenticate(req, res, (error) => {
    if (error && error.statusCode === 401) {
      void recordDenied(req, CAPABILITIES.MONITORING_READ, 'AUDIT_LOGS_LIST').catch(() => {});
    }
    next(error);
  });
}

router.get(
  '/',
  noStore,
  auditAuthenticate,
  monitoringReader,
  auditReadRateLimiter,
  validate(listAuditLogsSchema),
  auditController.listAuditLogs
);

module.exports = router;
