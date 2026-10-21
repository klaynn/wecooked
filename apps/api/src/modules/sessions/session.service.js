const sessionRepository = require('./session.repository');
const { loadEnv } = require('../../config/env');
const { generateRefreshToken, hashRefreshToken } = require('../../shared/security/refresh-token');

function refreshTokenExpiryDate() {
  const { refreshTokenTtlDays } = loadEnv();
  return new Date(Date.now() + refreshTokenTtlDays * 24 * 60 * 60 * 1000);
}

/**
 * Starts a new session for a user: creates the Session document and
 * returns it along with the one-time raw refresh token (only the SHA-256
 * digest is ever persisted).
 */
async function createSession(userId, securityGeneration) {
  if (!Number.isInteger(securityGeneration) || securityGeneration < 0) {
    throw new TypeError('createSession requires a non-negative integer securityGeneration.');
  }
  const refreshToken = generateRefreshToken();
  const refreshTokenHash = hashRefreshToken(refreshToken);
  const expiresAt = refreshTokenExpiryDate();

  const session = await sessionRepository.createSession({
    userId,
    refreshTokenHash,
    expiresAt,
    securityGeneration,
  });
  return { session, refreshToken };
}

/**
 * Non-mutating lookup of the active session backing a raw refresh token.
 * Used to check the owning user before committing to a rotation — has no
 * side effect, unlike rotateSession.
 */
function findActiveSessionByRefreshToken(rawRefreshToken) {
  const hash = hashRefreshToken(rawRefreshToken);
  return sessionRepository.findActiveByHash(hash);
}

/**
 * Rotates a session's refresh token. Returns null if the presented raw
 * token doesn't match any active, unexpired session — including the case
 * where it was already rotated (one-time use) since this check was made.
 */
async function rotateSession(rawRefreshToken) {
  const currentHash = hashRefreshToken(rawRefreshToken);
  const newRefreshToken = generateRefreshToken();
  const newHash = hashRefreshToken(newRefreshToken);

  const session = await sessionRepository.rotateByHash({
    currentHash,
    newHash,
    now: new Date(),
  });

  if (!session) {
    return null;
  }
  return { session, refreshToken: newRefreshToken };
}

function getActiveSessionById(sessionId) {
  return sessionRepository.findActiveById(sessionId);
}

function getActiveSessionsByIdsForUser(sessionIds, userId, securityGeneration) {
  if (!Number.isInteger(securityGeneration) || securityGeneration < 0) {
    throw new TypeError('getActiveSessionsByIdsForUser requires a non-negative integer securityGeneration.');
  }
  return sessionRepository.findActiveByIdsForUser(
    sessionIds,
    userId,
    securityGeneration,
    new Date()
  );
}

// A client whose rotation response was lost may legitimately retry the old
// token once, so a replay inside this window is only rejected, not punished.
const REUSE_GRACE_MS = 30 * 1000;

/**
 * Called when a refresh token matched no live session. If it is the token a
 * live session held before its latest rotation (and the grace period has
 * passed), someone is replaying a stolen token: revoke that session so the
 * thief's newer token dies too. Returns the revoked session, or null.
 */
async function revokeIfRefreshReused(rawRefreshToken) {
  const session = await sessionRepository.findActiveByPreviousHash(hashRefreshToken(rawRefreshToken));
  if (!session) return null;
  const rotatedAt = session.rotatedAt instanceof Date ? session.rotatedAt.getTime() : null;
  if (rotatedAt === null || Date.now() - rotatedAt <= REUSE_GRACE_MS) return null;
  await sessionRepository.revokeById(session._id, new Date());
  return session;
}

async function touchSession(sessionId) {
  try {
    await sessionRepository.touchLastUsed(sessionId, new Date());
  } catch {
    // Activity stamping must never fail the request it rides on.
  }
}

async function revokeSession(sessionId) {
  return sessionRepository.revokeById(sessionId, new Date());
}

function revokeAllSessionsBeforeGeneration(userId, securityGeneration) {
  return sessionRepository.revokeAllForUserBeforeGeneration(
    userId,
    securityGeneration,
    new Date()
  );
}

module.exports = {
  revokeIfRefreshReused,
  REUSE_GRACE_MS,
  touchSession,
  createSession,
  findActiveSessionByRefreshToken,
  rotateSession,
  getActiveSessionById,
  getActiveSessionsByIdsForUser,
  revokeSession,
  revokeAllSessionsBeforeGeneration,
};
