const mongoose = require('mongoose');
const User = require('./user.model');
const Session = require('../sessions/session.model');
const { hasCapability } = require('../../shared/security/capabilities');
const { AppError } = require('../../shared/errors/app-error');

async function findPrivilegedActor(userId, sessionId, capability, transaction) {
  if (!sessionId) throw new AppError('Session is no longer valid.', {
    statusCode: 401, code: 'AUTH_SESSION_INVALID',
  });
  const session = await Session.findOne({ _id: sessionId, userId, revokedAt: null,
    expiresAt: { $gt: new Date() } }).session(transaction);
  if (!session) throw new AppError('Session is no longer valid.', {
    statusCode: 401, code: 'AUTH_SESSION_INVALID',
  });
  const user = await User.findById(session.userId).session(transaction);
  const generation = (value) => Number.isInteger(value) && value >= 0 ? value : 0;
  if (!user || user.status !== 'active' || user.deactivatedAt
    || generation(session.securityGeneration) !== generation(user.sessionGeneration)) {
    throw new AppError('Session is no longer valid.', {
      statusCode: 401, code: 'AUTH_SESSION_INVALID',
    });
  }
  if (!hasCapability(user.role, capability)) throw new AppError('Forbidden.', {
    statusCode: 403, code: 'FORBIDDEN',
  });
  return user;
}

function effectiveGenerationPredicate(sessionGeneration) {
  if (!Number.isInteger(sessionGeneration) || sessionGeneration < 0) {
    throw new TypeError('sessionGeneration must be a non-negative integer.');
  }
  return sessionGeneration === 0
    ? { $or: [{ sessionGeneration: 0 }, { sessionGeneration: { $exists: false } }] }
    : { sessionGeneration };
}

function createUser({ name, email, passwordHash }) {
  if (typeof passwordHash !== 'string' || passwordHash.trim().length === 0) {
    throw new TypeError('createUser requires a nonempty passwordHash.');
  }
  return User.create({ name, email, passwordHash });
}

function findByAuthIdentity(provider, subject, { includeMfa = false } = {}) {
  const query = User.findOne({
    authIdentities: {
      $elemMatch: { provider, subject },
    },
  });
  return includeMfa ? query.select('+mfa') : query;
}

function createSocialUser({ name, email, emailVerified, authIdentity }) {
  return User.create({
    name,
    email,
    emailVerified,
    authIdentities: [authIdentity],
    role: 'user',
    status: 'active',
  });
}

function linkAuthIdentity(userId, authIdentity) {
  return User.findOneAndUpdate(
    {
      _id: userId,
      role: 'user',
      status: 'active',
      'authIdentities.provider': { $ne: authIdentity.provider },
    },
    { $push: { authIdentities: authIdentity } },
    { returnDocument: 'after', runValidators: true }
  );
}

function findById(id, session) {
  const query = User.findById(id);
  return session ? query.session(session) : query;
}

// Narrow bulk lookup for cross-module public-author presentation. Projection
// prevents email/role/status/preferences/auth identities from reaching the
// caller even accidentally.
function findPublicByIds(ids) {
  return User.find({ _id: { $in: ids } }).select('_id name avatar.url');
}

function findActivePublicByIds(ids) {
  return User.find({ _id: { $in: ids }, status: 'active', deactivatedAt: null })
    .select('_id name avatar.url');
}

function findByEmail(email) {
  return User.findOne({ email });
}

// The only path that ever loads passwordHash, used for login/credential
// verification — kept separate from findByEmail so nothing else can
// accidentally pull the hash into a response.
function findByEmailWithPassword(email) {
  return User.findOne({ email }).select('+passwordHash +mfa');
}

// By-id counterpart of findByEmailWithPassword, used by authenticated
// self-service credential operations (change-password). The caller's identity
// is the DB-verified req.auth.userId, so there is no need to route through
// email. Still the only other place that opts back into the select:false hash.
// Boolean-only status read: the factor material itself (select:false) never leaves the database.
async function isMfaEnabled(id) {
  return !!(await User.exists({ _id: id, 'mfa.state': 'enabled' }));
}

function findByIdWithPassword(id) {
  return User.findById(id).select('+passwordHash');
}

