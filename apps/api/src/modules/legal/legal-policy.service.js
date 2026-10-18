const repository = require('./legal-policy.repository');
const { POLICY_KINDS, DIGEST_PATTERN, VERSION_PATTERN, digestBody } = require('./legal-policy.model');

function unavailable() {
  return Object.assign(new Error('Approved legal policy is unavailable.'), { code: 'LEGAL_POLICY_UNAVAILABLE' });
}

function validReference(ref) {
  return ref && typeof ref === 'object'
    && POLICY_KINDS.includes(ref.kind)
    && typeof ref.version === 'string' && VERSION_PATTERN.test(ref.version)
    && typeof ref.digest === 'string' && DIGEST_PATTERN.test(ref.digest)
    && ref.effectiveAt instanceof Date && Number.isFinite(ref.effectiveAt.getTime());
}

function sameReference(a, b) {
  return a.kind === b.kind && a.version === b.version && a.digest === b.digest
    && a.effectiveAt.getTime() === b.effectiveAt.getTime();
}

function copyReference(ref) {
  if (!ref || typeof ref !== 'object') return ref;
  return { ...ref, effectiveAt: ref.effectiveAt instanceof Date ? new Date(ref.effectiveAt) : ref.effectiveAt };
}

// Production defaults to no approved documents and no current pair. Future
// publication configuration must be separately reviewed and explicitly wired.
function createPolicyReader({ approvedDocuments = [], currentPair = null, policyRepository = repository, now = () => new Date() } = {}) {
  const approved = Array.isArray(approvedDocuments) ? approvedDocuments.map(copyReference) : [];
  const pair = currentPair && {
    terms: copyReference(currentPair.terms), privacy: copyReference(currentPair.privacy),
  };

  async function getHistoricalDocument(kind, version, session) {
    const matches = approved.filter((entry) => entry.kind === kind && entry.version === version);
    if (matches.length !== 1 || !validReference(matches[0])) throw unavailable();
    const [ref] = matches;
    const readTime = now();
    if (!(readTime instanceof Date) || !Number.isFinite(readTime.getTime())
      || ref.effectiveAt > readTime) throw unavailable();
    const document = await policyRepository.findByIdentity(kind, version, session);
    if (!document || document.kind !== kind || document.version !== version
      || !(document.effectiveAt instanceof Date)
      || document.effectiveAt.getTime() !== ref.effectiveAt.getTime()
      || document.digest !== ref.digest || typeof document.body !== 'string'
      || digestBody(document.body) !== ref.digest) {
      throw unavailable();
    }
    return Object.freeze({
      kind, version, digest: ref.digest, effectiveAt: new Date(ref.effectiveAt), body: document.body,
    });
  }

  async function getCurrentPublishedPair(session) {
    if (!pair || !validReference(pair.terms) || !validReference(pair.privacy)
      || pair.terms.kind !== 'terms' || pair.privacy.kind !== 'privacy') throw unavailable();
    const currentTime = now();
    if (!(currentTime instanceof Date) || !Number.isFinite(currentTime.getTime())
      || pair.terms.effectiveAt > currentTime || pair.privacy.effectiveAt > currentTime) throw unavailable();
    const terms = await getHistoricalDocument('terms', pair.terms.version, session);
    const privacy = await getHistoricalDocument('privacy', pair.privacy.version, session);
    if (!sameReference(terms, pair.terms) || !sameReference(privacy, pair.privacy)) throw unavailable();
    return Object.freeze({ terms, privacy });
  }

  return Object.freeze({ getHistoricalDocument, getCurrentPublishedPair });
}

const productionReader = createPolicyReader();
module.exports = { createPolicyReader, ...productionReader };
