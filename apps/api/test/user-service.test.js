process.env.NODE_ENV = 'test';
process.env.PORT = '4013';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const driverRequire = require('node:module').createRequire(require.resolve('mongoose'));
const installedDriver = driverRequire('mongodb');
const driverExecution = driverRequire('mongodb/lib/operations/execute_operation');

const userRepository = require('../src/modules/users/user.repository');
const userService = require('../src/modules/users/user.service');
const sessionService = require('../src/modules/sessions/session.service');
const auditService = require('../src/modules/audit/audit.service');
const auditLogRepository = require('../src/modules/audit/audit-log.repository');
const { hashPassword, comparePassword } = require('../src/shared/security/password');
const { hashPasswordResetToken } = require('../src/shared/security/password-reset-token');
const {
  hashEmailVerificationToken,
} = require('../src/shared/security/email-verification-token');
const { hashEmailChangeToken } = require('../src/shared/security/email-change-token');
const { AppError } = require('../src/shared/errors/app-error');

const ACTING_ADMIN_ID = '507f1f77bcf86cd799439001';
const TARGET_USER_ID = '507f1f77bcf86cd799439002';
const ACTING_SESSION_ID = '507f1f77bcf86cd799439003';
const SELF_ID = '507f1f77bcf86cd799439077';

test.beforeEach((t) => {
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (fn, options) => {
      assert.deepEqual(options.writeConcern, { w: 'majority' });
      return fn();
    },
    endSession: async () => {},
  }));
  t.mock.method(userRepository, 'findPrivilegedActor', async () => fakeUser({
    _id: ACTING_ADMIN_ID, role: 'admin',
  }));
  t.mock.method(auditLogRepository, 'create', async (row) => row);
});