// Post-session login fence. Matching the exact bcrypt digest that was
// successfully compared proves the credential snapshot is still current at
// this point. The digest stays in the query predicate and is not selected into
// the returned user document.
function findByIdWithPasswordHash(id, passwordHash, email, deactivatedAt, sessionGeneration) {
  if (email === undefined) return User.findOne({ _id: id, passwordHash });
  const deactivationPredicate = deactivatedAt
    ? { deactivatedAt }
    : { deactivatedAt: { $exists: false } };
  const filter = {
    _id: id,
    passwordHash,
    email,
    status: 'active',
    ...deactivationPredicate,
    ...effectiveGenerationPredicate(sessionGeneration),
  };
  return User.findOne(filter);
}

function reactivatePasswordLoginIfCurrent({ id, passwordHash, email, deactivatedAt, sessionGeneration }) {
  return User.findOneAndUpdate(
    {
      _id: id,
      passwordHash,
      email,
      status: 'active',
      deactivatedAt,
      ...effectiveGenerationPredicate(sessionGeneration),
    },
    { $unset: { deactivatedAt: 1 }, $inc: { sessionGeneration: 1 } },
    { returnDocument: 'after' }
  );
}

function completeSocialLogin({ id, email, deactivatedAt, sessionGeneration, provider, subject }) {
  const deactivationPredicate = deactivatedAt
    ? { deactivatedAt }
    : { deactivatedAt: { $exists: false } };
  const update = deactivatedAt
    ? { $unset: { deactivatedAt: 1 }, $inc: { sessionGeneration: 1 } }
    : { $set: { email } };
  return User.findOneAndUpdate(
    {
      _id: id,
      email,
      status: 'active',
      authIdentities: { $elemMatch: { provider, subject } },
      ...deactivationPredicate,
      ...effectiveGenerationPredicate(sessionGeneration),
    },
    update,
    { returnDocument: 'after' }
  );
}

// Staff-application eligibility needs to know whether a local credential
// exists, but the hash must never leave the service boundary. Keep this as an
// explicit opt-in path rather than weakening passwordHash's select:false
// default.
function findModeratorApplicantById(id, session) {
  const query = User.findById(id).select('+passwordHash');
  return session ? query.session(session) : query;
}

// These are deliberately hard-coded role transitions. There is no generic
// updateRole(userId, role) primitive for an HTTP caller to misuse.
function promoteEligibleUserToModerator(id, session) {
  return User.findOneAndUpdate(
    {
      _id: id,
      status: 'active',
      role: 'user',
      emailVerified: true,
      passwordHash: { $exists: true, $type: 'string', $ne: '' },
    },
    { $set: { role: 'moderator', moderatorProbation: { startedAt: new Date(), approvedRecipes: 0 } } },
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
  );
}

function demoteModeratorToUser(id, session) {
  return User.findOneAndUpdate(
    { _id: id, role: 'moderator' },
    { $set: { role: 'user' }, $unset: { moderatorProbation: 1 } },
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
  );
}

// Every password replacement invalidates every outstanding password-reset
// credential in the SAME document write. Keeping this shape private and shared
// prevents authenticated change-password and token reset from drifting.
function buildPasswordReplacementUpdate(passwordHash) {
  return {
    $set: { passwordHash },
    $inc: { sessionGeneration: 1 },
    $unset: {
      passwordResetTokenHash: 1,
      passwordResetExpiresAt: 1,
      'mfa.pending': 1,
    },
  };
}

function replacePasswordById(id, currentPasswordHash, sessionGeneration, passwordHash) {
  return User.findOneAndUpdate(
    {
      _id: id,
      status: 'active',
      deactivatedAt: { $exists: false },
      passwordHash: currentPasswordHash,
      ...effectiveGenerationPredicate(sessionGeneration),
    },
    buildPasswordReplacementUpdate(passwordHash),
    { returnDocument: 'after', projection: { _id: 1, sessionGeneration: 1 } }
  );
}

function setPasswordResetTokenForEligibleUser(id, tokenHash, expiresAt) {
  return User.updateOne(
    {
      _id: id,
      status: 'active',
      passwordHash: { $exists: true, $type: 'string', $ne: '' },
    },
    {
      $set: {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: expiresAt,
      },
    }
  );
}

