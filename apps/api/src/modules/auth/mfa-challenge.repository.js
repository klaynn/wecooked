'use strict';

const Challenge = require('./mfa-challenge.model');

function requireTransaction(session) {
  if (!session || typeof session.inTransaction !== 'function' || session.inTransaction() !== true) {
    throw new TypeError('MFA challenge writes require an active transaction.');
  }
}

function boundPredicate(binding) {
  const { challengeDigest, userId, factorVersion, expectedGeneration, primaryAuthMethod,
    roleSnapshot, statusSnapshot, deactivatedAtSnapshot, clientFamily } = binding;
  if (typeof challengeDigest !== 'string' || !/^[a-f0-9]{64}$/.test(challengeDigest)
    || typeof userId !== 'string' || !/^[a-f0-9]{24}$/.test(userId)
    || !Number.isSafeInteger(factorVersion) || factorVersion < 1
    || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0
    || !['password', 'google'].includes(primaryAuthMethod)
    || !['user', 'moderator', 'admin'].includes(roleSnapshot) || statusSnapshot !== 'active'
    || !(deactivatedAtSnapshot === null || deactivatedAtSnapshot instanceof Date
      && Number.isFinite(deactivatedAtSnapshot.getTime()))
    || !['mobile', 'admin'].includes(clientFamily)) throw new TypeError('An explicit MFA challenge binding is required.');
  return { _id: challengeDigest, userId, purpose: 'login', factorVersion, expectedGeneration,
    primaryAuthMethod, roleSnapshot, statusSnapshot, deactivatedAtSnapshot, clientFamily,
    state: 'pending', attempts: { $lt: 5 }, $expr: { $and: [
      { $lte: ['$createdAt', '$$NOW'] }, { $gt: ['$expiresAt', '$$NOW'] },
    ] } };
}

function createRepository(model = Challenge) {
  return {
    findByDigest(challengeDigest, { session } = {}) {
      requireTransaction(session);
      if (typeof challengeDigest !== 'string' || !/^[a-f0-9]{64}$/.test(challengeDigest)) throw new TypeError('An MFA challenge digest is required.');
      // Discovery is internal to verification, never an authenticated lookup or
      // retrieval route. Expired/consumed state permits a bounded denial event.
      return model.findOne({ _id: challengeDigest, purpose: 'login' }).session(session).lean();
    },
    async createChallenge(data, { session }) {
      requireTransaction(session);
      if (data.state !== 'pending' || data.attempts !== 0 || data.consumedAt != null) {
        throw new TypeError('New MFA challenges must start unconsumed.');
      }
      boundPredicate({ ...data, challengeDigest: data._id });
      const [created] = await model.create([data], { session });
      return created;
    },
    findPending(binding, { session }) {
      requireTransaction(session);
      const predicate = boundPredicate(binding);
      return model.findOne(predicate).session(session).lean();
    },
    consumeChallenge(binding, { session }) {
      requireTransaction(session);
      const predicate = boundPredicate(binding);
      return model.findOneAndUpdate(predicate, [
        { $set: { state: 'consumed', consumedAt: '$$NOW' } },
      ], { session, returnDocument: 'after', updatePipeline: true }).lean();
    },
    recordInvalidProof(binding, { session }) {
      requireTransaction(session);
      const predicate = boundPredicate(binding);
      // Both the count and terminal state transition are one conditional write.
      return model.findOneAndUpdate(predicate, [
        { $set: { attempts: { $add: ['$attempts', 1] } } },
        { $set: { state: { $cond: [{ $gte: ['$attempts', 5] }, 'failed', 'pending'] },
          consumedAt: { $cond: [{ $gte: ['$attempts', 5] }, '$$NOW', '$consumedAt'] } } },
      ], { session, returnDocument: 'after', updatePipeline: true }).lean();
    },
    invalidatePendingForUser(userId, { session }) {
      requireTransaction(session);
      if (typeof userId !== 'string' || !/^[a-f0-9]{24}$/.test(userId)) throw new TypeError('An MFA user ID is required.');
      return model.updateMany({ userId, state: 'pending' }, { $set: { state: 'invalidated' } }, { session });
    },
  };
}

// The enclosing service still must verify/consume factor proof, fence User,
// append the safe event, and insert Session in this SAME transaction. These
// repository methods never grant authentication or return credentials.
module.exports = { createRepository, ...createRepository() };
