const test = require('node:test');
const assert = require('node:assert/strict');

const User = require('../src/modules/users/user.model');
const Session = require('../src/modules/sessions/session.model');
const userRepository = require('../src/modules/users/user.repository');

test('clearPendingEmailChange is a conditional winner-only preimage update', async (t) => {
  let captured;
  const preimage = { _id: 'user-1', pendingEmail: 'next@example.com' };
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return preimage;
  });

  assert.equal(await userRepository.clearPendingEmailChange('user-1'), preimage);
  assert.deepEqual(captured.filter, {
    _id: 'user-1',
    status: 'active',
    deactivatedAt: { $exists: false },
    pendingEmail: { $exists: true },
    pendingEmailChangeTokenHash: { $exists: true },
  });
  assert.deepEqual(captured.update, { $unset: {
    pendingEmail: 1,
    pendingEmailChangeTokenHash: 1,
    pendingEmailChangeExpiresAt: 1,
  } });
  assert.deepEqual(captured.options, { returnDocument: 'before' });
});

test('createUser rejects a missing or empty passwordHash before persistence', async (t) => {
  const create = t.mock.method(User, 'create', async () => ({ _id: 'should-not-run' }));

  for (const passwordHash of [undefined, null, '', '   ']) {
    await assert.rejects(
      async () => userRepository.createUser({ name: 'Ada', email: 'ada@example.com', passwordHash }),
      /nonempty passwordHash/
    );
  }
  assert.equal(create.mock.callCount(), 0);
});

test('createUser persists only the local registration fields with a usable hash', async (t) => {
  let captured;
  t.mock.method(User, 'create', async (document) => {
    captured = document;
    return document;
  });

  await userRepository.createUser({
    name: 'Ada',
    email: 'ada@example.com',
    passwordHash: 'bcrypt-hash',
  });

  assert.deepEqual(captured, {
    name: 'Ada',
    email: 'ada@example.com',
    passwordHash: 'bcrypt-hash',
  });
});

test('findByAuthIdentity keeps provider and subject paired with $elemMatch', (t) => {
  let captured;
  const query = { query: true };
  t.mock.method(User, 'findOne', (filter) => {
    captured = filter;
    return query;
  });
  const result = userRepository.findByAuthIdentity('google', 'stable-subject');
  assert.equal(result, query);
  assert.deepEqual(captured, {
    authIdentities: {
      $elemMatch: { provider: 'google', subject: 'stable-subject' },
    },
  });
});

test('deactivation is an active-state CAS that clears every pending credential in the winning write', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return { _id: 'user-1' };
  });
  await userRepository.deactivateIfActive({ userId: '507f1f77bcf86cd799439011' });
  assert.deepEqual(captured.filter, {
    _id: '507f1f77bcf86cd799439011',
    status: 'active',
    deactivatedAt: { $exists: false },
  });
  assert.deepEqual(captured.update.$currentDate, { deactivatedAt: true });
  assert.deepEqual(captured.update.$inc, { sessionGeneration: 1 });
  for (const field of [
    'pendingEmail', 'pendingEmailChangeTokenHash', 'pendingEmailChangeExpiresAt',
    'passwordResetTokenHash', 'passwordResetExpiresAt',
    'emailVerificationTokenHash', 'emailVerificationExpiresAt',
  ]) assert.equal(captured.update.$unset[field], 1);
  assert.equal(captured.options.returnDocument, 'after');
});

test('starting a new email change atomically replaces every prior pending generation', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return { _id: 'user-1' };
  });
  const expiresAt = new Date('2026-10-09T01:00:00.000Z');
  await userRepository.setPendingEmailChange({
    userId: '507f1f77bcf86cd799439011', passwordHash: 'observed-hash',
    currentEmail: 'old@example.com', pendingEmail: 'new@example.com',
    tokenHash: 'new-digest', expiresAt,
  });
  assert.deepEqual(captured.filter, {
    _id: '507f1f77bcf86cd799439011', status: 'active', deactivatedAt: { $exists: false },
    email: 'old@example.com', passwordHash: 'observed-hash',
  });
  assert.deepEqual(captured.update, { $set: {
    pendingEmail: 'new@example.com', pendingEmailChangeTokenHash: 'new-digest',
    pendingEmailChangeExpiresAt: expiresAt,
  } });
  assert.equal(captured.options.returnDocument, 'after');
});