// Atomically verifies and consumes a reset credential while replacing the
// password. Only one concurrent request presenting a digest can match.
function resetPasswordByTokenHash({ tokenHash, passwordHash, now }) {
  return User.findOneAndUpdate(
    {
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: now },
      status: 'active',
      passwordHash: { $exists: true, $type: 'string', $ne: '' },
    },
    // Holding the emailed reset token proves control of the inbox, so a
    // successful reset also verifies the address (and retires any pending
    // verification credential).
    (() => {
      const update = buildPasswordReplacementUpdate(passwordHash);
      update.$set.emailVerified = true;
      update.$unset.emailVerificationTokenHash = 1;
      update.$unset.emailVerificationExpiresAt = 1;
      return update;
    })(),
    { returnDocument: 'after', projection: { _id: 1, sessionGeneration: 1 } }
  );
}

// Shared by post-registration issuance and resend: overwrites any prior
// verification credential with a fresh one. Scoped to active, password-bearing,
// not-yet-verified accounts so a stale/racing call can never re-arm a token for
// a suspended, provider-only, or already-verified user.
function setEmailVerificationTokenForUser(id, tokenHash, expiresAt) {
  return User.updateOne(
    {
      _id: id,
      status: 'active',
      passwordHash: { $exists: true, $type: 'string', $ne: '' },
      emailVerified: { $ne: true },
    },
    {
      $set: {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiresAt: expiresAt,
      },
    }
  );
}

// Atomically verifies and consumes an email-verification credential in one
// write. Only one concurrent request presenting a digest can match; a replay
// finds no document (the fields are already unset) and fails identically to a
// wrong/expired token.
function verifyEmailByTokenHash({ tokenHash, now }) {
  return User.findOneAndUpdate(
    {
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: { $gt: now },
      status: 'active',
    },
    {
      $set: { emailVerified: true },
      $unset: {
        emailVerificationTokenHash: 1,
        emailVerificationExpiresAt: 1,
      },
    },
    { returnDocument: 'after', projection: { _id: 1 } }
  );
}

function setPendingEmailChange({ userId, passwordHash, currentEmail, pendingEmail, tokenHash, expiresAt }) {
  return User.findOneAndUpdate(
    {
      _id: userId,
      status: 'active',
      deactivatedAt: { $exists: false },
      email: currentEmail,
      passwordHash,
    },
    {
      $set: {
        pendingEmail,
        pendingEmailChangeTokenHash: tokenHash,
        pendingEmailChangeExpiresAt: expiresAt,
      },
    },
    { returnDocument: 'after' }
  );
}

function clearPendingEmailChange(userId) {
  return User.findOneAndUpdate(
    { _id: userId, status: 'active', deactivatedAt: { $exists: false },
      pendingEmail: { $exists: true }, pendingEmailChangeTokenHash: { $exists: true } },
    {
      $unset: {
        pendingEmail: 1,
        pendingEmailChangeTokenHash: 1,
        pendingEmailChangeExpiresAt: 1,
      },
    },
    { returnDocument: 'before' }
  );
}

function findPendingEmailChangeByTokenHash(tokenHash) {
  return User.findOne({ pendingEmailChangeTokenHash: tokenHash })
    .select('+pendingEmailChangeTokenHash');
}

function verifyPendingEmailChange({ userId, tokenHash, pendingEmail, now }) {
  return User.findOneAndUpdate(
    {
      _id: userId,
      status: 'active',
      deactivatedAt: { $exists: false },
      pendingEmail,
      pendingEmailChangeTokenHash: tokenHash,
      pendingEmailChangeExpiresAt: { $gt: now },
    },
    {
      $set: { email: pendingEmail, emailVerified: true },
      $inc: { sessionGeneration: 1 },
      $unset: {
        pendingEmail: 1,
        pendingEmailChangeTokenHash: 1,
        pendingEmailChangeExpiresAt: 1,
        emailVerificationTokenHash: 1,
        emailVerificationExpiresAt: 1,
      },
    },
    { returnDocument: 'after' }
  );
}

function invalidatePendingEmailChange({ userId, tokenHash }) {
  return User.updateOne(
    { _id: userId, pendingEmailChangeTokenHash: tokenHash },
    { $unset: { pendingEmail: 1, pendingEmailChangeTokenHash: 1, pendingEmailChangeExpiresAt: 1 } }
  );
}

