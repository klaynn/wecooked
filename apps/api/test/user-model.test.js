const test = require('node:test');
const assert = require('node:assert/strict');

const User = require('../src/modules/users/user.model');
const { toPublicUser, toAdminUserSummary } = require('../src/modules/users/user.serializer');
const { EMAIL_MAX_CHARS } = require('@wecooked/contracts');

test('email is required, trimmed, lowercased, and uniquely indexed', () => {
  const emailPath = User.schema.path('email');
  assert.equal(emailPath.options.required, true);
  assert.equal(emailPath.options.trim, true);
  assert.equal(emailPath.options.lowercase, true);
  assert.equal(emailPath.options.maxlength, EMAIL_MAX_CHARS);
  assert.equal(emailPath.options.unique, true);

  const emailIndex = User.schema.indexes().find(([spec]) => spec.email === 1);
  assert.ok(emailIndex, 'expected a unique index on email');
  assert.equal(emailIndex[1].unique, true);
});

test('email rejects values longer than 254 characters at the model boundary', async () => {
  const user = new User({
    name: 'Ada',
    email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.com`,
    passwordHash: 'hash',
  });
  assert.equal(user.email.length, EMAIL_MAX_CHARS + 1);
  await assert.rejects(() => user.validate(), (error) => {
    assert.ok(error.errors.email);
    return true;
  });
});

test('passwordHash is excluded from the default query projection', () => {
  const path = User.schema.path('passwordHash');
  assert.equal(path.options.select, false);
});

test('password reset credentials are hidden and the digest has a unique sparse index without TTL', () => {
  assert.equal(User.schema.path('passwordResetTokenHash').options.select, false);
  assert.equal(User.schema.path('passwordResetExpiresAt').options.select, false);

  const indexes = User.schema.indexes();
  const digestIndex = indexes.find(([spec]) => spec.passwordResetTokenHash === 1);
  assert.ok(digestIndex);
  assert.equal(digestIndex[1].unique, true);
  assert.equal(digestIndex[1].sparse, true);

  const expiryIndex = indexes.find(([spec]) => spec.passwordResetExpiresAt === 1);
  assert.equal(expiryIndex, undefined, 'reset expiry must never be a TTL index on User');
});

test('email verification credentials are hidden and the digest has a unique sparse index without TTL', () => {
  assert.equal(User.schema.path('emailVerificationTokenHash').options.select, false);
  assert.equal(User.schema.path('emailVerificationExpiresAt').options.select, false);

  const indexes = User.schema.indexes();
  const digestIndex = indexes.find(([spec]) => spec.emailVerificationTokenHash === 1);
  assert.ok(digestIndex);
  assert.equal(digestIndex[1].unique, true);
  assert.equal(digestIndex[1].sparse, true);

  const expiryIndex = indexes.find(([spec]) => spec.emailVerificationExpiresAt === 1);
  assert.equal(expiryIndex, undefined, 'verification expiry must never be a TTL index on User');
});

test('ACCOUNT2 adds lifecycle fields plus a non-negative integer session generation defaulting to zero', async () => {
  assert.ok(User.schema.path('pendingEmail'));
  assert.equal(User.schema.path('pendingEmailChangeTokenHash').options.select, false);
  assert.ok(User.schema.path('pendingEmailChangeExpiresAt'));
  assert.ok(User.schema.path('deactivatedAt'));
  const generationPath = User.schema.path('sessionGeneration');
  assert.equal(generationPath.instance, 'Number');
  assert.equal(generationPath.options.default, 0);
  assert.equal(generationPath.options.min, 0);
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' });
  assert.equal(user.sessionGeneration, 0);
  user.sessionGeneration = 1.5;
  await assert.rejects(() => user.validate());
  const indexes = User.schema.indexes();
  const digestIndex = indexes.find(([spec]) => spec.pendingEmailChangeTokenHash === 1);
  assert.ok(digestIndex);
  assert.equal(digestIndex[1].unique, true);
  assert.equal(digestIndex[1].sparse, true);
  assert.equal(indexes.some(([spec]) => spec.pendingEmail === 1), false);
  assert.equal(indexes.some(([spec]) => spec.pendingEmailChangeExpiresAt === 1), false);
  assert.equal(indexes.some(([spec]) => spec.deactivatedAt === 1), false);
  assert.equal(indexes.some(([spec]) => spec.sessionGeneration === 1), false);
});

test('emailVerified defaults to false on a new user', () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' });
  assert.equal(user.emailVerified, false);
});

test('authProviders is removed and authIdentities defaults to an empty array', () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' });

  assert.equal(User.schema.path('authProviders'), undefined);
  assert.equal(User.AUTH_PROVIDERS, undefined);
  assert.deepEqual(user.authIdentities, []);
});

test('a new user with neither a usable passwordHash nor an authIdentity is rejected', async () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com' });
  await assert.rejects(() => user.validate(), (err) => {
    assert.ok(err.errors.passwordHash, 'expected a passwordHash validation error');
    return true;
  });
});

test('a new user with null authIdentities fails validation without throwing a TypeError', async () => {
  const user = new User({
    name: 'Ada',
    email: 'ada@example.com',
    authIdentities: null,
  });

  await assert.rejects(() => user.validate(), (err) => {
    assert.equal(err.name, 'ValidationError');
    assert.equal(err instanceof TypeError, false);
    assert.ok(err.errors.passwordHash, 'expected the missing authentication method to be rejected');
    return true;
  });
});

test('a local passwordHash-bearing user passes validation', async () => {
  const user = new User({
    name: 'Ada',
    email: 'ada@example.com',
    passwordHash: 'a-bcrypt-hash',
  });
  await assert.doesNotReject(() => user.validate());
});

test('a social-only user may omit passwordHash and no password is synthesized', async () => {
  const user = new User({
    name: 'Ada',
    email: 'ada@example.com',
    authIdentities: [{ provider: 'google', subject: 'google-subject' }],
  });

  await assert.doesNotReject(() => user.validate());
  assert.equal(user.passwordHash, undefined);
  assert.equal(user.authIdentities[0].linkedAt instanceof Date, true);
});

test('a whitespace-only passwordHash is not a usable local capability', async () => {
  const user = new User({
    name: 'Ada',
    email: 'ada@example.com',
    passwordHash: '   ',
  });

  await assert.rejects(() => user.validate(), (err) => {
    assert.ok(err.errors.passwordHash);
    return true;
  });
});

test('auth identity provider is restricted to google, apple, and facebook', async () => {
  for (const provider of ['local', 'github']) {
    const user = new User({
      name: 'Ada',
      email: `${provider}@example.com`,
      authIdentities: [{ provider, subject: 'subject' }],
    });
    await assert.rejects(() => user.validate(), (err) => {
      assert.ok(err.errors['authIdentities.0.provider']);
      return true;
    });
  }
});

test('auth identity subject is required, trimmed, nonempty, and capped at 255 characters', async () => {
  for (const subject of [undefined, '', '   ', 'x'.repeat(256)]) {
    const user = new User({
      name: 'Ada',
      email: 'ada@example.com',
      authIdentities: [{ provider: 'google', subject }],
    });
    await assert.rejects(() => user.validate());
  }

  const valid = new User({
    name: 'Ada',
    email: 'ada@example.com',
    authIdentities: [{ provider: 'google', subject: '  stable-subject  ' }],
  });
  await valid.validate();
  assert.equal(valid.authIdentities[0].subject, 'stable-subject');
});

test('one User cannot contain the same provider twice, even with different subjects', async () => {
  for (const subjects of [
    ['same', 'same'],
    ['first', 'second'],
  ]) {
    const user = new User({
      name: 'Ada',
      email: 'ada@example.com',
      authIdentities: subjects.map((subject) => ({ provider: 'google', subject })),
    });
    await assert.rejects(() => user.validate(), (err) => {
      assert.ok(err.errors.authIdentities);
      return true;
    });
  }
});

test('one User may contain identities from different providers', async () => {
  const user = new User({
    name: 'Ada',
    email: 'ada@example.com',
    authIdentities: [
      { provider: 'google', subject: 'google-subject' },
      { provider: 'apple', subject: 'apple-subject' },
    ],
  });
  await assert.doesNotReject(() => user.validate());
});

test('the User schema does not declare the migration-owned auth identity index', () => {
  const indexes = User.schema.indexes();
  const namedIdentityIndex = indexes.find(
    ([, options]) => options.name === 'uniq_auth_identity_provider_subject'
  );
  const compoundIdentityIndex = indexes.find(([spec]) => {
    return spec['authIdentities.provider'] === 1 && spec['authIdentities.subject'] === 1;
  });

  assert.equal(namedIdentityIndex, undefined);
  assert.equal(compoundIdentityIndex, undefined);
});

test('a hydrated legacy local user is not invalid merely because passwordHash was not selected', async () => {
  const user = User.hydrate({
    _id: new User()._id,
    name: 'Ada',
    email: 'ada@example.com',
    authProviders: ['local'],
  });

  assert.equal(user.isNew, false);
  await assert.doesNotReject(() => user.validate());
});

test('role defaults to "user" — public registration can never self-assign admin', () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' });
  assert.equal(user.role, 'user');
});

test('role accepts user, moderator, and admin while rejecting unknown roles', async () => {
  assert.deepEqual(User.ROLES, ['user', 'moderator', 'admin']);

  for (const role of User.ROLES) {
    const user = new User({
      name: 'Ada',
      email: `${role}@example.com`,
      passwordHash: 'hash',
      role,
    });
    await assert.doesNotReject(() => user.validate());
  }

  const invalid = new User({
    name: 'Ada',
    email: 'unknown@example.com',
    passwordHash: 'hash',
    role: 'superadmin',
  });
  await assert.rejects(() => invalid.validate(), (err) => {
    assert.ok(err.errors.role);
    return true;
  });
});

test('status defaults to "active"', () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' });
  assert.equal(user.status, 'active');
});

test('preferences default to the exact canonical notification controls and legacy mirror', () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' });
  assert.deepEqual(user.preferences.dietaryPreferences, []);
  assert.deepEqual(user.preferences.allergies, []);
  assert.deepEqual(user.preferences.notifications.toObject(), {
    enabled: true,
    push: true,
    email: true,
    suggestions: true,
    digest: false,
    reminders: true,
  });
});

test('owner serializer emits full canonical notification preferences while admin summary omits them', () => {
  const user = new User({
    name: 'Ada', email: 'ada@example.com', passwordHash: 'hash',
    preferences: { notifications: { enabled: false, push: false, email: false, suggestions: true, digest: true, reminders: false } },
  });
  assert.deepEqual(toPublicUser(user).preferences.notifications, {
    enabled: false, push: false, email: false, suggestions: true, digest: true, reminders: false,
  });
  assert.equal('preferences' in toAdminUserSummary(user), false);
});

test('owner serializer exposes pending email status without leaking ACCOUNT2 digest or deactivation state', () => {
  const expiresAt = new Date('2026-10-09T00:00:00.000Z');
  const user = new User({
    name: 'Ada', email: 'ada@example.com', passwordHash: 'hash',
    pendingEmail: 'new@example.com', pendingEmailChangeTokenHash: 'secret-digest',
    pendingEmailChangeExpiresAt: expiresAt, deactivatedAt: new Date(),
  });
  const owner = toPublicUser(user);
  assert.deepEqual(owner.pendingEmailChange, { email: 'new@example.com', expiresAt });
  assert.equal('pendingEmailChangeTokenHash' in owner, false);
  assert.equal('deactivatedAt' in owner, false);
  assert.equal('sessionGeneration' in owner, false);
  const admin = toAdminUserSummary(user);
  assert.equal('pendingEmailChange' in admin, false);
  assert.equal('deactivatedAt' in admin, false);
  assert.equal('sessionGeneration' in admin, false);
});

test('profile fields have frozen defaults and reject partial or insecure avatar state', async () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' });
  assert.equal(user.bio, '');
  assert.equal(user.cookingLevel, 'beginner');
  assert.equal(user.avatar, null);
  assert.equal(user.avatarRevision, 0);
  user.avatarRevision = 1.5;
  await assert.rejects(() => user.validate());
  for (const avatar of [
    { url: 'https://cdn/a.webp' },
    { assetId: 'a' },
    { url: 'http://cdn/a.webp', assetId: 'a' },
  ]) {
    const invalid = new User({ name: 'Ada', email: 'invalid@example.com', passwordHash: 'hash', avatar });
    await assert.rejects(() => invalid.validate());
  }
});

test('owner serializer exposes only derived profile fields while admin summary omits them', () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash', bio: 'Cook', cookingLevel: 'advanced', avatar: { url: 'https://cdn/a.webp', assetId: 'secret' }, avatarRevision: 7 });
  const owner = toPublicUser(user);
  assert.equal(owner.avatarUrl, 'https://cdn/a.webp');
  assert.equal(owner.bio, 'Cook');
  assert.equal(owner.cookingLevel, 'advanced');
  assert.equal('avatar' in owner, false);
  assert.equal('assetId' in owner, false);
  assert.equal('avatarRevision' in owner, false);
  const admin = toAdminUserSummary(user);
  assert.equal('avatarUrl' in admin, false);
  assert.equal('bio' in admin, false);
  assert.equal('cookingLevel' in admin, false);
});

test('emailVerified defaults to false', () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' });
  assert.equal(user.emailVerified, false);
});

test('toPublicUser exposes id and hides passwordHash/_id/__v', () => {
  const user = new User({
    name: 'Ada',
    email: 'ada@example.com',
    passwordHash: 'super-secret-hash',
    authIdentities: [{ provider: 'google', subject: 'private-subject' }],
  });
  const publicUser = toPublicUser(user);

  assert.equal(publicUser.id, String(user._id));
  assert.equal(publicUser.name, 'Ada');
  assert.equal(publicUser.email, 'ada@example.com');
  assert.equal('passwordHash' in publicUser, false);
  assert.equal('_id' in publicUser, false);
  assert.equal('__v' in publicUser, false);
  assert.equal(JSON.stringify(publicUser).includes('super-secret-hash'), false);
});

test('toPublicUser exposes linked provider and linkedAt but never the subject', () => {
  const linkedAt = new Date('2026-09-04T10:00:00.000Z');
  const user = new User({
    name: 'Ada',
    email: 'ada@example.com',
    passwordHash: 'hash',
    authIdentities: [{ provider: 'google', subject: 'private-subject', linkedAt }],
  });

  const publicUser = toPublicUser(user);

  assert.equal(publicUser.authIdentities.length, 1);
  assert.deepEqual(Object.keys(publicUser.authIdentities[0]).sort(), ['linkedAt', 'provider']);
  assert.equal(publicUser.authIdentities[0].provider, 'google');
  assert.deepEqual(publicUser.authIdentities[0].linkedAt, linkedAt);
  assert.equal('subject' in publicUser.authIdentities[0], false);
  assert.equal(JSON.stringify(publicUser).includes('private-subject'), false);
});

test('toPublicUser reports no linked identities for a password-only account', () => {
  const user = new User({ name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' });
  assert.deepEqual(toPublicUser(user).authIdentities, []);
  // A caller may pass a lean/partial document that has no identity array.
  assert.deepEqual(toPublicUser({ _id: 'u1' }).authIdentities, []);
});

test('toAdminUserSummary still omits identity data entirely', () => {
  const user = new User({
    name: 'Ada',
    email: 'ada@example.com',
    passwordHash: 'hash',
    authIdentities: [{ provider: 'google', subject: 'private-subject' }],
  });
  const summary = toAdminUserSummary(user);

  assert.equal('authIdentities' in summary, false);
  assert.equal(JSON.stringify(summary).includes('private-subject'), false);
});

test('admin serializer reports one account state without exposing the deactivation timestamp', () => {
  const base = { name: 'Ada', email: 'ada@example.com', passwordHash: 'hash' };
  assert.equal(toAdminUserSummary(new User(base)).accountState, 'active');
  assert.equal(toAdminUserSummary(new User({ ...base, deactivatedAt: new Date() })).accountState, 'deactivated');
  assert.equal(toAdminUserSummary(new User({ ...base, status: 'suspended', deactivatedAt: new Date() })).accountState, 'suspended');
});