test('email-change verification CAS binds owner, digest, pending email, expiry, and clears old verification', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return { _id: 'user-1' };
  });
  const now = new Date('2026-10-08T01:00:00.000Z');
  await userRepository.verifyPendingEmailChange({
    userId: '507f1f77bcf86cd799439011',
    tokenHash: 'digest',
    pendingEmail: 'new@example.com',
    now,
  });
  assert.equal(captured.filter.pendingEmailChangeTokenHash, 'digest');
  assert.equal(captured.filter.pendingEmail, 'new@example.com');
  assert.deepEqual(captured.filter.pendingEmailChangeExpiresAt, { $gt: now });
  assert.equal(captured.update.$set.email, 'new@example.com');
  assert.equal(captured.update.$set.emailVerified, true);
  assert.deepEqual(captured.update.$inc, { sessionGeneration: 1 });
  assert.equal(captured.update.$currentDate, undefined);
  assert.equal(captured.update.$unset.emailVerificationTokenHash, 1);
  assert.equal(captured.options.returnDocument, 'after');
});

test('password reactivation matches exact lifecycle state and generation then advances generation', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return { _id: filter._id };
  });
  const deactivatedAt = new Date('2026-10-08T01:00:00.123Z');
  await userRepository.reactivatePasswordLoginIfCurrent({
    id: '507f1f77bcf86cd799439011',
    passwordHash: 'observed-hash',
    email: 'new@example.com',
    deactivatedAt,
    sessionGeneration: 3,
  });
  assert.deepEqual(captured.filter, {
    _id: '507f1f77bcf86cd799439011',
    passwordHash: 'observed-hash',
    email: 'new@example.com',
    status: 'active',
    deactivatedAt,
    sessionGeneration: 3,
  });
  assert.deepEqual(captured.update, {
    $unset: { deactivatedAt: 1 },
    $inc: { sessionGeneration: 1 },
  });
  assert.equal(captured.options.returnDocument, 'after');
});

test('createSocialUser forces normal active authority and never writes passwordHash', async (t) => {
  let captured;
  t.mock.method(User, 'create', async (document) => {
    captured = document;
    return document;
  });
  const authIdentity = { provider: 'google', subject: 'stable-subject' };

  await userRepository.createSocialUser({
    name: 'Ada',
    email: 'ada@example.com',
    emailVerified: true,
    authIdentity,
    role: 'admin',
    status: 'suspended',
    passwordHash: 'caller-controlled',
  });

  assert.deepEqual(captured, {
    name: 'Ada',
    email: 'ada@example.com',
    emailVerified: true,
    authIdentities: [authIdentity],
    role: 'user',
    status: 'active',
  });
  assert.equal('passwordHash' in captured, false);
});

test('linkAuthIdentity uses one conditional normal-user update with $push and validators', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return Promise.resolve({ _id: 'user-1' });
  });
  const authIdentity = { provider: 'apple', subject: 'stable-subject' };

  await userRepository.linkAuthIdentity('user-1', authIdentity);

  assert.deepEqual(captured, {
    filter: {
      _id: 'user-1',
      role: 'user',
      status: 'active',
      'authIdentities.provider': { $ne: 'apple' },
    },
    update: { $push: { authIdentities: authIdentity } },
    options: { returnDocument: 'after', runValidators: true },
  });
});

test('social repository creation does not swallow duplicate-key ownership errors', async (t) => {
  const duplicate = Object.assign(new Error('duplicate key'), { code: 11000 });
  t.mock.method(User, 'create', async () => {
    throw duplicate;
  });

  await assert.rejects(
    () =>
      userRepository.createSocialUser({
        name: 'Ada',
        email: 'ada@example.com',
        emailVerified: true,
        authIdentity: { provider: 'google', subject: 'stable-subject' },
      }),
    (error) => error === duplicate
  );
});