function deactivateIfActive({ userId }) {
  return User.findOneAndUpdate(
    { _id: userId, status: 'active', deactivatedAt: { $exists: false } },
    {
      $currentDate: { deactivatedAt: true },
      $inc: { sessionGeneration: 1 },
      $unset: {
        pendingEmail: 1,
        pendingEmailChangeTokenHash: 1,
        pendingEmailChangeExpiresAt: 1,
        passwordResetTokenHash: 1,
        passwordResetExpiresAt: 1,
        emailVerificationTokenHash: 1,
        emailVerificationExpiresAt: 1,
        'mfa.pending': 1,
      },
    },
    { returnDocument: 'after' }
  );
}

// Admin user-management list. Pure query mechanics — the caller (service)
// owns the filter/sort/skip/limit values and every policy decision. The
// model's `select: false` on passwordHash means the digest is never in the
// result set here.
function findMany({ filter, sort, skip, limit }) {
  return User.find(filter).sort(sort).skip(skip).limit(limit);
}

function countByFilter(filter) {
  return User.countDocuments(filter);
}

// runValidators re-checks the role/status enums on write; returnDocument: 'after'
// returns the post-update document for the response. Returns null when no
// document matches the id (e.g. deleted between read and write).
function updateById(id, update) {
  return User.findByIdAndUpdate(id, update, { returnDocument: 'after', runValidators: true });
}

function replaceAvatarIfRevision(id, observedRevision, avatar) {
  const revisionPredicate = observedRevision === 0
    ? { $or: [{ avatarRevision: 0 }, { avatarRevision: { $exists: false } }] }
    : { avatarRevision: observedRevision };
  return User.findOneAndUpdate(
    { _id: id, ...revisionPredicate },
    { $set: { avatar }, $inc: { avatarRevision: 1 } },
    { returnDocument: 'after', runValidators: true }
  );
}

// Atomic compare-and-set for the Admin status mutation. Matching both the id
// and the status observed by the service means a returned document proves this
// caller owned the write. A null result is a lost race, never evidence of a
// transition. Reset credentials are cleared in the same winning suspension
// write, preserving the existing suspension security invariant.
function updateStatusIfCurrent(id, expectedStatus, expectedGeneration, desiredStatus, session) {
  const update = { $set: { status: desiredStatus } };
  if (desiredStatus !== expectedStatus) {
    update.$inc = { sessionGeneration: 1 };
  }
  if (desiredStatus === 'suspended') {
    update.$unset = {
      passwordResetTokenHash: 1,
      passwordResetExpiresAt: 1,
    };
  }

  return User.findOneAndUpdate(
    { _id: id, status: expectedStatus, ...effectiveGenerationPredicate(expectedGeneration) },
    update,
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
  );
}

function advanceSessionGenerationForActiveUser(id) {
  return User.findOneAndUpdate(
    { _id: id, status: 'active', deactivatedAt: { $exists: false } },
    { $inc: { sessionGeneration: 1 } },
    { returnDocument: 'after', projection: { _id: 1, sessionGeneration: 1 } }
  );
}

// These primitives are dormant until the MFA coordinator composes them. Every
// read/write requires its caller's active transaction; they never grant auth.
function requireMfaTransaction(session) {
  if (!session || typeof session.inTransaction !== 'function' || session.inTransaction() !== true) {
    throw new TypeError('MFA operations require an active transaction.');
  }
}

