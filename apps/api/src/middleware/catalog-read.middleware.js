const { requireCapability } = require('./require-capability.middleware');
const { CAPABILITIES, hasCapability } = require('../shared/security/capabilities');

const requireCatalogReadAll = requireCapability(CAPABILITIES.CATALOG_READ_ALL);
const requireCatalogWrite = requireCapability(CAPABILITIES.CATALOG_WRITE);

function requireCatalogWriteForDraftList(req, res, next) {
  if (req.validated?.query?.publicationStatus !== 'draft') return next();
  return requireCatalogWrite(req, res, next);
}

/**
 * Catalog list routes also serve the consumer-facing active view. Validation
 * runs first so the defaulted status is available here; only the explicit
 * inactive/all staff views cross the catalog.read_all capability gate.
 */
function requireCatalogReadAllForNonActive(req, res, next) {
  if (req.validated?.query?.status === 'active') return next();
  return requireCatalogReadAll(req, res, next);
}

/**
 * The mobile app is the consumer surface: it always gets the public
 * (published + active) catalog, even when a moderator or admin is signed in.
 * The header only ever narrows the view; it grants nothing. Staff screens
 * (admin web) do not send "mobile" and keep the full staff view.
 */
function canReadFullCatalog(req) {
  if (req.get('X-WeCooked-Client') === 'mobile') return false;
  return hasCapability(req.auth.role, CAPABILITIES.CATALOG_READ_ALL);
}

module.exports = { canReadFullCatalog, requireCatalogReadAllForNonActive, requireCatalogWriteForDraftList };