test('linkAuthIdentity does not swallow a duplicate-key ownership race', async (t) => {
  const duplicate = Object.assign(new Error('duplicate key'), { code: 11000 });
  t.mock.method(User, 'findOneAndUpdate', async () => {
    throw duplicate;
  });

  await assert.rejects(
    () =>
      userRepository.linkAuthIdentity('user-1', {
        provider: 'google',
        subject: 'stable-subject',
      }),
    (error) => error === duplicate
  );
});

test('findByIdWithPasswordHash matches the exact credential snapshot without selecting the hash', (t) => {
  let captured;
  const query = { query: true };
  t.mock.method(User, 'findOne', (filter) => {
    captured = filter;
    return query;
  });

  const result = userRepository.findByIdWithPasswordHash('user-1', 'bcrypt-hash');

  assert.equal(result, query);
  assert.deepEqual(captured, { _id: 'user-1', passwordHash: 'bcrypt-hash' });
});

test('replacePasswordById atomically sets the hash and invalidates reset credentials', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return Promise.resolve({ _id: 'user-1', sessionGeneration: 1 });
  });

  await userRepository.replacePasswordById('user-1', 'old-password-hash', 0, 'new-password-hash');

  assert.deepEqual(captured.filter, {
    _id: 'user-1',
    status: 'active',
    deactivatedAt: { $exists: false },
    passwordHash: 'old-password-hash',
    $or: [{ sessionGeneration: 0 }, { sessionGeneration: { $exists: false } }],
  });
  assert.deepEqual(captured.update, {
    $set: { passwordHash: 'new-password-hash' },
    $inc: { sessionGeneration: 1 },
    $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1, 'mfa.pending': 1 },
  });
  assert.deepEqual(captured.options, {
    returnDocument: 'after',
    projection: { _id: 1, sessionGeneration: 1 },
  });
});

test('setPasswordResetTokenForEligibleUser re-checks active usable-hash eligibility', async (t) => {
  let captured;
  t.mock.method(User, 'updateOne', (filter, update) => {
    captured = { filter, update };
    return Promise.resolve({ matchedCount: 1 });
  });
  const expiresAt = new Date();

  await userRepository.setPasswordResetTokenForEligibleUser('user-1', 'digest', expiresAt);

  assert.equal(captured.filter.status, 'active');
  assert.equal('authProviders' in captured.filter, false);
  assert.deepEqual(captured.filter.passwordHash, {
    $exists: true,
    $type: 'string',
    $ne: '',
  });
  assert.deepEqual(captured.update.$set, {
    passwordResetTokenHash: 'digest',
    passwordResetExpiresAt: expiresAt,
  });
});

test('resetPasswordByTokenHash atomically matches, replaces password, and consumes token', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return Promise.resolve({ _id: 'user-1' });
  });
  const now = new Date();

  await userRepository.resetPasswordByTokenHash({
    tokenHash: 'digest',
    passwordHash: 'new-password-hash',
    now,
  });

  assert.equal(captured.filter.passwordResetTokenHash, 'digest');
  assert.deepEqual(captured.filter.passwordResetExpiresAt, { $gt: now });
  assert.equal(captured.filter.status, 'active');
  assert.equal('authProviders' in captured.filter, false);
  assert.deepEqual(captured.filter.passwordHash, {
    $exists: true,
    $type: 'string',
    $ne: '',
  });
  assert.deepEqual(captured.update, {
    // A successful reset proves control of the inbox, so it also verifies the
    // address and retires any pending verification credential.
    $set: { passwordHash: 'new-password-hash', emailVerified: true },
    $inc: { sessionGeneration: 1 },
    $unset: {
      passwordResetTokenHash: 1,
      passwordResetExpiresAt: 1,
      'mfa.pending': 1,
      emailVerificationTokenHash: 1,
      emailVerificationExpiresAt: 1,
    },
  });
  assert.deepEqual(captured.options, {
    returnDocument: 'after',
    projection: { _id: 1, sessionGeneration: 1 },
  });
  assert.equal(User.findOneAndUpdate.mock.callCount(), 1);
});