function mfaBindingPredicate(binding) {
  const { userId, expectedGeneration, factorVersion, enabled, role, deactivatedAt } = binding || {};
  if (typeof userId !== 'string' || !/^[a-f0-9]{24}$/.test(userId) ||
      !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0 || expectedGeneration >= Number.MAX_SAFE_INTEGER ||
      !Number.isSafeInteger(factorVersion) || factorVersion < 0 || factorVersion >= Number.MAX_SAFE_INTEGER ||
      typeof enabled !== 'boolean' || enabled && factorVersion === 0 ||
      !['user', 'moderator', 'admin'].includes(role) ||
      !(deactivatedAt === null || deactivatedAt instanceof Date && Number.isFinite(+deactivatedAt))) {
    throw new TypeError('An explicit MFA account binding is required.');
  }
  const version = factorVersion === 0
    ? { $or: [{ mfa: { $exists: false } }, { 'mfa.factorVersion': 0 }] }
    : { 'mfa.factorVersion': factorVersion };
  return { _id: userId, role, status: 'active',
    deactivatedAt: deactivatedAt === null ? { $exists: false } : deactivatedAt,
    $and: [effectiveGenerationPredicate(expectedGeneration), version,
      enabled ? { 'mfa.state': 'enabled' } : { 'mfa.state': { $exists: false },
        'mfa.totp': { $exists: false }, 'mfa.recoveryCodes': { $exists: false } }] };
}

function mfaQuery(filter, update, session, pipeline = false) {
  return User.findOneAndUpdate(filter, update, { session, returnDocument: 'after',
    ...(pipeline ? { updatePipeline: true } : { runValidators: true }) }).select('+mfa').lean();
}

function mfaTotpWindow(step) {
  const current = { $floor: { $divide: [{ $toLong: '$$NOW' }, 30000] } };
  return { $and: [{ $gte: [step, { $subtract: [current, 1] }] },
    { $lte: [step, { $add: [current, 1] }] }] };
}

function findMfaStateById(userId, { session } = {}) {
  requireMfaTransaction(session);
  if (typeof userId !== 'string' || !/^[a-f0-9]{24}$/.test(userId)) throw new TypeError('An MFA user ID is required.');
  return User.findById(userId).select('+mfa').session(session).lean();
}

function findMfaPrimaryIfCurrent(primary, { session } = {}) {
  requireMfaTransaction(session);
  const { userId, expectedGeneration, role, deactivatedAt, email, method, passwordHash, subject } = primary || {};
  // The snapshot is supplied only after the existing password/Google verifier
  // succeeded. It is never accepted from an HTTP caller as proof by itself.
  const filter = mfaBindingPredicate({ userId, expectedGeneration, role, deactivatedAt, factorVersion: 0, enabled: false });
  filter.$and = [effectiveGenerationPredicate(expectedGeneration)]; // read current factor without rebasing primary auth
  if (typeof email !== 'string' || !email.length || email.length > 254 || !['password', 'google'].includes(method)) {
    throw new TypeError('An explicit verified primary snapshot is required.');
  }
  filter.email = email;
  if (method === 'password') {
    if (typeof passwordHash !== 'string' || !passwordHash.trim() || passwordHash.length > 255) throw new TypeError('A verified password snapshot is required.');
    filter.passwordHash = passwordHash;
  } else {
    if (role !== 'user' || typeof subject !== 'string' || !subject.trim() || subject.length > 255) throw new TypeError('A verified Google user snapshot is required.');
    filter.authIdentities = { $elemMatch: { provider: 'google', subject } };
  }
  return User.findOne(filter).select('+mfa').session(session).lean();
}

function consumeMfaProof(binding, proof, { session } = {}) {
  requireMfaTransaction(session);
  const filter = mfaBindingPredicate(binding);
  if (!binding.enabled || !proof) throw new TypeError('An enabled factor and verified proof are required.');
  if (proof.type === 'totp') {
    if (!Number.isSafeInteger(proof.step) || proof.step < 0) throw new TypeError('Invalid verified TOTP step.');
    filter['mfa.totp.lastAcceptedTotpStep'] = { $lt: proof.step };
    // Repeat the accepted-window fence using MongoDB time at the winning write.
    filter.$expr = mfaTotpWindow(proof.step);
    return mfaQuery(filter, { $set: { 'mfa.totp.lastAcceptedTotpStep': proof.step } }, session);
  }
  if (proof.type === 'recovery') {
    const record = proof.record;
    if (!record || !/^[a-f0-9]{64}$/.test(record.verifier) || !/^[a-f0-9]{32}$/.test(record.salt) ||
        record.algorithmVersion !== 'hmac-sha256-v1' || typeof record.keyVersion !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(record.keyVersion)) throw new TypeError('Invalid verified recovery record.');
    const match = { verifier: record.verifier, salt: record.salt, algorithmVersion: record.algorithmVersion, keyVersion: record.keyVersion };
    filter['mfa.recoveryCodes'] = { $elemMatch: match };
    return mfaQuery(filter, { $pull: { 'mfa.recoveryCodes': match } }, session);
  }
  throw new TypeError('Unsupported verified MFA proof.');
}