function fakeUser(overrides = {}) {
  return {
    _id: TARGET_USER_ID,
    name: 'Target',
    email: 'target@example.com',
    role: 'user',
    status: 'active',
    emailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

test('registerUser normalizes the email, hashes the password, and delegates to the repository', async (t) => {
  let capturedArgs;
  t.mock.method(userRepository, 'createUser', async (args) => {
    capturedArgs = args;
    return { _id: 'user-1', ...args, role: 'user', status: 'active' };
  });

  const user = await userService.registerUser({
    name: 'Ada',
    email: '  Ada@Example.com  ',
    password: 'a-good-password',
  });

  assert.equal(capturedArgs.email, 'ada@example.com');
  assert.notEqual(capturedArgs.passwordHash, 'a-good-password');
  assert.match(capturedArgs.passwordHash, /^\$2[aby]\$/);
  assert.equal(user.role, 'user');
});

test('social identity lookup is a thin provider/subject repository wrapper', async (t) => {
  let captured;
  t.mock.method(userRepository, 'findByAuthIdentity', async (...args) => {
    captured = args;
    return fakeUser();
  });
  await userService.getUserByAuthIdentity('google', 'stable-subject');
  assert.deepEqual(captured, ['google', 'stable-subject']);
});

test('social email lookup normalizes before delegating', async (t) => {
  let captured;
  t.mock.method(userRepository, 'findByEmail', async (email) => {
    captured = email;
    return null;
  });
  await userService.getUserByEmail('  ADA@Example.com ');
  assert.equal(captured, 'ada@example.com');
});

test('social creation normalizes email and forwards only the explicit B4.0 fields', async (t) => {
  let captured;
  t.mock.method(userRepository, 'createSocialUser', async (args) => {
    captured = args;
    return fakeUser();
  });
  const authIdentity = { provider: 'google', subject: 'stable-subject', linkedAt: new Date() };
  await userService.createSocialUser({
    name: 'Ada',
    email: ' ADA@Example.com ',
    emailVerified: true,
    authIdentity,
  });
  assert.deepEqual(captured, {
    name: 'Ada',
    email: 'ada@example.com',
    emailVerified: true,
    authIdentity,
  });
  assert.equal('passwordHash' in captured, false);
  assert.equal('role' in captured, false);
  assert.equal('status' in captured, false);
});

test('social linking is a thin user-id/identity repository wrapper', async (t) => {
  let captured;
  t.mock.method(userRepository, 'linkAuthIdentity', async (...args) => {
    captured = args;
    return fakeUser();
  });
  const identity = { provider: 'google', subject: 'stable-subject', linkedAt: new Date() };
  await userService.linkAuthIdentity(TARGET_USER_ID, identity);
  assert.deepEqual(captured, [TARGET_USER_ID, identity]);
});

test('registerUser translates a MongoDB duplicate-key error into USER_EMAIL_ALREADY_EXISTS', async (t) => {
  t.mock.method(userRepository, 'createUser', async () => {
    const err = new Error('E11000 duplicate key error collection: wecooked.users index: email_1');
    err.code = 11000;
    throw err;
  });

  await assert.rejects(
    () => userService.registerUser({ name: 'Ada', email: 'ada@example.com', password: 'a-good-password' }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 409);
      assert.equal(err.code, 'USER_EMAIL_ALREADY_EXISTS');
      return true;
    }
  );
});

test('registerUser rethrows unrelated repository errors as-is', async (t) => {
  t.mock.method(userRepository, 'createUser', async () => {
    throw new Error('unexpected database failure');
  });

  await assert.rejects(
    () => userService.registerUser({ name: 'Ada', email: 'ada@example.com', password: 'a-good-password' }),
    /unexpected database failure/
  );
});

test('verifyCredentials returns the user when the password matches', async (t) => {
  const passwordHash = await hashPassword('correct-password');
  t.mock.method(userRepository, 'findByEmailWithPassword', async () => ({
    _id: 'user-1',
    email: 'ada@example.com',
    passwordHash,
    role: 'user',
    status: 'active',
  }));

  const user = await userService.verifyCredentials('ada@example.com', 'correct-password');
  assert.ok(user);
  assert.equal(user.email, 'ada@example.com');
});

test('verifyCredentials returns null for a wrong password', async (t) => {
  const passwordHash = await hashPassword('correct-password');
  t.mock.method(userRepository, 'findByEmailWithPassword', async () => ({
    _id: 'user-1',
    email: 'ada@example.com',
    passwordHash,
    role: 'user',
    status: 'active',
  }));

  const user = await userService.verifyCredentials('ada@example.com', 'wrong-password');
  assert.equal(user, null);
});

test('verifyCredentials returns null for an unknown email (same result shape as wrong password)', async (t) => {
  t.mock.method(userRepository, 'findByEmailWithPassword', async () => null);

  const user = await userService.verifyCredentials('nobody@example.com', 'whatever');
  assert.equal(user, null);
});

test('verifyCredentials returns null (never throws) for a provider-only user with no passwordHash', async (t) => {
  // Google-only signups never get a passwordHash (see createSocialUser) —
  // the field is simply absent, not an empty string. A previous bug here
  // called bcrypt.compare(password, undefined), which throws
  // "Illegal arguments: string, undefined" and surfaced as a 500.
  t.mock.method(userRepository, 'findByEmailWithPassword', async () => ({
    _id: 'user-1',
    email: 'google-only@example.com',
    passwordHash: undefined,
    role: 'user',
    status: 'active',
    authIdentities: [{ provider: 'google', subject: 'sub-1', linkedAt: new Date() }],
  }));

  const user = await userService.verifyCredentials('google-only@example.com', 'whatever');
  assert.equal(user, null);
});

test('verifyCredentials returns null for a user whose passwordHash is an empty/blank string', async (t) => {
  t.mock.method(userRepository, 'findByEmailWithPassword', async () => ({
    _id: 'user-1',
    email: 'blank-hash@example.com',
    passwordHash: '   ',
    role: 'user',
    status: 'active',
  }));

  const user = await userService.verifyCredentials('blank-hash@example.com', 'whatever');
  assert.equal(user, null);
});

test('verifyCredentials never rejects/throws for any credential combination (no internal error leaks)', async (t) => {
  const passwordHash = await hashPassword('correct-password');
  const cases = [
    { label: 'unknown email', mockUser: null, password: 'whatever' },
    { label: 'wrong password', mockUser: { passwordHash }, password: 'wrong-password' },
    { label: 'provider-only user', mockUser: { passwordHash: undefined }, password: 'whatever' },
    { label: 'suspended user, correct password', mockUser: { passwordHash, status: 'suspended' }, password: 'correct-password' },
  ];

  for (const { mockUser, password } of cases) {
    t.mock.method(userRepository, 'findByEmailWithPassword', async () =>
      mockUser
        ? {
            _id: 'user-1',
            email: 'target@example.com',
            role: 'user',
            status: 'active',
            ...mockUser,
          }
        : null
    );
    await assert.doesNotReject(() => userService.verifyCredentials('target@example.com', password));
  }
});

test('getUserById delegates to the repository', async (t) => {
  t.mock.method(userRepository, 'findById', async (id) => ({ _id: id }));
  const user = await userService.getUserById('user-1');
  assert.equal(user._id, 'user-1');
});

// ---------------------------------------------------------------------------
// listUsers
// ---------------------------------------------------------------------------

test('listUsers builds the filter field-by-field and regex-escapes the search', async (t) => {
  let captured;
  t.mock.method(userRepository, 'findMany', async (args) => {
    captured = args;
    return [fakeUser()];
  });
  t.mock.method(userRepository, 'countByFilter', async () => 1);

  const result = await userService.listUsers({
    search: 'a.b+c',
    role: 'admin',
    status: 'active',
    sort: 'nameAsc',
    page: 2,
    limit: 20,
  });

  assert.deepEqual(captured.filter.role, 'admin');
  assert.deepEqual(captured.filter.status, 'active');
  assert.equal(captured.filter.$or.length, 2);
  // Metacharacters are escaped — the source is a literal-substring pattern.
  assert.equal(captured.filter.$or[0].name.source, 'a\\.b\\+c');
  assert.equal(captured.filter.$or[0].name.flags.includes('i'), true);
  assert.deepEqual(captured.sort, { name: 1, _id: 1 });
  assert.equal(captured.skip, 20); // (page 2 - 1) * limit 20
  assert.equal(captured.limit, 20);
  assert.equal(result.total, 1);
  assert.equal(result.items.length, 1);
});

test('listUsers omits role/status/$or from the filter when not supplied', async (t) => {
  let captured;
  t.mock.method(userRepository, 'findMany', async (args) => {
    captured = args;
    return [];
  });
  t.mock.method(userRepository, 'countByFilter', async () => 0);

  await userService.listUsers({ sort: 'newest', page: 1, limit: 20 });

  assert.deepEqual(captured.filter, {});
  assert.deepEqual(captured.sort, { createdAt: -1, _id: -1 });
  assert.equal(captured.skip, 0);
});

// ---------------------------------------------------------------------------
// adminUpdateUser — target resolution & self-protection
// ---------------------------------------------------------------------------

test('updateOwnProfile passes the exact caller id to the repository and returns its result', async (t) => {
  let capturedId;
  const doc = fakeUser({ _id: SELF_ID, name: 'Updated' });
  t.mock.method(userRepository, 'updateById', async (id) => {
    capturedId = id;
    return doc;
  });

  const result = await userService.updateOwnProfile({ userId: SELF_ID, patch: { name: 'Updated' } });

  assert.equal(capturedId, SELF_ID);
  assert.equal(result, doc);
});

test('updateOwnProfile name-only patch sets ONLY name in $set', async (t) => {
  let capturedUpdate;
  t.mock.method(userRepository, 'updateById', async (id, update) => {
    capturedUpdate = update;
    return fakeUser({ _id: id });
  });

  await userService.updateOwnProfile({ userId: SELF_ID, patch: { name: 'Solo' } });

  assert.deepEqual(capturedUpdate, { $set: { name: 'Solo' } });
});

test('updateOwnProfile allergies-only patch sets ONLY preferences.allergies (dot path, siblings untouched)', async (t) => {
  let capturedUpdate;
  t.mock.method(userRepository, 'updateById', async (id, update) => {
    capturedUpdate = update;
    return fakeUser({ _id: id });
  });

  await userService.updateOwnProfile({
    userId: SELF_ID,
    patch: { preferences: { allergies: ['Peanuts'] } },
  });

  assert.deepEqual(capturedUpdate, { $set: { 'preferences.allergies': ['Peanuts'] } });
  assert.equal('preferences' in capturedUpdate.$set, false);
  assert.equal('preferences.dietaryPreferences' in capturedUpdate.$set, false);
  assert.equal('preferences.notifications.enabled' in capturedUpdate.$set, false);
});

test('updateOwnProfile dietaryPreferences-only patch sets ONLY preferences.dietaryPreferences', async (t) => {
  let capturedUpdate;
  t.mock.method(userRepository, 'updateById', async (id, update) => {
    capturedUpdate = update;
    return fakeUser({ _id: id });
  });

  await userService.updateOwnProfile({
    userId: SELF_ID,
    patch: { preferences: { dietaryPreferences: ['Vegan', 'Vegan'] } },
  });

  assert.deepEqual(capturedUpdate, {
    $set: { 'preferences.dietaryPreferences': ['Vegan', 'Vegan'] },
  });
});

test('updateOwnProfile legacy enabled patch keeps canonical push mirror equal', async (t) => {
  let capturedUpdate;
  t.mock.method(userRepository, 'updateById', async (id, update) => {
    capturedUpdate = update;
    return fakeUser({ _id: id });
  });

  await userService.updateOwnProfile({
    userId: SELF_ID,
    patch: { preferences: { notifications: { enabled: false } } },
  });

  assert.deepEqual(capturedUpdate, { $set: {
    'preferences.notifications.push': false,
    'preferences.notifications.enabled': false,
  } });
});

test('updateOwnProfile passes an empty allergies array through as [] (clear)', async (t) => {
  let capturedUpdate;
  t.mock.method(userRepository, 'updateById', async (id, update) => {
    capturedUpdate = update;
    return fakeUser({ _id: id });
  });

  await userService.updateOwnProfile({
    userId: SELF_ID,
    patch: { preferences: { allergies: [] } },
  });

  assert.deepEqual(capturedUpdate, { $set: { 'preferences.allergies': [] } });
});

test('updateOwnProfile combined patch emits every supplied dot-path and nothing else', async (t) => {
  let capturedUpdate;
  t.mock.method(userRepository, 'updateById', async (id, update) => {
    capturedUpdate = update;
    return fakeUser({ _id: id });
  });

  await userService.updateOwnProfile({
    userId: SELF_ID,
    patch: {
      name: 'Full',
      preferences: {
        dietaryPreferences: ['Halal'],
        allergies: ['Soy'],
        notifications: { enabled: true },
      },
    },
  });

  assert.deepEqual(capturedUpdate, {
    $set: {
      name: 'Full',
      'preferences.dietaryPreferences': ['Halal'],
      'preferences.allergies': ['Soy'],
      'preferences.notifications.enabled': true,
      'preferences.notifications.push': true,
    },
  });
});

test('updateOwnProfile canonical notification patch updates only supplied leaves plus push mirror', async (t) => {
  let capturedUpdate;
  t.mock.method(userRepository, 'updateById', async (_id, update) => {
    capturedUpdate = update;
    return { _id: SELF_ID };
  });
  await userService.updateOwnProfile({
    userId: SELF_ID,
    patch: { preferences: { notifications: { push: false, digest: true } } },
  });
  assert.deepEqual(capturedUpdate, { $set: {
    'preferences.notifications.push': false,
    'preferences.notifications.enabled': false,
    'preferences.notifications.digest': true,
  } });
});

test('updateOwnProfile maps bio and cooking level as explicit leaves', async (t) => {
  let update;
  t.mock.method(userRepository, 'updateById', async (id, value) => { update = value; return { _id: id }; });
  await userService.updateOwnProfile({ userId: 'u1', patch: { bio: 'Cook', cookingLevel: 'advanced' } });
  assert.deepEqual(update, { $set: { bio: 'Cook', cookingLevel: 'advanced' } });
});

test('updateOwnProfile keeps duplicate preference entries (no dedupe at the service layer)', async (t) => {
  let capturedUpdate;
  t.mock.method(userRepository, 'updateById', async (id, update) => {
    capturedUpdate = update;
    return fakeUser({ _id: id });
  });

  await userService.updateOwnProfile({
    userId: SELF_ID,
    patch: { preferences: { dietaryPreferences: ['Vegan', 'Vegan', 'vegan'] } },
  });

  assert.deepEqual(capturedUpdate.$set['preferences.dietaryPreferences'], ['Vegan', 'Vegan', 'vegan']);
});

test('updateOwnProfile throws 401 AUTH_SESSION_INVALID when the user no longer exists', async (t) => {
  t.mock.method(userRepository, 'updateById', async () => null);

  await assert.rejects(
    () => userService.updateOwnProfile({ userId: SELF_ID, patch: { name: 'Ghost' } }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 401);
      assert.equal(err.code, 'AUTH_SESSION_INVALID');
      return true;
    }
  );
});

test('updateOwnProfile propagates an unexpected repository error unchanged', async (t) => {
  t.mock.method(userRepository, 'updateById', async () => {
    throw new Error('db exploded');
  });

  await assert.rejects(
    () => userService.updateOwnProfile({ userId: SELF_ID, patch: { name: 'x' } }),
    /db exploded/
  );
});

test('updateOwnProfile never calls the session service', async (t) => {
  const revoke = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 0);
  t.mock.method(userRepository, 'updateById', async (id) => fakeUser({ _id: id }));

  await userService.updateOwnProfile({
    userId: SELF_ID,
    patch: { name: 'Quiet', preferences: { notifications: { enabled: false } } },
  });

  assert.equal(revoke.mock.callCount(), 0);
});

// ---------------------------------------------------------------------------
// changePassword  (self-service, POST /api/v1/auth/change-password)
// ---------------------------------------------------------------------------

const PW_USER_ID = '507f1f77bcf86cd799439088';

async function fakePasswordUser(currentPassword, overrides = {}) {
  return {
    _id: PW_USER_ID,
    email: 'admin@example.com',
    role: 'admin',
    status: 'active',
    passwordHash: await hashPassword(currentPassword),
    ...overrides,
  };
}

