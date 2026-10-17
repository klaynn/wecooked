const PushInstallation = require('./push-installation.model');
const Session = require('../sessions/session.model');
const mongoose = require('mongoose');
const { AppError } = require('../../shared/errors/app-error');

const TOKEN_PATTERN = /^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{1,200}\]$/;
const INSTALLATION_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CENSUS_BATCH_SIZE = 64;

function remainingMs(deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw new AppError('Follow producer timed out.', {
      statusCode: 503, code: 'COMMUNITY_FOLLOW_PRODUCER_TIMEOUT',
    });
  }
  return Math.min(1500, remaining);
}

function validCandidate(row) {
  return row
    && typeof row.expoPushToken === 'string' && TOKEN_PATTERN.test(row.expoPushToken)
    && typeof row.installationId === 'string' && INSTALLATION_PATTERN.test(row.installationId)
    && (row.platform === 'ios' || row.platform === 'android')
    && Number.isSafeInteger(row.bindingGeneration) && row.bindingGeneration >= 1
    && /^[0-9a-f]{24}$/i.test(String(row.sessionId))
    && mongoose.isValidObjectId(row.sessionId);
}

// Keyset pages use the recipient-first census index. Each find has its own
// driver timeout, including its network wait; no cursor/getMore survives a page.
// A separate same-token range drains duplicates at a page boundary. Both
// ranges preserve index order without an OR merge or an in-memory sort.
async function censusFollowTargets({ recipientId, generation, now, session, deadline = Date.now() + 1500 }) {
  const accepted = [];
  const seen = new Set();
  let last = null;
  let drainingToken = false;
  try {
    for (;;) {
      const pageFilter = {
        recipientId, provider: 'expo', status: 'active',
        expoPushToken: !last ? { $type: 'string' }
          : drainingToken ? last.token : { $gt: last.token },
      };
      if (drainingToken) pageFilter._id = { $gt: last.id };
      const wasDraining = drainingToken;
      const pageTime = remainingMs(deadline);
      const rows = await PushInstallation.find(pageFilter)
        .hint('push_installation_recipient_token_census')
        .sort(wasDraining ? { _id: 1 } : { expoPushToken: 1, _id: 1 })
        .limit(CENSUS_BATCH_SIZE)
        .select('installationId recipientId sessionId provider platform bindingGeneration status unregisteredAt +expoPushToken')
        .lean().session(session)
        .setOptions({ maxTimeMS: pageTime, timeoutMS: pageTime });
      remainingMs(deadline);
      if (rows.length === 0) {
        if (wasDraining) { drainingToken = false; continue; }
        return accepted;
      }
      const tail = rows[rows.length - 1];
      last = { token: tail.expoPushToken, id: tail._id };
      drainingToken = rows.length === CENSUS_BATCH_SIZE;
      const candidates = rows.filter((row) => validCandidate(row)
        && row.unregisteredAt == null
        && String(row.recipientId) === String(recipientId)
        && !seen.has(row.expoPushToken));
      if (candidates.length === 0) {
        if (rows.length < CENSUS_BATCH_SIZE && !wasDraining) return accepted;
        continue;
      }
      const sessionIds = [...new Set(candidates.map((row) => String(row.sessionId)))];
      const generationFilter = generation === 0
        ? { $or: [{ securityGeneration: 0 }, { securityGeneration: { $exists: false } }] }
        : { securityGeneration: generation };
      const sessionTime = remainingMs(deadline);
      const liveSessions = await Session.find({
        _id: { $in: sessionIds }, userId: recipientId, revokedAt: null,
        expiresAt: { $gt: now }, ...generationFilter,
      }).select('_id').lean().session(session)
        .setOptions({ maxTimeMS: sessionTime, timeoutMS: sessionTime });
      remainingMs(deadline);
      const liveIds = new Set(liveSessions.map((row) => String(row._id)));
      for (const row of candidates) {
        if (!liveIds.has(String(row.sessionId)) || seen.has(row.expoPushToken)) continue;
        seen.add(row.expoPushToken);
        accepted.push({
          installationId: row.installationId, token: row.expoPushToken,
          sessionId: row.sessionId, bindingGeneration: row.bindingGeneration,
          platform: row.platform,
        });
        if (accepted.length === 501) return accepted;
      }
      if (rows.length < CENSUS_BATCH_SIZE && !wasDraining) return accepted;
    }
  } catch (error) {
    if (error?.code === 'COMMUNITY_FOLLOW_PRODUCER_TIMEOUT') throw error;
    throw new AppError('Eligible push target census incomplete; retry follow.', {
      statusCode: 503, code: 'COMMUNITY_FOLLOW_CENSUS_RETRY_REQUIRED',
    });
  }
}