function liveMfaPendingPredicate(binding, tokenDigest, purpose) {
  if (typeof tokenDigest !== 'string' || !/^[a-f0-9]{64}$/.test(tokenDigest) ||
      !['totp-enroll', 'totp-replace'].includes(purpose) || (purpose === 'totp-replace') !== binding.enabled) {
    throw new TypeError('A purpose-bound MFA pending token is required.');
  }
  return { ...mfaBindingPredicate(binding), 'mfa.pending.tokenDigest': tokenDigest,
    'mfa.pending.purpose': purpose, 'mfa.pending.expectedGeneration': binding.expectedGeneration,
    'mfa.pending.expectedFactorVersion': binding.factorVersion, 'mfa.pending.attempts': { $lt: 5 },
    $expr: { $gt: ['$mfa.pending.expiresAt', '$$NOW'] } };
}

async function validateMfaState(state) {
  const document = new User({ mfa: state });
  await document.validate(['mfa']);
  return document.toObject().mfa;
}

async function stageMfaPending(binding, pending, { session } = {}) {
  requireMfaTransaction(session);
  const filter = mfaBindingPredicate(binding);
  if (binding.deactivatedAt !== null || !pending || !['totp-enroll', 'totp-replace'].includes(pending.purpose) ||
      pending.expectedGeneration !== binding.expectedGeneration ||
      pending.expectedFactorVersion !== binding.factorVersion || pending.attempts !== 0 ||
      (pending.purpose === 'totp-replace') !== binding.enabled) throw new TypeError('Invalid MFA pending initiation.');
  // Validate the exact nested schema before issuing any query. For an enabled
  // factor, validate the pending subdocument through an unenrolled shell only.
  const validated = await validateMfaState({ factorVersion: binding.factorVersion,
    pending: { ...pending, purpose: 'totp-enroll' } });
  validated.pending.purpose = pending.purpose;
  filter.$and.push({ $or: [{ 'mfa.pending': { $exists: false } },
    { $expr: { $lte: ['$mfa.pending.expiresAt', '$$NOW'] } }] });
  filter.$and.push({ $expr: { $and: [{ $lte: [validated.pending.createdAt, '$$NOW'] },
    { $gt: [validated.pending.expiresAt, '$$NOW'] }] } });
  return mfaQuery(filter, { $set: { 'mfa.factorVersion': binding.factorVersion, 'mfa.pending': validated.pending } }, session);
}

function recordInvalidMfaPendingProof(binding, tokenDigest, purpose, { session } = {}) {
  requireMfaTransaction(session);
  return mfaQuery(liveMfaPendingPredicate(binding, tokenDigest, purpose), [
    { $set: { 'mfa.pending.attempts': { $add: ['$mfa.pending.attempts', 1] } } },
  ], session, true); // attempt five exhausts this token; it never restores old proof
}

async function activateMfaPending(binding, { tokenDigest, purpose, totp, recoveryCodes }, { session } = {}) {
  requireMfaTransaction(session);
  const filter = liveMfaPendingPredicate(binding, tokenDigest, purpose);
  if (binding.deactivatedAt !== null) throw new TypeError('MFA management requires an active account.');
  if (!Array.isArray(recoveryCodes) || recoveryCodes.length !== 10) throw new TypeError('Ten new recovery verifiers are required.');
  const state = await validateMfaState({ factorVersion: binding.factorVersion + 1, state: 'enabled', totp, recoveryCodes });
  filter.$expr = { $and: [filter.$expr, mfaTotpWindow(state.totp.lastAcceptedTotpStep)] };
  // Old pending material/token disappears in this same generation-changing write.
  return mfaQuery(filter, { $set: { mfa: state }, $inc: { sessionGeneration: 1 } }, session);
}

function disableMfaFactor(binding, { session } = {}) {
  requireMfaTransaction(session);
  const filter = mfaBindingPredicate(binding);
  if (!binding.enabled || binding.deactivatedAt !== null) throw new TypeError('An active enabled factor is required.');
  return mfaQuery(filter, { $set: { mfa: { factorVersion: binding.factorVersion } }, $inc: { sessionGeneration: 1 } }, session);
}