test('changePassword: happy path — loads by authenticated id, verifies current, persists a bcrypt hash of the new password', async (t) => {
  let lookupId;
  t.mock.method(userRepository, 'findByIdWithPassword', async (id) => {
    lookupId = id;
    return fakePasswordUser('current-secret');
  });
  let writeArgs;
  t.mock.method(userRepository, 'replacePasswordById', async (
    id,
    currentPasswordHash,
    sessionGeneration,
    passwordHash
  ) => {
    writeArgs = { id, currentPasswordHash, sessionGeneration, passwordHash };
    return { _id: id, sessionGeneration: sessionGeneration + 1 };
  });

  await userService.changePassword({
    userId: PW_USER_ID,
    currentPassword: 'current-secret',
    newPassword: 'brand-new-secret',
  });

  assert.equal(lookupId, PW_USER_ID);
  assert.equal(writeArgs.id, PW_USER_ID);
  assert.equal(writeArgs.sessionGeneration, 0);
  // Repository receives a bcrypt hash, never the plaintext.
  assert.notEqual(writeArgs.passwordHash, 'brand-new-secret');
  assert.match(writeArgs.passwordHash, /^\$2[aby]\$/);
  assert.equal(await comparePassword('brand-new-secret', writeArgs.passwordHash), true);
});

test('changePassword: a local-plus-social user remains eligible because the hash exists', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () =>
    fakePasswordUser('current-secret', {
      authIdentities: [{ provider: 'google', subject: 'stable-subject' }],
    })
  );
  const write = t.mock.method(userRepository, 'replacePasswordById', async () => ({
    _id: PW_USER_ID,
    sessionGeneration: 1,
  }));

  await userService.changePassword({
    userId: PW_USER_ID,
    currentPassword: 'current-secret',
    newPassword: 'brand-new-secret',
  });

  assert.equal(write.mock.callCount(), 1);
});

test('changePassword: the repository write receives exactly (id, passwordHash) and no plaintext field', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => fakePasswordUser('current-secret'));
  let allArgs;
  t.mock.method(userRepository, 'replacePasswordById', async (...args) => {
    allArgs = args;
    return { _id: PW_USER_ID, sessionGeneration: 1 };
  });

  await userService.changePassword({
    userId: PW_USER_ID,
    currentPassword: 'current-secret',
    newPassword: 'brand-new-secret',
  });

  assert.equal(allArgs.length, 4);
  assert.equal(allArgs[0], PW_USER_ID);
  assert.equal(typeof allArgs[1], 'string');
  assert.equal(allArgs[2], 0);
  assert.equal(typeof allArgs[3], 'string');
  assert.equal(allArgs.includes('brand-new-secret'), false);
  assert.equal(allArgs.includes('current-secret'), false);
});

test('changePassword: wrong current password → 400 AUTH_CURRENT_PASSWORD_INVALID, nothing persisted', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => fakePasswordUser('current-secret'));
  let written = false;
  t.mock.method(userRepository, 'replacePasswordById', async () => {
    written = true;
    return { matchedCount: 1 };
  });

  await assert.rejects(
    () =>
      userService.changePassword({
        userId: PW_USER_ID,
        currentPassword: 'not-the-current-password',
        newPassword: 'brand-new-secret',
      }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 400);
      assert.equal(err.code, 'AUTH_CURRENT_PASSWORD_INVALID');
      return true;
    }
  );
  assert.equal(written, false);
});

test('changePassword: new password equal to current → 400 NEW_PASSWORD_SAME_AS_CURRENT, nothing persisted', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => fakePasswordUser('current-secret'));
  let written = false;
  t.mock.method(userRepository, 'replacePasswordById', async () => {
    written = true;
    return { matchedCount: 1 };
  });

  await assert.rejects(
    () =>
      userService.changePassword({
        userId: PW_USER_ID,
        currentPassword: 'current-secret',
        newPassword: 'current-secret',
      }),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.equal(err.code, 'NEW_PASSWORD_SAME_AS_CURRENT');
      return true;
    }
  );
  assert.equal(written, false);
});

test('changePassword: user no longer exists → 401 AUTH_SESSION_INVALID', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => null);

  await assert.rejects(
    () =>
      userService.changePassword({
        userId: PW_USER_ID,
        currentPassword: 'current-secret',
        newPassword: 'brand-new-secret',
      }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 401);
      assert.equal(err.code, 'AUTH_SESSION_INVALID');
      return true;
    }
  );
});

test('changePassword: social-only account without a hash → 400 AUTH_PASSWORD_CHANGE_UNAVAILABLE', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => ({
    _id: PW_USER_ID,
    email: 'admin@example.com',
    role: 'admin',
    status: 'active',
    authIdentities: [{ provider: 'google', subject: 'stable-subject' }],
    passwordHash: undefined,
  }));

  await assert.rejects(
    () =>
      userService.changePassword({
        userId: PW_USER_ID,
        currentPassword: 'whatever',
        newPassword: 'brand-new-secret',
      }),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.equal(err.code, 'AUTH_PASSWORD_CHANGE_UNAVAILABLE');
      return true;
    }
  );
});

test('changePassword: account with an empty hash → 400 AUTH_PASSWORD_CHANGE_UNAVAILABLE', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => ({
    _id: PW_USER_ID,
    authIdentities: [],
    passwordHash: '   ',
  }));

  await assert.rejects(
    () =>
      userService.changePassword({
        userId: PW_USER_ID,
        currentPassword: 'whatever',
        newPassword: 'brand-new-secret',
      }),
    (err) => {
      assert.equal(err.code, 'AUTH_PASSWORD_CHANGE_UNAVAILABLE');
      return true;
    }
  );
});

test('changePassword: replacePasswordById matches no document (deleted mid-request) → 401 AUTH_SESSION_INVALID', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => fakePasswordUser('current-secret'));
  t.mock.method(userRepository, 'replacePasswordById', async () => null);

  await assert.rejects(
    () =>
      userService.changePassword({
        userId: PW_USER_ID,
        currentPassword: 'current-secret',
        newPassword: 'brand-new-secret',
      }),
    (err) => {
      assert.equal(err.statusCode, 401);
      assert.equal(err.code, 'AUTH_SESSION_INVALID');
      return true;
    }
  );
});

test('changePassword: an unexpected repository persistence error propagates unchanged', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => fakePasswordUser('current-secret'));
  t.mock.method(userRepository, 'replacePasswordById', async () => {
    throw new Error('db exploded');
  });

  await assert.rejects(
    () =>
      userService.changePassword({
        userId: PW_USER_ID,
        currentPassword: 'current-secret',
        newPassword: 'brand-new-secret',
      }),
    /db exploded/
  );
});

test('changePassword returns only the committed generation needed for bounded cleanup', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => fakePasswordUser('current-secret'));
  t.mock.method(userRepository, 'replacePasswordById', async () => ({
    _id: PW_USER_ID,
    sessionGeneration: 1,
  }));

  const result = await userService.changePassword({
    userId: PW_USER_ID,
    currentPassword: 'current-secret',
    newPassword: 'brand-new-secret',
  });

  assert.deepEqual(result, { sessionGeneration: 1 });
});

test('changePassword: does not revoke sessions itself (AuthService orchestrates that)', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () => fakePasswordUser('current-secret'));
  t.mock.method(userRepository, 'replacePasswordById', async () => ({
    _id: PW_USER_ID,
    sessionGeneration: 1,
  }));
  const revoke = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 0);

  await userService.changePassword({
    userId: PW_USER_ID,
    currentPassword: 'current-secret',
    newPassword: 'brand-new-secret',
  });

  assert.equal(revoke.mock.callCount(), 0);
});

test('preparePasswordReset stores a digest only for an eligible normalized local account', async (t) => {
  const user = await fakePasswordUser('current-secret', { email: 'ada@example.com' });
  let lookupEmail;
  let stored;
  t.mock.method(userRepository, 'findByEmailWithPassword', async (email) => {
    lookupEmail = email;
    return user;
  });
  t.mock.method(
    userRepository,
    'setPasswordResetTokenForEligibleUser',
    async (userId, tokenHash, expiresAt) => {
      stored = { userId, tokenHash, expiresAt };
      return { matchedCount: 1 };
    }
  );
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

  const result = await userService.preparePasswordReset({
    email: '  ADA@EXAMPLE.COM ',
    tokenHash: 'stored-digest',
    expiresAt,
  });

  assert.equal(lookupEmail, 'ada@example.com');
  assert.deepEqual(stored, { userId: PW_USER_ID, tokenHash: 'stored-digest', expiresAt });
  assert.deepEqual(result, { userId: PW_USER_ID, email: 'ada@example.com' });
});

test('preparePasswordReset returns the same null result for nonexistent, suspended, and social-only accounts', async (t) => {
  const candidates = [
    null,
    await fakePasswordUser('current-secret', { status: 'suspended' }),
    {
      ...(await fakePasswordUser('current-secret')),
      authIdentities: [{ provider: 'google', subject: 'stable-subject' }],
      passwordHash: undefined,
    },
  ];
  let index = 0;
  t.mock.method(userRepository, 'findByEmailWithPassword', async () => candidates[index++]);
  const store = t.mock.method(
    userRepository,
    'setPasswordResetTokenForEligibleUser',
    async () => ({ matchedCount: 1 })
  );

  for (const ignored of candidates) {
    void ignored;
    const result = await userService.preparePasswordReset({
      email: 'ada@example.com',
      tokenHash: 'digest',
      expiresAt: new Date(),
    });
    assert.equal(result, null);
  }
  assert.equal(store.mock.callCount(), 0);
});