test('setEmailVerificationTokenForUser re-checks active, usable-hash, unverified eligibility', async (t) => {
  let captured;
  t.mock.method(User, 'updateOne', (filter, update) => {
    captured = { filter, update };
    return Promise.resolve({ matchedCount: 1 });
  });
  const expiresAt = new Date();

  await userRepository.setEmailVerificationTokenForUser('user-1', 'digest', expiresAt);

  assert.equal(captured.filter._id, 'user-1');
  assert.equal(captured.filter.status, 'active');
  assert.deepEqual(captured.filter.passwordHash, {
    $exists: true,
    $type: 'string',
    $ne: '',
  });
  assert.deepEqual(captured.filter.emailVerified, { $ne: true });
  assert.deepEqual(captured.update.$set, {
    emailVerificationTokenHash: 'digest',
    emailVerificationExpiresAt: expiresAt,
  });
});

test('verifyEmailByTokenHash atomically matches, flips emailVerified, and clears the credential', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return Promise.resolve({ _id: 'user-1' });
  });
  const now = new Date();

  await userRepository.verifyEmailByTokenHash({ tokenHash: 'digest', now });

  assert.equal(captured.filter.emailVerificationTokenHash, 'digest');
  assert.deepEqual(captured.filter.emailVerificationExpiresAt, { $gt: now });
  assert.equal(captured.filter.status, 'active');
  assert.deepEqual(captured.update, {
    $set: { emailVerified: true },
    $unset: { emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1 },
  });
  assert.deepEqual(captured.options, { returnDocument: 'after', projection: { _id: 1 } });
  assert.equal(User.findOneAndUpdate.mock.callCount(), 1);
});

test('updateStatusIfCurrent atomically matches id and expected status', async (t) => {
  let captured;
  const updated = { _id: 'user-1', status: 'active' };
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return Promise.resolve(updated);
  });

  const result = await userRepository.updateStatusIfCurrent(
    'user-1',
    'suspended',
    7,
    'active'
  );

  assert.equal(result, updated);
  assert.deepEqual(captured, {
    filter: { _id: 'user-1', status: 'suspended', sessionGeneration: 7 },
    update: { $set: { status: 'active' }, $inc: { sessionGeneration: 1 } },
    options: { returnDocument: 'after', runValidators: true },
  });
});

test('avatar CAS treats missing revision as zero and increments exactly once', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => { captured = { filter, update, options }; return Promise.resolve({ _id: 'u1' }); });
  const avatar = { url: 'https://cdn/a.webp', assetId: 'a' };
  await userRepository.replaceAvatarIfRevision('u1', 0, avatar);
  assert.deepEqual(captured.filter, { _id: 'u1', $or: [{ avatarRevision: 0 }, { avatarRevision: { $exists: false } }] });
  assert.deepEqual(captured.update, { $set: { avatar }, $inc: { avatarRevision: 1 } });
  assert.deepEqual(captured.options, { returnDocument: 'after', runValidators: true });
});

test('updateStatusIfCurrent clears reset credentials in the winning suspension write', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return Promise.resolve(null);
  });

  const result = await userRepository.updateStatusIfCurrent(
    'user-1',
    'active',
    0,
    'suspended'
  );

  assert.equal(result, null);
  assert.deepEqual(captured.filter, {
    _id: 'user-1',
    status: 'active',
    $or: [{ sessionGeneration: 0 }, { sessionGeneration: { $exists: false } }],
  });
  assert.deepEqual(captured.update, {
    $set: { status: 'suspended' },
    $inc: { sessionGeneration: 1 },
    $unset: {
      passwordResetTokenHash: 1,
      passwordResetExpiresAt: 1,
    },
  });
  assert.deepEqual(captured.options, { returnDocument: 'after', runValidators: true });
});

test('Sign Out All Devices advances generation in one active-user write', async (t) => {
  let captured;
  t.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
    captured = { filter, update, options };
    return Promise.resolve({ _id: 'user-1', sessionGeneration: 9 });
  });

  await userRepository.advanceSessionGenerationForActiveUser('user-1');

  assert.deepEqual(captured, {
    filter: { _id: 'user-1', status: 'active', deactivatedAt: { $exists: false } },
    update: { $inc: { sessionGeneration: 1 } },
    options: {
      returnDocument: 'after',
      projection: { _id: 1, sessionGeneration: 1 },
    },
  });
});