async function replaceMfaRecoveryCodes(binding, recoveryCodes, { session } = {}) {
  requireMfaTransaction(session);
  const filter = mfaBindingPredicate(binding);
  if (!binding.enabled || binding.deactivatedAt !== null) throw new TypeError('An active enabled factor is required.');
  // Validate records using the real nested schema without trusting caller keys.
  if (!Array.isArray(recoveryCodes) || recoveryCodes.length !== 10) throw new TypeError('Ten new recovery verifiers are required.');
  const field = User.schema.path('mfa').schema.path('recoveryCodes');
  const owner = new User();
  const records = field.cast(recoveryCodes, owner);
  await field.doValidate(records, owner);
  return mfaQuery(filter, { $set: { 'mfa.recoveryCodes': records.map((record) => record.toObject()) },
    $unset: { 'mfa.pending': 1 }, $inc: { sessionGeneration: 1 } }, session);
}

function reactivateMfaLogin(binding, { session } = {}) {
  requireMfaTransaction(session);
  const filter = mfaBindingPredicate(binding);
  if (!binding.enabled || !(binding.deactivatedAt instanceof Date)) throw new TypeError('An enrolled deactivated account is required.');
  return mfaQuery(filter, { $unset: { deactivatedAt: 1 }, $inc: { sessionGeneration: 1 } }, session);
}

// Whether the account has an active authenticator factor. Reads through the driver with
// a one-field projection because `mfa` is select:false; the encrypted factor material and
// recovery verifiers are never loaded for this check.
async function isMfaEnabled(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) return false;
  const document = await User.collection.findOne(
    { _id: new mongoose.Types.ObjectId(String(id)) },
    { projection: { 'mfa.state': 1 } }
  );
  return document?.mfa?.state === 'enabled';
}

// Used inside an admin's review transaction: the submitter must still be an active
// moderator for their recipe to be approved.
function findActiveModeratorById(id, session) {
  const query = User.findOne({ _id: id, role: 'moderator', status: 'active', deactivatedAt: { $exists: false } });
  return session ? query.session(session) : query;
}

// Counts one admin-approved recipe toward probation. A moderator without a probation
// record (promoted before probation existed) is left untouched.
function incrementModeratorApprovedRecipes(id, session) {
  return User.findOneAndUpdate(
    { _id: id, role: 'moderator', 'moderatorProbation.startedAt': { $exists: true } },
    { $inc: { 'moderatorProbation.approvedRecipes': 1 } },
    { returnDocument: 'after', ...(session ? { session } : {}) }
  );
}

module.exports = {
  isMfaEnabled,
  findActiveModeratorById,
  incrementModeratorApprovedRecipes,
  findPrivilegedActor,
  isMfaEnabled,
  findMfaStateById,
  findMfaPrimaryIfCurrent,
  consumeMfaProof,
  stageMfaPending,
  recordInvalidMfaPendingProof,
  activateMfaPending,
  disableMfaFactor,
  replaceMfaRecoveryCodes,
  reactivateMfaLogin,
  createUser,
  findByAuthIdentity,
  createSocialUser,
  linkAuthIdentity,
  findById,
  findPublicByIds,
  findActivePublicByIds,
  findByEmail,
  findByEmailWithPassword,
  findByIdWithPassword,
  findByIdWithPasswordHash,
  reactivatePasswordLoginIfCurrent,
  completeSocialLogin,
  findModeratorApplicantById,
  promoteEligibleUserToModerator,
  demoteModeratorToUser,
  findMany,
  countByFilter,
  updateById,
  replaceAvatarIfRevision,
  updateStatusIfCurrent,
  advanceSessionGenerationForActiveUser,
  replacePasswordById,
  setPasswordResetTokenForEligibleUser,
  resetPasswordByTokenHash,
  setEmailVerificationTokenForUser,
  verifyEmailByTokenHash,
  setPendingEmailChange,
  clearPendingEmailChange,
  findPendingEmailChangeByTokenHash,
  verifyPendingEmailChange,
  invalidatePendingEmailChange,
  deactivateIfActive,
};
