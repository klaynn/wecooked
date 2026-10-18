const mongoose = require('mongoose');
const policyReader = require('./legal-policy.service');
const repository = require('./legal-acceptance.repository');
const { assertActiveTransactionSession } = repository;
const { ACQUISITION_METHODS, evidenceId } = require('./legal-acceptance.model');

function createAcceptanceWriter({ reader = policyReader, acceptanceRepository = repository, now = () => new Date() } = {}) {
  async function recordInTransaction({ accountUserId, method, session }) {
    if (!mongoose.isValidObjectId(accountUserId) || !ACQUISITION_METHODS.includes(method)) {
      throw new TypeError('Valid account user ID and acquisition method are required.');
    }
    assertActiveTransactionSession(session);
    const pair = await reader.getCurrentPublishedPair(session);
    const acceptedAt = now();
    if (!(acceptedAt instanceof Date) || !Number.isFinite(acceptedAt.getTime())) {
      throw new TypeError('Server clock returned an invalid acceptance time.');
    }
    if (!(pair.terms.effectiveAt instanceof Date) || !(pair.privacy.effectiveAt instanceof Date)
      || acceptedAt < pair.terms.effectiveAt || acceptedAt < pair.privacy.effectiveAt) {
      throw Object.assign(new Error('Approved legal policy is unavailable.'), {
        code: 'LEGAL_POLICY_UNAVAILABLE',
      });
    }
    const evidence = {
      _id: evidenceId(String(accountUserId), pair.terms.version, pair.terms.digest,
        pair.privacy.version, pair.privacy.digest),
      userId: accountUserId,
      termsVersion: pair.terms.version,
      termsDigest: pair.terms.digest,
      privacyVersion: pair.privacy.version,
      privacyDigest: pair.privacy.digest,
      acceptedAt,
      method,
    };
    assertActiveTransactionSession(session);
    try {
      return await acceptanceRepository.insertInTransaction(evidence, session);
    } catch (error) {
      if (error?.code === 11000) {
        throw Object.assign(new Error('Legal acceptance already recorded for this policy pair.'), {
          code: 'LEGAL_ACCEPTANCE_DUPLICATE',
        });
      }
      throw error;
    }
  }
  return Object.freeze({ recordInTransaction });
}

module.exports = { createAcceptanceWriter, evidenceId, ...createAcceptanceWriter() };
