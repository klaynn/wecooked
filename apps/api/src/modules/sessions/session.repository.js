const mongoose = require('mongoose');
const Session = require('./session.model');

function createSession({ userId, refreshTokenHash, expiresAt, securityGeneration }) {
  const sessionId = new mongoose.Types.ObjectId();
  return Session.findOneAndUpdate(
    { _id: sessionId },
    {
      $setOnInsert: { userId, refreshTokenHash, expiresAt, securityGeneration },
      $currentDate: { securityIssuedAt: true, primaryAuthenticatedAt: true },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, overwriteImmutable: true }
  );
}

function findActiveById(id) {
  return Session.findOne({ _id: id, revokedAt: null, expiresAt: { $gt: new Date() } });
}

function findActiveByIdsForUser(ids, userId, securityGeneration, now) {
  const generationFilter = [{ securityGeneration }];
  if (securityGeneration === 0) generationFilter.push({ securityGeneration: { $exists: false } });
  return Session.find({
    _id: { $in: ids },
    userId,
    revokedAt: null,
    expiresAt: { $gt: now },
    $or: generationFilter,
  }).select('_id userId');
}

// Non-mutating lookup by refresh-token hash, used to check the owning user
// before committing to a rotation — deliberately separate from rotateByHash
// so a pre-flight check never has a side effect.
function findActiveByHash(hash) {
  return Session.findOne({ refreshTokenHash: hash, revokedAt: null, expiresAt: { $gt: new Date() } });
}

/**
 * Atomically replaces the current refresh-token digest with a new one, but
 * only if the current digest still matches an active, unexpired session.
 * MongoDB's findOneAndUpdate is atomic per-document, so of two concurrent
 * requests presenting the same token, only the first can match — the
 * second finds nothing (the hash has already changed) and returns null.
 */
function rotateByHash({ currentHash, newHash, now }) {
  return Session.findOneAndUpdate(
    { refreshTokenHash: currentHash, revokedAt: null, expiresAt: { $gt: now } },
    { $set: { refreshTokenHash: newHash, previousRefreshTokenHash: currentHash, rotatedAt: now, lastUsedAt: now } },
    { returnDocument: 'after' }
  );
}

// An already-rotated token: find the live session that used to hold it.
function findActiveByPreviousHash(hash) {
  return Session.findOne({ previousRefreshTokenHash: hash, revokedAt: null, expiresAt: { $gt: new Date() } });
}

// Best-effort activity stamp; only moves lastUsedAt forward.
function touchLastUsed(id, now) {
  return Session.updateOne(
    { _id: id, revokedAt: null, $or: [{ lastUsedAt: null }, { lastUsedAt: { $lt: now } }] },
    { $set: { lastUsedAt: now } }
  );
}

function revokeById(id, now) {
  return Session.findOneAndUpdate(
    { _id: id, revokedAt: null },
    { $set: { revokedAt: now } },
    { returnDocument: 'after' }
  );
}

async function revokeAllForUserBeforeGeneration(userId, securityGeneration, now) {
  const result = await Session.updateMany(
    {
      userId,
      revokedAt: null,
      expiresAt: { $gt: now },
      $or: [
        { securityGeneration: { $lt: securityGeneration } },
        { securityGeneration: { $exists: false } },
      ],
    },
    { $set: { revokedAt: now } }
  );
  return result.modifiedCount;
}

function requireMfaTransaction(session) {
  if (!session || typeof session.inTransaction !== 'function' || session.inTransaction() !== true) {
    throw new TypeError('MFA session operations require an active transaction.');
  }
}

function fenceMfaManagementSession({ sessionId, userId, securityGeneration, requireRecent }, { session } = {}) {
  requireMfaTransaction(session);
  if (![sessionId, userId].every((id) => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id)) ||
      !Number.isSafeInteger(securityGeneration) || securityGeneration < 0 || typeof requireRecent !== 'boolean') {
    throw new TypeError('An explicit MFA management session binding is required.');
  }
  const expressions = [{ $gt: ['$expiresAt', '$$NOW'] }];
  if (requireRecent) expressions.push(
    { $eq: [{ $type: '$primaryAuthenticatedAt' }, 'date'] },
    { $gte: ['$primaryAuthenticatedAt', { $subtract: ['$$NOW', 300000] }] },
    { $lte: ['$primaryAuthenticatedAt', '$$NOW'] });
  return Session.findOneAndUpdate({ _id: sessionId, userId, revokedAt: null,
    $or: securityGeneration === 0 ? [{ securityGeneration: 0 }, { securityGeneration: { $exists: false } }] : [{ securityGeneration }],
    $expr: { $and: expressions } }, { $currentDate: { lastUsedAt: true } },
  { session, returnDocument: 'after' }).lean();
}

async function insertMfaSession(data, { session } = {}) {
  requireMfaTransaction(session);
  if (!data || Object.keys(data).some((key) => !['_id', 'userId', 'refreshTokenHash', 'expiresAt',
    'securityGeneration', 'mfaChallengeId'].includes(key)) ||
    ![data._id, data.userId].every((id) => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id)) ||
    ![data.refreshTokenHash, data.mfaChallengeId].every((value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)) ||
    !(data.expiresAt instanceof Date) || !Number.isFinite(+data.expiresAt) ||
    !Number.isSafeInteger(data.securityGeneration) || data.securityGeneration < 0) {
    throw new TypeError('A preallocated verified MFA session is required.');
  }
  // Insert exactly once, not an upsert/retrieval route for lost credentials.
  // Server timestamps are populated by MongoDB in a pipeline on that same new
  // row. The enclosing transaction aborts the insert if its fence fails.
  await Session.create([data], { session });
  return Session.findOneAndUpdate({ _id: data._id, userId: data.userId, mfaChallengeId: data.mfaChallengeId,
    $expr: { $gt: ['$expiresAt', '$$NOW'] } }, [
    { $set: { securityIssuedAt: '$$NOW', primaryAuthenticatedAt: '$$NOW' } },
  ], { session, returnDocument: 'after', updatePipeline: true, overwriteImmutable: true }).lean();
}

module.exports = {
  fenceMfaManagementSession,
  insertMfaSession,
  createSession,
  findActiveById,
  findActiveByIdsForUser,
  findActiveByHash,
  rotateByHash,
  findActiveByPreviousHash,
  touchLastUsed,
  revokeById,
  revokeAllForUserBeforeGeneration,
};