function findByInstallationIdWithSecrets(installationId) {
  return PushInstallation.findOne({ installationId }).select('+bindingCredentialHash +expoPushToken');
}

function createInstallation(values) {
  return PushInstallation.create(values);
}

function updateAuthorized({ installationId, credentialHash, expectedGeneration, values }) {
  return PushInstallation.findOneAndUpdate(
    { installationId, bindingCredentialHash: credentialHash, bindingGeneration: expectedGeneration },
    { $set: values },
    { returnDocument: 'after', runValidators: true }
  );
}

function unregisterAuthorized({ installationId, recipientId, sessionId, credentialHash, expectedGeneration, generation, now }) {
  return PushInstallation.findOneAndUpdate(
    {
      installationId,
      recipientId,
      sessionId,
      bindingCredentialHash: credentialHash,
      bindingGeneration: expectedGeneration,
      status: 'active',
    },
    { $set: { bindingGeneration: generation, status: 'unregistered', expoPushToken: null, unregisteredAt: now } },
    { returnDocument: 'after', runValidators: true }
  );
}

function findActiveForRecipient(recipientId, limit) {
  return PushInstallation.find({ recipientId, status: 'active', provider: 'expo' })
    .select('+expoPushToken')
    .limit(limit);
}

function unregisterExactToken(expoPushToken, now) {
  return PushInstallation.updateMany(
    { provider: 'expo', status: 'active', expoPushToken },
    { $set: { status: 'unregistered', expoPushToken: null, unregisteredAt: now } }
  );
}

async function findExactSnapshotBindings(recipientId, targets, generation, now, timeoutMS) {
  if (targets.length === 0) return [];
  const opTime = () => typeof timeoutMS === 'function' ? timeoutMS() : timeoutMS;
  const installationTime = opTime();
  const ids = targets.map((target) => target.installationId);
  const rows = await PushInstallation.find({ installationId: { $in: ids }, recipientId,
    provider: 'expo', status: 'active', unregisteredAt: null })
    .select('installationId recipientId sessionId provider platform bindingGeneration status unregisteredAt +expoPushToken')
    .lean().setOptions({ maxTimeMS: installationTime, timeoutMS: installationTime });
  const sessionIds = [...new Set(rows.filter(validCandidate).map((row) => String(row.sessionId)))];
  const generationFilter = generation === 0
    ? { $or: [{ securityGeneration: 0 }, { securityGeneration: { $exists: false } }] }
    : { securityGeneration: generation };
  const sessionTime = opTime();
  const sessions = sessionIds.length ? await Session.find({ _id: { $in: sessionIds },
    userId: recipientId, revokedAt: null, expiresAt: { $gt: now }, ...generationFilter })
    .select('_id').lean().setOptions({ maxTimeMS: sessionTime, timeoutMS: sessionTime }) : [];
  const live = new Set(sessions.map((row) => String(row._id)));
  const expected = new Map(targets.map((target) => [target.installationId, target]));
  return rows.filter((row) => {
    const target = expected.get(row.installationId);
    return target && validCandidate(row) && live.has(String(row.sessionId))
      && String(row.recipientId) === String(recipientId)
      && String(row.sessionId) === String(target.sessionId)
      && row.bindingGeneration === target.bindingGeneration
      && row.platform === target.platform && row.expoPushToken === target.token;
  }).map((row) => row.installationId);
}

function unregisterExactSnapshot(target, recipientId, now, timeoutMS, session) {
  return PushInstallation.updateOne({ installationId: target.installationId, recipientId,
    sessionId: target.sessionId, bindingGeneration: target.bindingGeneration,
    expoPushToken: target.token, provider: 'expo', status: 'active' },
  { $set: { status: 'unregistered', expoPushToken: null, unregisteredAt: now } },
  { timeoutMS, ...(session ? { session } : {}) });
}

module.exports = {
  censusFollowTargets,
  findByInstallationIdWithSecrets,
  createInstallation,
  updateAuthorized,
  unregisterAuthorized,
  findActiveForRecipient,
  unregisterExactToken,
  findExactSnapshotBindings,
  unregisterExactSnapshot,
};