test('preparePasswordReset treats an empty hash as generically ineligible', async (t) => {
  t.mock.method(userRepository, 'findByEmailWithPassword', async () => ({
    _id: PW_USER_ID,
    email: 'ada@example.com',
    status: 'active',
    authIdentities: [{ provider: 'google', subject: 'stable-subject' }],
    passwordHash: '   ',
  }));
  const store = t.mock.method(
    userRepository,
    'setPasswordResetTokenForEligibleUser',
    async () => ({ matchedCount: 1 })
  );

  const result = await userService.preparePasswordReset({
    email: 'ada@example.com',
    tokenHash: 'digest',
    expiresAt: new Date(),
  });

  assert.equal(result, null);
  assert.equal(store.mock.callCount(), 0);
});

test('preparePasswordReset keeps local-plus-social users eligible when a hash exists', async (t) => {
  const user = await fakePasswordUser('current-secret', {
    email: 'ada@example.com',
    authIdentities: [{ provider: 'google', subject: 'stable-subject' }],
  });
  t.mock.method(userRepository, 'findByEmailWithPassword', async () => user);
  const store = t.mock.method(
    userRepository,
    'setPasswordResetTokenForEligibleUser',
    async () => ({ matchedCount: 1 })
  );

  const result = await userService.preparePasswordReset({
    email: 'ada@example.com',
    tokenHash: 'digest',
    expiresAt: new Date(),
  });

  assert.deepEqual(result, { userId: PW_USER_ID, email: 'ada@example.com' });
  assert.equal(store.mock.callCount(), 1);
});

test('resetPasswordWithToken persists only a bcrypt hash and returns the matched user id', async (t) => {
  let captured;
  t.mock.method(userRepository, 'resetPasswordByTokenHash', async (args) => {
    captured = args;
    return { _id: PW_USER_ID, sessionGeneration: 4 };
  });
  const rawToken = 'A'.repeat(43);

  const result = await userService.resetPasswordWithToken({
    rawToken,
    newPassword: 'brand-new-secret',
  });

  assert.equal(captured.tokenHash, hashPasswordResetToken(rawToken));
  assert.notEqual(captured.passwordHash, 'brand-new-secret');
  assert.equal(await comparePassword('brand-new-secret', captured.passwordHash), true);
  assert.ok(captured.now instanceof Date);
  assert.deepEqual(result, { userId: PW_USER_ID, sessionGeneration: 4 });
});

test('resetPasswordWithToken gives one safe error when the atomic token match loses', async (t) => {
  t.mock.method(userRepository, 'resetPasswordByTokenHash', async () => null);

  await assert.rejects(
    () =>
      userService.resetPasswordWithToken({
        rawToken: 'B'.repeat(43),
        newPassword: 'brand-new-secret',
      }),
    (error) => {
      assert.equal(error.statusCode, 400);
      assert.equal(error.code, 'AUTH_PASSWORD_RESET_TOKEN_INVALID');
      return true;
    }
  );
});

test('startEmailVerification writes the token/expiry for the given user id', async (t) => {
  let captured;
  t.mock.method(userRepository, 'setEmailVerificationTokenForUser', async (id, tokenHash, expiresAt) => {
    captured = { id, tokenHash, expiresAt };
    return { matchedCount: 1 };
  });
  const expiresAt = new Date(Date.now() + 1440 * 60 * 1000);

  await userService.startEmailVerification({
    userId: PW_USER_ID,
    tokenHash: 'stored-digest',
    expiresAt,
  });

  assert.deepEqual(captured, { id: PW_USER_ID, tokenHash: 'stored-digest', expiresAt });
});

test('prepareEmailVerification stores a digest only for an eligible unverified local account', async (t) => {
  const user = await fakePasswordUser('current-secret', {
    email: 'ada@example.com',
    emailVerified: false,
  });
  let lookupEmail;
  let stored;
  t.mock.method(userRepository, 'findByEmailWithPassword', async (email) => {
    lookupEmail = email;
    return user;
  });
  t.mock.method(
    userRepository,
    'setEmailVerificationTokenForUser',
    async (userId, tokenHash, expiresAt) => {
      stored = { userId, tokenHash, expiresAt };
      return { matchedCount: 1 };
    }
  );
  const expiresAt = new Date(Date.now() + 1440 * 60 * 1000);

  const result = await userService.prepareEmailVerification({
    email: '  ADA@EXAMPLE.COM ',
    tokenHash: 'stored-digest',
    expiresAt,
  });

  assert.equal(lookupEmail, 'ada@example.com');
  assert.deepEqual(stored, { userId: PW_USER_ID, tokenHash: 'stored-digest', expiresAt });
  assert.deepEqual(result, { userId: PW_USER_ID, email: 'ada@example.com' });
});

test('prepareEmailVerification returns the same null result for nonexistent, suspended, already-verified, and provider-only accounts', async (t) => {
  const candidates = [
    null,
    await fakePasswordUser('current-secret', { status: 'suspended', emailVerified: false }),
    await fakePasswordUser('current-secret', { emailVerified: true }),
    {
      ...(await fakePasswordUser('current-secret', { emailVerified: false })),
      authIdentities: [{ provider: 'google', subject: 'stable-subject' }],
      passwordHash: undefined,
    },
  ];
  let index = 0;
  t.mock.method(userRepository, 'findByEmailWithPassword', async () => candidates[index++]);
  const store = t.mock.method(
    userRepository,
    'setEmailVerificationTokenForUser',
    async () => ({ matchedCount: 1 })
  );

  for (const ignored of candidates) {
    void ignored;
    const result = await userService.prepareEmailVerification({
      email: 'ada@example.com',
      tokenHash: 'digest',
      expiresAt: new Date(),
    });
    assert.equal(result, null);
  }
  assert.equal(store.mock.callCount(), 0);
});

test('verifyEmailWithToken hashes the raw token and returns the matched user id', async (t) => {
  let captured;
  t.mock.method(userRepository, 'verifyEmailByTokenHash', async (args) => {
    captured = args;
    return { _id: PW_USER_ID };
  });
  const rawToken = 'A'.repeat(43);

  const result = await userService.verifyEmailWithToken({ rawToken });

  assert.equal(captured.tokenHash, hashEmailVerificationToken(rawToken));
  assert.ok(captured.now instanceof Date);
  assert.deepEqual(result, { userId: PW_USER_ID });
});

test('verifyEmailWithToken gives one safe error when the atomic token match loses', async (t) => {
  t.mock.method(userRepository, 'verifyEmailByTokenHash', async () => null);

  await assert.rejects(
    () => userService.verifyEmailWithToken({ rawToken: 'B'.repeat(43) }),
    (error) => {
      assert.equal(error.statusCode, 400);
      assert.equal(error.code, 'AUTH_EMAIL_VERIFICATION_TOKEN_INVALID');
      return true;
    }
  );
});

test('email-change duplicate at commit invalidates only the exact losing pending generation', async (t) => {
  const rawToken = 'A'.repeat(43);
  const tokenHash = hashEmailChangeToken(rawToken);
  t.mock.method(userRepository, 'findPendingEmailChangeByTokenHash', async () => fakeUser({
    pendingEmail: 'winner@example.com',
    pendingEmailChangeExpiresAt: new Date(Date.now() + 60_000),
  }));
  t.mock.method(userRepository, 'verifyPendingEmailChange', async () => {
    const error = new Error('duplicate');
    error.code = 11000;
    throw error;
  });
  let invalidated;
  t.mock.method(userRepository, 'invalidatePendingEmailChange', async (args) => { invalidated = args; });

  await assert.rejects(
    () => userService.verifyEmailChangeWithToken(rawToken),
    { code: 'USER_EMAIL_ALREADY_EXISTS', statusCode: 409 }
  );
  assert.deepEqual(invalidated, { userId: TARGET_USER_ID, tokenHash });
});

test('replaced, expired, malformed, and replayed email-change credentials collapse to one error', async (t) => {
  t.mock.method(userRepository, 'findPendingEmailChangeByTokenHash', async () => null);
  await assert.rejects(
    () => userService.verifyEmailChangeWithToken('B'.repeat(43)),
    { code: 'AUTH_EMAIL_CHANGE_TOKEN_INVALID', statusCode: 400 }
  );
});

test('malformed email-change credentials fail before hashing or repository access', async (t) => {
  const lookup = t.mock.method(userRepository, 'findPendingEmailChangeByTokenHash', async () => null);
  for (const rawToken of [undefined, null, 42, '', 'short', 'A'.repeat(42), `${'A'.repeat(42)}!`]) {
    await assert.rejects(
      () => userService.verifyEmailChangeWithToken(rawToken),
      { code: 'AUTH_EMAIL_CHANGE_TOKEN_INVALID', statusCode: 400 }
    );
  }
  assert.equal(lookup.mock.callCount(), 0);
});

