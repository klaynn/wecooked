const LegalPolicy = require('./legal-policy.model');
const { policyId } = LegalPolicy;

function findByIdentity(kind, version, session) {
  const query = LegalPolicy.findOne({ _id: policyId(kind, version), kind, version });
  if (session) query.session(session);
  return query.lean();
}

module.exports = { findByIdentity };