test('fresh privileged actor check binds live session, generation, role and transaction', async (t) => {
  const actorId = '507f1f77bcf86cd799439001';
  const sessionId = '507f1f77bcf86cd799439002';
  const transaction = { marker: 'staff audit transaction' };
  let role = 'admin';
  let userGeneration = 4;
  let sessionGeneration = 4;
  let revoked = false;
  const sessionQuery = t.mock.method(Session, 'findOne', (filter) => {
    assert.deepEqual(filter._id, sessionId);
    assert.deepEqual(filter.userId, actorId);
    assert.equal(filter.revokedAt, null);
    assert.ok(filter.expiresAt.$gt instanceof Date);
    return { session: async (value) => {
      assert.equal(value, transaction);
      return revoked ? null : { userId: actorId, securityGeneration: sessionGeneration };
    } };
  });
  t.mock.method(User, 'findById', (id) => {
    assert.equal(String(id), actorId);
    return { session: async (value) => {
      assert.equal(value, transaction);
      return { _id: actorId, status: 'active', role, sessionGeneration: userGeneration };
    } };
  });
  assert.equal((await userRepository.findPrivilegedActor(actorId, sessionId,
    'staff.manage', transaction)).role, 'admin');
  role = 'moderator';
  assert.equal((await User.findById(actorId).session(transaction)).role, 'moderator');
  assert.equal(require('../src/shared/security/capabilities').hasCapability('moderator',
    'staff.manage'), false);
  await assert.rejects(() => userRepository.findPrivilegedActor(actorId, sessionId,
    'staff.manage', transaction), { code: 'FORBIDDEN', statusCode: 403 });
  role = 'admin';
  userGeneration = 5;
  await assert.rejects(() => userRepository.findPrivilegedActor(actorId, sessionId,
    'staff.manage', transaction), { code: 'AUTH_SESSION_INVALID', statusCode: 401 });
  userGeneration = 4;
  revoked = true;
  await assert.rejects(() => userRepository.findPrivilegedActor(actorId, sessionId,
    'staff.manage', transaction), { code: 'AUTH_SESSION_INVALID', statusCode: 401 });
  assert.equal(sessionQuery.mock.callCount(), 4);
});

test('status and hard-coded role CAS pass a supplied Mongo session', async (t) => {
  const transaction = { marker: 'staff audit transaction' };
  const calls = [];
  t.mock.method(User, 'findOneAndUpdate', (...args) => {
    calls.push(args);
    return Promise.resolve({ _id: 'user-1' });
  });
  await userRepository.updateStatusIfCurrent('user-1', 'active', 0, 'suspended', transaction);
  await userRepository.promoteEligibleUserToModerator('user-1', transaction);
  await userRepository.demoteModeratorToUser('user-1', transaction);
  assert.equal(calls.length, 3);
  for (const call of calls) assert.equal(call[2].session, transaction);
  assert.equal(calls[0][1].$inc.sessionGeneration, 1);
  assert.equal(calls[1][1].$set.role, 'moderator');
  assert.equal(calls[1][1].$set.moderatorProbation.approvedRecipes, 0);
  assert.deepEqual(calls[2][1], { $set: { role: 'user' }, $unset: { moderatorProbation: 1 } });
});

test('isMfaEnabled reads only the MFA state through a one-field projection', async (t) => {
  const mongoose = require('mongoose');
  const id = '507f1f77bcf86cd799439011';
  const seen = [];
  let stored = { mfa: { state: 'enabled' } };
  t.mock.method(User.collection, 'findOne', async (filter, options) => {
    seen.push({ filter, options });
    return stored;
  });
  assert.equal(await userRepository.isMfaEnabled(id), true);
  assert.deepEqual(seen[0].options, { projection: { 'mfa.state': 1 } });
  assert.equal(String(seen[0].filter._id), id);
  assert.ok(seen[0].filter._id instanceof mongoose.Types.ObjectId);

  stored = { mfa: { state: 'disabled' } };
  assert.equal(await userRepository.isMfaEnabled(id), false);
  stored = {};
  assert.equal(await userRepository.isMfaEnabled(id), false);
  stored = null;
  assert.equal(await userRepository.isMfaEnabled(id), false);
  seen.length = 0;
  assert.equal(await userRepository.isMfaEnabled('not-an-id'), false);
  assert.equal(seen.length, 0);
});