test('email-change verification returns the exact generation advanced by the atomic write', async (t) => {
  const rawToken = 'C'.repeat(43);
  t.mock.method(userRepository, 'findPendingEmailChangeByTokenHash', async () => fakeUser({
    email: 'old@example.com',
    pendingEmail: 'new@example.com',
    pendingEmailChangeExpiresAt: new Date('2100-01-01T00:00:00.000Z'),
  }));
  let captured;
  t.mock.method(userRepository, 'verifyPendingEmailChange', async (args) => {
    captured = args;
    return fakeUser({ email: 'new@example.com', sessionGeneration: 6 });
  });

  const changed = await userService.verifyEmailChangeWithToken(rawToken);
  assert.ok(captured.now instanceof Date);
  assert.equal(changed.sessionGeneration, 6);
  assert.equal(changed.previousEmail, 'old@example.com');
  assert.equal(changed.email, 'new@example.com');
});

test('email-change cancellation reports a winner only when the conditional clear changes pending state', async (t) => {
  t.mock.method(userRepository, 'clearPendingEmailChange', async (userId) => {
    assert.equal(userId, 'user-1');
    return { _id: userId, pendingEmail: 'next@example.com' };
  });
  assert.equal(await userService.cancelEmailChange('user-1'), true);
});

test('email-change cancellation no-op emits no winner and still accepts an active account', async (t) => {
  t.mock.method(userRepository, 'clearPendingEmailChange', async () => null);
  t.mock.method(userRepository, 'findById', async () => fakeUser());
  assert.equal(await userService.cancelEmailChange('user-1'), false);
});

test('email-change cancellation distinguishes a lost account from a no-op', async (t) => {
  t.mock.method(userRepository, 'clearPendingEmailChange', async () => null);
  t.mock.method(userRepository, 'findById', async () => null);
  await assert.rejects(() => userService.cancelEmailChange('user-1'), {
    code: 'AUTH_SESSION_INVALID',
    statusCode: 401,
  });
});

test('password reactivation is an exact state-and-generation CAS with no timestamp authority', async (t) => {
  const deactivatedAt = new Date('2026-10-08T01:00:00.000Z');
  let captured;
  t.mock.method(userRepository, 'reactivatePasswordLoginIfCurrent', async (args) => {
    captured = args;
    return fakeUser({ deactivatedAt: undefined, sessionGeneration: 5 });
  });

  const user = await userService.completePasswordLogin({
    userId: TARGET_USER_ID,
    passwordHash: 'hash',
    email: 'target@example.com',
    deactivatedAt,
    sessionGeneration: 4,
  });

  assert.deepEqual(captured, {
    id: TARGET_USER_ID,
    passwordHash: 'hash',
    email: 'target@example.com',
    deactivatedAt,
    sessionGeneration: 4,
  });
  assert.equal(user.sessionGeneration, 5);
});

test('Google reactivation forwards the same exact generation fence as password login', async (t) => {
  const deactivatedAt = new Date('2026-10-08T01:00:00.000Z');
  let captured;
  t.mock.method(userRepository, 'completeSocialLogin', async (args) => {
    captured = args;
    return fakeUser({ deactivatedAt: undefined, sessionGeneration: 5 });
  });

  const user = await userService.completeSocialLogin({
    userId: TARGET_USER_ID,
    email: 'target@example.com',
    deactivatedAt,
    sessionGeneration: 4,
    provider: 'google',
    subject: 'stable-subject',
  });

  assert.deepEqual(captured, {
    id: TARGET_USER_ID,
    email: 'target@example.com',
    deactivatedAt,
    sessionGeneration: 4,
    provider: 'google',
    subject: 'stable-subject',
  });
  assert.equal(user.sessionGeneration, 5);
});
test('deactivation returns the exact generation from the winning write', async (t) => {
  let captured;
  const passwordHash = await hashPassword('Correct-Pass1!');
  t.mock.method(userRepository, 'findByIdWithPassword', async () => fakeUser({ passwordHash }));
  t.mock.method(userRepository, 'deactivateIfActive', async (args) => {
    captured = args;
    return fakeUser({ sessionGeneration: 9 });
  });
  const result = await userService.deactivate({
    userId: TARGET_USER_ID,
    currentPassword: 'Correct-Pass1!',
  });
  assert.deepEqual(captured, { userId: TARGET_USER_ID });
  assert.deepEqual(result, { userId: TARGET_USER_ID, sessionGeneration: 9 });
});

test('deactivation refuses a missing or wrong password for a local-password account', async (t) => {
  const passwordHash = await hashPassword('Correct-Pass1!');
  t.mock.method(userRepository, 'findByIdWithPassword', async () => fakeUser({ passwordHash }));
  const deactivateIfActive = t.mock.method(userRepository, 'deactivateIfActive', async () => {
    throw new Error('must not deactivate');
  });
  for (const currentPassword of [undefined, '', 'Wrong-Pass1!']) {
    await assert.rejects(
      userService.deactivate({ userId: TARGET_USER_ID, currentPassword }),
      (error) => error.statusCode === 400 && error.code === 'AUTH_CURRENT_PASSWORD_INVALID'
    );
  }
  assert.equal(deactivateIfActive.mock.callCount(), 0);
});

test('deactivation of an account with no local password (Google-only) needs no password', async (t) => {
  t.mock.method(userRepository, 'findByIdWithPassword', async () =>
    fakeUser({ passwordHash: undefined })
  );
  t.mock.method(userRepository, 'deactivateIfActive', async () => fakeUser({ sessionGeneration: 3 }));
  const result = await userService.deactivate({ userId: TARGET_USER_ID });
  assert.deepEqual(result, { userId: TARGET_USER_ID, sessionGeneration: 3 });
});

function adminStatus(status, targetUserId = TARGET_USER_ID) {
  return userService.adminUpdateUser({ actingUserId: ACTING_ADMIN_ID,
    actingSessionId: ACTING_SESSION_ID, targetUserId, patch: { status } });
}

// Keep the installed driver's real start/abort/commit/withTransaction code.
// Replace only command execution and business repositories: no connection or
// physical MongoDB behavior is claimed by these regression fixtures.
function installedTransaction(t, onCommit, onAbort = () => {}) {
  const client = new installedDriver.MongoClient('mongodb://127.0.0.1:27017/audit_unit_no_connection');
  t.mock.method(client, 'connect', async () => assert.fail('No network access is allowed.'));
  const session = client.startSession();
  t.after(async () => { await session.endSession(); await client.close(); });
  const starts = t.mock.method(session, 'startTransaction');
  const commits = t.mock.method(session, 'commitTransaction');
  const aborts = t.mock.method(session, 'abortTransaction');
  const ends = t.mock.method(session, 'endSession');
  const execute = t.mock.method(driverExecution, 'executeOperation', async (owner, operation) => {
    assert.equal(owner, client);
    assert.equal(operation.session, session);
    if (operation.command.commitTransaction === 1) {
      assert.equal(operation.command.writeConcern.w, 'majority');
      return onCommit();
    }
    assert.equal(operation.command.abortTransaction, 1);
    onAbort();
    return { ok: 1 };
  });
  mongoose.startSession.mock.mockImplementation(async () => session);
  userRepository.findPrivilegedActor.mock.mockImplementation(async (userId, sessionId, capability, transaction) => {
    assert.deepEqual([userId, sessionId, capability], [ACTING_ADMIN_ID, ACTING_SESSION_ID, 'users.manage']);
    assert.equal(transaction, session);
    // The mocked authority read stands in for the first transaction command.
    session.transaction.transition('TRANSACTION_IN_PROGRESS');
    return fakeUser({ _id: ACTING_ADMIN_ID, role: 'admin' });
  });
  return { session, starts, commits, aborts, ends, execute };
}

function driverCommitError(label) {
  const error = new installedDriver.MongoServerError({ message: 'private commit failure' });
  error.addErrorLabel(label);
  return error;
}

for (const fault of ['unlabelled selection failure', 'transient failure after unknown',
  'internal retry loses label', 'confirmed retry']) {
  test(`installed driver: ${fault} preserves the original commit outcome without replay`, async (t) => {
    let commands = 0;
    let stagedStatus = 'active';
    let committedStatus = 'active';
    let committedAudit;
    let stagedAudit;
    const selection = new installedDriver.MongoServerSelectionError('private unavailable primary', {});
    const native = installedTransaction(t, () => {
      commands += 1;
      if (commands === 1) {
        // Model acceptance with a lost acknowledgment. The client cannot infer
        // this fixture's committed state from a subsequent failed commit retry.
        committedStatus = stagedStatus;
        committedAudit = stagedAudit;
        throw driverCommitError(fault === 'internal retry loses label'
          ? 'RetryableWriteError' : 'UnknownTransactionCommitResult');
      }
      if (fault === 'confirmed retry') return { ok: 1 };
      if (fault === 'transient failure after unknown') throw driverCommitError('TransientTransactionError');
      throw selection;
    });
    const build = t.mock.method(auditService, 'buildV2');
    const reads = t.mock.method(userRepository, 'findById', async () => fakeUser());
    const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async (...args) => {
      assert.equal(args[4], native.session);
      stagedStatus = 'suspended';
      return fakeUser({ status: stagedStatus, sessionGeneration: 1 });
    });
    auditLogRepository.create.mock.mockImplementation(async (row, session) => {
      assert.equal(session, native.session);
      stagedAudit = row;
      return row;
    });
    const lookup = t.mock.method(auditLogRepository, 'findMany', async () => assert.fail('No reconciliation guess.'));
    const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => {
      assert.equal(fault, 'confirmed retry');
      assert.equal(commands, 2);
    });
    const logged = t.mock.method(console, 'error', () => {});
    if (fault === 'confirmed retry') {
      assert.equal((await adminStatus('suspended')).status, 'suspended');
      assert.equal(cleanup.mock.callCount(), 1);
      assert.equal(logged.mock.callCount(), 0);
    } else {
      await assert.rejects(() => adminStatus('suspended'), {
        statusCode: 503, code: 'AUDIT_TXN_INDETERMINATE',
        message: 'Audit transaction outcome is indeterminate.',
      });
      assert.equal(cleanup.mock.callCount(), 0);
      assert.equal(logged.mock.callCount(), 1);
      const signal = JSON.parse(logged.mock.calls[0].arguments[0]);
      assert.deepEqual(Object.keys(signal).sort(), ['code', 'count', 'operation', 'timeBucket']);
      assert.equal(signal.code, 'AUDIT_TXN_UNKNOWN');
      assert.equal(signal.operation, 'ADMIN_USER_STATUS');
      assert.equal(/private|507f1f77|rollback|success/i.test(JSON.stringify(signal)), false);
    }
    assert.equal(commands, 2);
    assert.equal(native.commits.mock.callCount(), fault === 'internal retry loses label' ? 1 : 2);
    assert.equal(native.starts.mock.callCount(), 1);
    assert.equal(native.aborts.mock.callCount(), 0);
    assert.equal(native.ends.mock.callCount(), 1);
    assert.equal(native.session.commitTransaction, native.commits);
    assert.equal(native.session.startTransaction, native.starts);
    assert.equal(mongoose.startSession.mock.callCount(), 1);
    assert.equal(userRepository.findPrivilegedActor.mock.callCount(), 1);
    assert.equal(reads.mock.callCount(), 2);
    assert.equal(write.mock.callCount(), 1);
    assert.equal(auditLogRepository.create.mock.callCount(), 1);
    assert.equal(build.mock.callCount(), 1);
    assert.equal(lookup.mock.callCount(), 0);
    assert.equal(committedStatus, 'suspended');
    assert.equal(committedAudit, stagedAudit);
    assert.equal(auditService.verifyV2(committedAudit), true);
    assert.deepEqual(selection.errorLabels, []);
  });
}

test('installed driver still retries a proven-aborted transient commit with the same signed row', async (t) => {
  let commands = 0;
  const native = installedTransaction(t, () => {
    if (++commands === 1) throw driverCommitError('TransientTransactionError');
    return { ok: 1 };
  });
  const build = t.mock.method(auditService, 'buildV2');
  t.mock.method(userRepository, 'findById', async () => fakeUser());
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () =>
    fakeUser({ status: 'suspended', sessionGeneration: 1 }));
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => {
    assert.equal(commands, 2);
  });
  const logged = t.mock.method(console, 'error', () => {});
  await adminStatus('suspended');
  assert.equal(native.starts.mock.callCount(), 2);
  assert.equal(native.commits.mock.callCount(), 2);
  assert.equal(write.mock.callCount(), 2);
  const calls = auditLogRepository.create.mock.calls;
  assert.equal(calls.length, 2);
  assert.equal(calls[0].arguments[0], calls[1].arguments[0]);
  assert.equal(build.mock.callCount(), 1);
  assert.equal(cleanup.mock.callCount(), 1);
  assert.equal(logged.mock.callCount(), 0);
});

test('installed driver aborts an unexpected domain failure before the redacted 503 and signal', async (t) => {
  let stagedStatus = 'active';
  let aborted = false;
  const native = installedTransaction(t, () => assert.fail('No commit after domain failure.'), () => {
    stagedStatus = 'active';
    aborted = true;
  });
  t.mock.method(userRepository, 'findById', async () => fakeUser());
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () => {
    stagedStatus = 'suspended';
    throw Error('private domain failure with credentials');
  });
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 0);
  const logged = t.mock.method(console, 'error', () => {});
  await assert.rejects(() => adminStatus('suspended'), {
    statusCode: 503, code: 'AUDIT_WRITE_UNAVAILABLE', message: 'Audit transaction is unavailable.',
  });
  assert.equal(aborted, true);
  assert.equal(stagedStatus, 'active');
  assert.equal(native.starts.mock.callCount(), 1);
  assert.equal(native.aborts.mock.callCount(), 1);
  assert.equal(native.commits.mock.callCount(), 0);
  assert.equal(write.mock.callCount(), 1);
  assert.equal(auditLogRepository.create.mock.callCount(), 0);
  assert.equal(cleanup.mock.callCount(), 0);
  assert.equal(logged.mock.callCount(), 1);
  const signal = JSON.parse(logged.mock.calls[0].arguments[0]);
  assert.deepEqual(Object.keys(signal).sort(), ['code', 'count', 'operation', 'timeBucket']);
  assert.equal(signal.code, 'AUDIT_WRITE_FAILED');
  assert.equal(signal.operation, 'ADMIN_USER_STATUS');
  assert.equal(/private|credentials|507f1f77/i.test(JSON.stringify(signal)), false);
});

test('status rejects missing targets and self suspension before a transaction', async (t) => {
  t.mock.method(userRepository, 'findById', async () => null);
  await assert.rejects(() => adminStatus('suspended'), { code: 'USER_NOT_FOUND' });
  userRepository.findById.mock.mockImplementation(async () => fakeUser({ _id: ACTING_ADMIN_ID }));
  await assert.rejects(() => adminStatus('suspended', ACTING_ADMIN_ID),
    { code: 'ADMIN_CANNOT_MODIFY_SELF' });
  assert.equal(mongoose.startSession.mock.callCount(), 0);
});

test('status no-op reads fresh authority but does not write or append', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser({ status: 'active' }));
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () => { throw Error(); });
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 0);
  assert.equal((await adminStatus('active')).status, 'active');
  assert.equal(write.mock.callCount(), 0);
  assert.equal(cleanup.mock.callCount(), 0);
  assert.equal(auditLogRepository.create.mock.callCount(), 0);
  assert.equal(userRepository.findPrivilegedActor.mock.callCount(), 1);
});

test('direct status caller cannot pass a role field into the CAS write', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser({ status: 'active' }));
  let written;
  t.mock.method(userRepository, 'updateStatusIfCurrent', async (...args) => {
    written = args;
    return fakeUser({ status: 'suspended', sessionGeneration: 1 });
  });
  t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 1);
  const result = await userService.adminUpdateUser({ actingUserId: ACTING_ADMIN_ID,
    actingSessionId: ACTING_SESSION_ID, targetUserId: TARGET_USER_ID,
    patch: { role: 'admin', status: 'suspended' } });
  assert.equal(result.status, 'suspended');
  assert.deepEqual(written.slice(0, 4), [TARGET_USER_ID, 'active', 0, 'suspended']);
  assert.equal(JSON.stringify(written).includes('"role"'), false);
});

test('winning suspension commits one signed v2 row in the same session before cleanup', async (t) => {
  const order = [];
  const build = t.mock.method(auditService, 'buildV2');
  t.mock.method(userRepository, 'findById', async () => fakeUser({ status: 'active' }));
  const transaction = { withTransaction: async (fn, options) => {
    assert.deepEqual(options.writeConcern, { w: 'majority' });
    const result = await fn(); order.push('commit'); return result;
  }, endSession: async () => {} };
  mongoose.startSession.mock.mockImplementation(async () => {
    assert.equal(build.mock.callCount(), 1);
    order.push('start'); return transaction;
  });
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async (...args) => {
    order.push('domain'); assert.equal(args[4], transaction);
    return fakeUser({ status: 'suspended', sessionGeneration: 1 });
  });
  auditLogRepository.create.mock.mockImplementation(async (row, session) => {
    order.push('audit'); assert.equal(session, transaction);
    assert.equal(row.schemaVersion, 2);
    assert.equal(row.eventType, 'admin.user.status_changed');
    assert.equal(row.actorSessionId.toString(), ACTING_SESSION_ID);
    assert.deepEqual(row.metadata, { fromStatus: 'active', toStatus: 'suspended' });
    assert.equal(row.integrity.digest.length, 64);
    return row;
  });
  t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async (_, generation) => {
    order.push('cleanup'); assert.equal(generation, 1); return 1;
  });
  assert.equal((await adminStatus('suspended')).status, 'suspended');
  assert.equal(write.mock.callCount(), 1);
  assert.deepEqual(order, ['start', 'domain', 'audit', 'commit', 'cleanup']);
});

test('audit insert failure aborts the status mutation and returns generic 503', async (t) => {
  let status = 'active';
  t.mock.method(userRepository, 'findById', async () => fakeUser({ status }));
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () => {
    status = 'suspended'; return fakeUser({ status });
  });
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => { try { return await fn(); } catch (error) {
      status = 'active'; throw error;
    } }, endSession: async () => {},
  }));
  auditLogRepository.create.mock.mockImplementation(async () => { throw Error('private database error'); });
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 1);
  t.mock.method(console, 'error', () => {});
  await assert.rejects(() => adminStatus('suspended'), (error) =>
    error.statusCode === 503 && error.code === 'AUDIT_WRITE_UNAVAILABLE'
      && !error.message.includes('private'));
  assert.equal(status, 'active');
  assert.equal(write.mock.callCount(), 1);
  assert.equal(cleanup.mock.callCount(), 0);
});

test('audit signing failure rejects before opening a transaction or mutating status', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser({ status: 'active' }));
  t.mock.method(auditService, 'buildV2', () => { throw Error('private key failure'); });
  t.mock.method(console, 'error', () => {});
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () => fakeUser());
  await assert.rejects(() => adminStatus('suspended'),
    { statusCode: 503, code: 'AUDIT_WRITE_UNAVAILABLE' });
  assert.equal(mongoose.startSession.mock.callCount(), 0);
  assert.equal(write.mock.callCount(), 0);
});

test('known commit failure yields generic 503 without reporting success or cleanup', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser({ status: 'active' }));
  t.mock.method(userRepository, 'updateStatusIfCurrent', async () =>
    fakeUser({ status: 'suspended', sessionGeneration: 1 }));
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => { await fn(); throw Error('private commit failure'); },
    endSession: async () => {},
  }));
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 0);
  t.mock.method(console, 'error', () => {});
  await assert.rejects(() => adminStatus('suspended'),
    { statusCode: 503, code: 'AUDIT_WRITE_UNAVAILABLE' });
  assert.equal(auditLogRepository.create.mock.callCount(), 1);
  assert.equal(cleanup.mock.callCount(), 0);
});

test('fresh actor denial prevents a privileged status write', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser());
  userRepository.findPrivilegedActor.mock.mockImplementation(async () => {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  });
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () => fakeUser());
  await assert.rejects(() => adminStatus('suspended'), { code: 'FORBIDDEN' });
  assert.equal(write.mock.callCount(), 0);
  assert.equal(auditLogRepository.create.mock.callCount(), 0);
});

test('unknown commit remains indeterminate and never triggers cleanup or replay', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser());
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () =>
    fakeUser({ status: 'suspended', sessionGeneration: 1 }));
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => { await fn(); throw {
      hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult',
    }; }, endSession: async () => {},
  }));
  t.mock.method(console, 'error', () => {});
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 0);
  await assert.rejects(() => adminStatus('suspended'),
    { code: 'AUDIT_TXN_INDETERMINATE', statusCode: 503 });
  assert.equal(write.mock.callCount(), 1);
  assert.equal(auditLogRepository.create.mock.callCount(), 1);
  assert.equal(cleanup.mock.callCount(), 0);
});

test('known transient status callback retry reuses exactly the same signed row', async (t) => {
  const build = t.mock.method(auditService, 'buildV2');
  let committedStatus = 'active';
  let committedAudit = null;
  let stagedAudit;
  t.mock.method(userRepository, 'findById', async () => fakeUser({ sessionGeneration: 4 }));
  t.mock.method(userRepository, 'updateStatusIfCurrent', async () =>
    fakeUser({ status: 'suspended', sessionGeneration: 5 }));
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => {
    assert.equal(committedStatus, 'suspended');
    assert.ok(committedAudit);
  });
  auditLogRepository.create.mock.mockImplementation(async (row) => { stagedAudit = row; return row; });
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => {
      await fn(); // Driver discards this known-aborted attempt before callback retry.
      stagedAudit = null;
      assert.equal(committedStatus, 'active');
      assert.equal(committedAudit, null);
      const result = await fn();
      committedStatus = result.updated.status;
      committedAudit = stagedAudit;
      return result;
    }, endSession: async () => {},
  }));
  await adminStatus('suspended');
  const calls = auditLogRepository.create.mock.calls;
  assert.equal(calls.length, 2);
  assert.equal(calls[0].arguments[0], calls[1].arguments[0]);
  assert.equal(build.mock.callCount(), 1);
  assert.equal(cleanup.mock.callCount(), 1);
});

test('status event validation fails before any business session', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser());
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () => fakeUser());
  const signal = t.mock.method(auditService, 'signal', () => {});
  await assert.rejects(() => userService.adminUpdateUser({
    actingUserId: 'invalid-object-id', actingSessionId: ACTING_SESSION_ID,
    targetUserId: TARGET_USER_ID, patch: { status: 'suspended' },
  }), { statusCode: 503, code: 'AUDIT_WRITE_UNAVAILABLE' });
  assert.equal(mongoose.startSession.mock.callCount(), 0);
  assert.equal(write.mock.callCount(), 0);
  assert.equal(auditLogRepository.create.mock.callCount(), 0);
  assert.deepEqual(signal.mock.calls.map(call => call.arguments),
    [['AUDIT_WRITE_FAILED', 'ADMIN_USER_STATUS']]);
});

for (const loss of ['revoked session', 'generation mismatch', 'lost capability']) {
  test(`final status fence denies ${loss} before CAS`, async (t) => {
    t.mock.method(userRepository, 'findById', async () => fakeUser());
    const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () => fakeUser());
    const denied = loss === 'lost capability'
      ? { statusCode: 403, code: 'FORBIDDEN' }
      : { statusCode: 401, code: 'AUTH_SESSION_INVALID' };
    const transaction = { withTransaction: async fn => fn(), endSession: async () => {} };
    mongoose.startSession.mock.mockImplementation(async () => transaction);
    userRepository.findPrivilegedActor.mock.mockImplementation(async (...args) => {
      assert.deepEqual(args, [ACTING_ADMIN_ID, ACTING_SESSION_ID, 'users.manage', transaction]);
      throw new AppError('Denied.', denied);
    });
    await assert.rejects(() => adminStatus('suspended'), denied);
    assert.equal(write.mock.callCount(), 0);
    assert.equal(auditLogRepository.create.mock.callCount(), 0);
  });
}

// These are evidence traps, not an operator recovery implementation. Neither an
// absent row nor plausible candidates may drive an automatic decision or replay.
for (const evidence of ['exact row unavailable', 'missing exact ID after crash',
  'multiple time-window candidates', 'mismatched signed row', 'intervening status/generation',
  'absent audit row', 'matching current status']) {
  test(`exhausted unknown commit stays indeterminate with ${evidence}`, async (t) => {
    const reads = t.mock.method(userRepository, 'findById', async () => fakeUser());
    const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () =>
      fakeUser({ status: 'suspended', sessionGeneration: 1 }));
    let signedRow;
    auditLogRepository.create.mock.mockImplementation(async row => { signedRow = row; return row; });
    const lookup = t.mock.method(auditLogRepository, 'findMany', async () => {
      if (evidence === 'exact row unavailable') throw Error('private read failure');
      if (evidence === 'absent audit row') return [];
      if (evidence === 'mismatched signed row') return [{ ...signedRow, targetId: ACTING_ADMIN_ID }];
      return [signedRow, { ...signedRow, _id: new mongoose.Types.ObjectId() }];
    });
    const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 0);
    const logged = t.mock.method(console, 'error', () => {});
    let callbacks = 0;
    let commitAttempts = 0;
    const unknown = Object.assign(new Error('private commit acknowledgment lost'), {
      hasErrorLabel: label => label === 'UnknownTransactionCommitResult',
    });
    const commit = async () => { commitAttempts += 1; throw unknown; };
    mongoose.startSession.mock.mockImplementation(async () => ({
      withTransaction: async fn => {
        callbacks += 1;
        await fn();
        // Simulate driver-only commit retries, without re-running the callback.
        for (let i = 0; i < 2; i += 1) await commit().catch(() => {});
        if (evidence === 'missing exact ID after crash') signedRow = undefined;
        if (evidence === 'intervening status/generation') {
          reads.mock.mockImplementation(async () => fakeUser({ status: 'active', sessionGeneration: 3 }));
        }
        return commit();
      },
      endSession: async () => { throw Error('private session cleanup'); },
    }));
    await assert.rejects(() => adminStatus('suspended'), {
      statusCode: 503, code: 'AUDIT_TXN_INDETERMINATE',
      message: 'Audit transaction outcome is indeterminate.',
    });
    assert.equal(callbacks, 1);
    assert.equal(commitAttempts, 3);
    assert.equal(mongoose.startSession.mock.callCount(), 1);
    assert.equal(write.mock.callCount(), 1);
    assert.equal(auditLogRepository.create.mock.callCount(), 1);
    assert.equal(reads.mock.callCount(), 2); // Initial target and transaction only.
    assert.equal(lookup.mock.callCount(), 0);
    assert.equal(cleanup.mock.callCount(), 0);
    assert.equal(logged.mock.callCount(), 1);
    const signal = JSON.parse(logged.mock.calls[0].arguments[0]);
    assert.deepEqual(Object.keys(signal).sort(), ['code', 'count', 'operation', 'timeBucket']);
    assert.equal(signal.code, 'AUDIT_TXN_UNKNOWN');
    assert.equal(signal.operation, 'ADMIN_USER_STATUS');
    assert.equal(signal.count, 1);
    assert.equal(/private|507f1f77|rollback|success/i.test(JSON.stringify(signal)), false);
  });
}

test('a confirmed driver commit retry permits cleanup without replaying status', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser());
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () =>
    fakeUser({ status: 'suspended', sessionGeneration: 1 }));
  let confirmed = false;
  let commitAttempts = 0;
  const commit = async () => {
    if (++commitAttempts === 1) throw Error('lost acknowledgment');
    confirmed = true;
  };
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async fn => {
      const result = await fn();
      await commit().catch(() => {});
      await commit();
      return result;
    }, endSession: async () => {},
  }));
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => {
    assert.equal(confirmed, true);
  });
  assert.equal((await adminStatus('suspended')).status, 'suspended');
  assert.equal(commitAttempts, 2);
  assert.equal(write.mock.callCount(), 1);
  assert.equal(auditLogRepository.create.mock.callCount(), 1);
  assert.equal(cleanup.mock.callCount(), 1);
});

test('a losing status race does not append or perform cleanup', async (t) => {
  let reads = 0;
  t.mock.method(userRepository, 'findById', async () => fakeUser({
    status: reads++ === 0 ? 'active' : 'suspended', sessionGeneration: 1,
  }));
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () => null);
  assert.equal((await adminStatus('suspended')).status, 'suspended');
  assert.equal(write.mock.callCount(), 0);
  assert.equal(auditLogRepository.create.mock.callCount(), 0);
});

test('status CAS retries only once and never logs a losing write', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser({ status: 'active' }));
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async () => null);
  await assert.rejects(() => adminStatus('suspended'),
    { code: 'USER_STATUS_UPDATE_CONFLICT', statusCode: 409 });
  assert.equal(write.mock.callCount(), 2);
  assert.equal(auditLogRepository.create.mock.callCount(), 0);
});

test('cleanup failure keeps the committed status and appends a separate best-effort event', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser({ status: 'active' }));
  t.mock.method(userRepository, 'updateStatusIfCurrent', async () =>
    fakeUser({ status: 'suspended', sessionGeneration: 1 }));
  t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => { throw Error('private'); });
  assert.equal((await adminStatus('suspended')).status, 'suspended');
  assert.deepEqual(auditLogRepository.create.mock.calls.map((call) => call.arguments[0].eventType),
    ['admin.user.status_changed', 'session.cleanup_failed']);
});

test('simultaneous status requests have one CAS winner and one signed row', async (t) => {
  let status = 'active';
  let reads = 0;
  let release;
  const bothRead = new Promise((resolve) => { release = resolve; });
  t.mock.method(userRepository, 'findById', async () => {
    const observed = status;
    if (++reads <= 2) {
      if (reads === 2) release();
      await bothRead;
    }
    return fakeUser({ status: observed });
  });
  const write = t.mock.method(userRepository, 'updateStatusIfCurrent', async (_, from, __, to) => {
    if (status !== from) return null;
    status = to;
    return fakeUser({ status, sessionGeneration: 1 });
  });
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 1);
  const results = await Promise.all([adminStatus('suspended'), adminStatus('suspended')]);
  assert.equal(results.every((result) => result.status === 'suspended'), true);
  assert.equal(status, 'suspended');
  assert.equal(write.mock.callCount(), 2);
  assert.equal(auditLogRepository.create.mock.callCount(), 1);
  assert.equal(cleanup.mock.callCount(), 1);
});

test('expected public status mutation failure aborts without a success row or cleanup', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser({ status: 'active' }));
  t.mock.method(userRepository, 'updateStatusIfCurrent', async () => {
    throw new AppError('domain failure', { statusCode: 409, code: 'USER_STATUS_UPDATE_CONFLICT' });
  });
  const cleanup = t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async () => 0);
  await assert.rejects(() => adminStatus('suspended'), /domain failure/);
  assert.equal(auditLogRepository.create.mock.callCount(), 0);
  assert.equal(cleanup.mock.callCount(), 0);
});

test('status cleanup is generation bounded after the committed transition', async (t) => {
  t.mock.method(userRepository, 'findById', async () => fakeUser({
    status: 'suspended', sessionGeneration: 4,
  }));
  t.mock.method(userRepository, 'updateStatusIfCurrent', async (_id, from, generation, to) => {
    assert.equal(from, 'suspended');
    assert.equal(generation, 4);
    assert.equal(to, 'active');
    return fakeUser({ status: 'active', sessionGeneration: 5 });
  });
  let resolveCleanup;
  const mayFinish = new Promise((resolve) => { resolveCleanup = resolve; });
  let started;
  const didStart = new Promise((resolve) => { started = resolve; });
  const sessions = [{ generation: 4, revoked: false }];
  t.mock.method(sessionService, 'revokeAllSessionsBeforeGeneration', async (_, generation) => {
    assert.equal(generation, 5);
    started();
    await mayFinish;
    for (const session of sessions) if (session.generation < generation) session.revoked = true;
  });
  const recovery = adminStatus('active');
  await didStart;
  const newer = { generation: 5, revoked: false };
  sessions.push(newer);
  resolveCleanup();
  assert.equal((await recovery).sessionGeneration, 5);
  assert.equal(sessions[0].revoked, true);
  assert.equal(newer.revoked, false);
});

test('caller-owned audit operation revalidates the actor and writes the signed row on the same session without owning it', async (t) => {
  const session = {
    startTransaction: () => assert.fail('Caller transaction must not be started.'),
    commitTransaction: () => assert.fail('Caller transaction must not be committed.'),
    abortTransaction: () => assert.fail('Caller transaction must not be aborted.'),
    endSession: () => assert.fail('Caller session must not be closed.'),
  };
  const signedRow = { _id: 'preallocated-audit-row', schemaVersion: 2, integrity: { digest: 'signed' } };
  const actor = fakeUser({ _id: ACTING_ADMIN_ID, role: 'moderator' });
  const revalidate = t.mock.method(userRepository, 'findPrivilegedActor', async (...args) => {
    assert.deepEqual(args, [ACTING_ADMIN_ID, ACTING_SESSION_ID, 'catalog.write', session]);
    return actor;
  });
  const sign = t.mock.method(auditService, 'buildV2', () => signedRow);
  const insert = t.mock.method(auditLogRepository, 'create', async (row, transaction) => {
    assert.equal(row, signedRow); assert.equal(transaction, session); return row;
  });
  const startSession = t.mock.method(mongoose, 'startSession', async () => assert.fail('Must reuse caller session.'));
  const mutated = await userService.runPrivilegedAuditInSession({
    session, actorUserId: ACTING_ADMIN_ID, actorSessionId: ACTING_SESSION_ID, capability: 'catalog.write',
    event: { eventType: 'catalog.recipe.updated' }, operation: 'CATALOG_RECIPE_WRITE',
    mutate: async (transaction, verifiedActor) => {
      assert.equal(transaction, session); assert.equal(verifiedActor, actor);
      return { winner: true, value: 'committed-with-receipt' };
    },
  });
  assert.equal(mutated.value, 'committed-with-receipt');
  assert.equal(revalidate.mock.callCount(), 1); assert.equal(sign.mock.callCount(), 1);
  assert.equal(insert.mock.callCount(), 1); assert.equal(startSession.mock.callCount(), 0);
});

test('caller-owned audit insertion failure returns unavailable and leaves rollback to the transaction owner', async (t) => {
  const session = { endSession: () => assert.fail('Caller session must remain open.') };
  t.mock.method(userRepository, 'findPrivilegedActor', async () => fakeUser({ _id: ACTING_ADMIN_ID, role: 'moderator' }));
  t.mock.method(auditService, 'buildV2', () => ({ _id: 'signed-row', schemaVersion: 2 }));
  t.mock.method(auditService, 'signal', () => {});
  const insert = t.mock.method(auditLogRepository, 'create', async (_row, transaction) => {
    assert.equal(transaction, session); throw new Error('private storage detail');
  });
  let mutationAttempted = false;
  await assert.rejects(userService.runPrivilegedAuditInSession({
    session, actorUserId: ACTING_ADMIN_ID, actorSessionId: ACTING_SESSION_ID, capability: 'catalog.write',
    event: { eventType: 'catalog.recipe.updated' }, operation: 'CATALOG_RECIPE_WRITE',
    mutate: async () => { mutationAttempted = true; return { winner: true }; },
  }), { code: 'AUDIT_WRITE_UNAVAILABLE', statusCode: 503 });
  assert.equal(mutationAttempted, true);
  assert.equal(insert.mock.callCount(), 1);
});

test('listUsers maps active and deactivated onto the owner-pause marker', async (t) => {
  const filters = [];
  t.mock.method(userRepository, 'findMany', async (args) => { filters.push(args.filter); return []; });
  t.mock.method(userRepository, 'countByFilter', async () => 0);

  await userService.listUsers({ status: 'active', sort: 'newest', page: 1, limit: 20 });
  await userService.listUsers({ status: 'deactivated', sort: 'newest', page: 1, limit: 20 });
  await userService.listUsers({ status: 'suspended', sort: 'newest', page: 1, limit: 20 });

  assert.deepEqual(filters[0], { status: 'active', deactivatedAt: null });
  assert.deepEqual(filters[1], { status: 'active', deactivatedAt: { $ne: null } });
  assert.deepEqual(filters[2], { status: 'suspended' });
});
