process.env.NODE_ENV = 'test';
process.env.PORT = '4091';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');

const { createApp } = require('../src/app');
const userRepository = require('../src/modules/users/user.repository');
const sessionRepository = require('../src/modules/sessions/session.repository');
const applicationRepository = require('../src/modules/moderator-applications/moderator-application.repository');
const service = require('../src/modules/moderator-applications/moderator-application.service');
const auditLogRepository = require('../src/modules/audit/audit-log.repository');
const { signAccessToken } = require('../src/shared/security/access-token');
const {
  moderatorApplyIpRateLimiter,
  moderatorApplyUserRateLimiter,
  MODERATOR_APPLY_RATE_LIMITS,
} = require('../src/middleware/rate-limiter');

const app = createApp();
const USER_ID = '507f1f77bcf86cd799439101';
const MODERATOR_ID = '507f1f77bcf86cd799439102';
const ADMIN_ID = '507f1f77bcf86cd799439103';
const SESSION_ID = '507f1f77bcf86cd799439104';
const APPLICATION_ID = '507f1f77bcf86cd799439105';
const HASH = '$2b$10$private-private-private-private-private';

// The apply budgets are real in-memory counters shared by every request in this
// process, so each test starts from a clean slate.
async function resetApplyLimiters() {
  await moderatorApplyIpRateLimiter.resetKey('127.0.0.1');
  for (const id of [USER_ID, MODERATOR_ID, ADMIN_ID]) {
    await moderatorApplyUserRateLimiter.resetKey(id);
  }
}

test.beforeEach(async (t) => {
  await resetApplyLimiters();
  t.mock.method(auditLogRepository, 'create', async (event) => event);
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (fn) => fn(), endSession: async () => {},
  }));
  t.mock.method(userRepository, 'findPrivilegedActor', async () => userDoc({
    id: ADMIN_ID, role: 'admin',
  }));
});

function userDoc({ id = USER_ID, role = 'user', status = 'active', emailVerified = false, password = true } = {}) {
  return {
    _id: id,
    name: 'Applicant',
    email: 'applicant@example.com',
    role,
    status,
    emailVerified,
    ...(password ? { passwordHash: HASH } : {}),
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  };
}

function applicationDoc({ status = 'pending', reason = null, user = USER_ID, reviewedAt, statement } = {}) {
  return {
    _id: APPLICATION_ID,
    userId: user,
    ...(statement ? {
      statement,
      guidelinesAcceptedAt: new Date('2026-02-01T00:00:00Z'),
      guidelinesVersion: '2026-10-v1',
    } : {}),
    status,
    reviewedAt: reviewedAt ?? (status === 'pending' ? null : new Date('2026-02-02T00:00:00Z')),
    reviewedBy: status === 'pending' ? null : ADMIN_ID,
    rejectionReason: reason,
    createdAt: new Date('2026-02-01T00:00:00Z'),
    updatedAt: new Date('2026-02-02T00:00:00Z'),
    passwordHash: 'must-never-leak',
  };
}

const VALID_BODY = Object.freeze({
  statement: 'I have cooked Filipino home food for ten years and keep a small recipe notebook.',
  guidelinesAccepted: true,
});

function tokenFor(user, claimedRole = user.role) {
  return signAccessToken({ userId: String(user._id), role: claimedRole, sessionId: SESSION_ID });
}

function mockAuth(t, caller) {
  t.mock.method(sessionRepository, 'findActiveById', async () => ({
    _id: SESSION_ID,
    userId: String(caller._id),
  }));
  t.mock.method(userRepository, 'findById', async () => caller);
}

test('apply requires authentication', async () => {
  const response = await request(app).post('/api/v1/staff/moderator-applications').send({});
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'AUTH_TOKEN_MISSING');
});

test('an active local user can apply while unverified without changing authority', async (t) => {
  const caller = userDoc();
  mockAuth(t, caller);
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => caller);
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () => null);
  t.mock.method(applicationRepository, 'createPending', async (userId) => {
    assert.equal(userId, USER_ID);
    return applicationDoc();
  });

  const response = await request(app)
    .post('/api/v1/staff/moderator-applications')
    .set('Authorization', `Bearer ${tokenFor(caller)}`)
    .send(VALID_BODY);

  assert.equal(response.status, 201);
  assert.equal(response.body.data.application.status, 'pending');
  assert.equal(caller.role, 'user');
  assert.equal(caller.emailVerified, false);
  assert.equal(JSON.stringify(response.body).includes(HASH), false);
});

test('apply strictly rejects all client-owned identity and decision fields', async (t) => {
  const caller = userDoc();
  mockAuth(t, caller);
  for (const body of [
    { userId: ADMIN_ID },
    { role: 'moderator' },
    { status: 'approved' },
    { reviewedBy: ADMIN_ID },
    { reviewedAt: new Date().toISOString() },
    { rejectionReason: 'client controlled' },
  ]) {
    await resetApplyLimiters();
    const response = await request(app)
      .post('/api/v1/staff/moderator-applications')
      .set('Authorization', `Bearer ${tokenFor(caller)}`)
      .send({ ...VALID_BODY, ...body });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
});

test('provider-only users cannot apply and create no application', async (t) => {
  const caller = userDoc({ password: false });
  mockAuth(t, caller);
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => caller);
  let created = false;
  t.mock.method(applicationRepository, 'createPending', async () => {
    created = true;
  });
  const response = await request(app)
    .post('/api/v1/staff/moderator-applications')
    .set('Authorization', `Bearer ${tokenFor(caller)}`)
    .send(VALID_BODY);
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'MODERATOR_APPLICATION_PASSWORD_REQUIRED');
  assert.equal(created, false);
});

test('moderators and admins cannot apply', async (t) => {
  let caller = userDoc({ role: 'moderator' });
  t.mock.method(sessionRepository, 'findActiveById', async () => ({
    _id: SESSION_ID,
    userId: String(caller._id),
  }));
  t.mock.method(userRepository, 'findById', async () => caller);
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => caller);
  for (const role of ['moderator', 'admin']) {
    caller = userDoc({ role });
    const response = await request(app)
      .post('/api/v1/staff/moderator-applications')
      .set('Authorization', `Bearer ${tokenFor(caller)}`)
      .send(VALID_BODY);
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'MODERATOR_APPLICATION_NOT_ELIGIBLE');
  }
});

test('duplicate-key apply races become a stable conflict without Mongo details', async (t) => {
  const caller = userDoc();
  mockAuth(t, caller);
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => caller);
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () => null);
  t.mock.method(applicationRepository, 'createPending', async () => {
    throw Object.assign(new Error('E11000 uniq_pending_moderator_application_per_user'), { code: 11000 });
  });
  const response = await request(app)
    .post('/api/v1/staff/moderator-applications')
    .set('Authorization', `Bearer ${tokenFor(caller)}`)
    .send(VALID_BODY);
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'MODERATOR_APPLICATION_ALREADY_PENDING');
  assert.equal(JSON.stringify(response.body).includes('E11000'), false);
  assert.equal(JSON.stringify(response.body).includes('uniq_pending'), false);
});

test('recent rejection returns the stable cooldown envelope without internal data', async (t) => {
  const caller = userDoc({ emailVerified: true });
  mockAuth(t, caller);
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => caller);
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () =>
    applicationDoc({
      status: 'rejected',
      reason: 'Internal review reason',
      reviewedAt: new Date(Date.now() - 60 * 60 * 1000),
    })
  );
  let created = false;
  t.mock.method(applicationRepository, 'createPending', async () => {
    created = true;
  });

  const response = await request(app)
    .post('/api/v1/staff/moderator-applications')
    .set('Authorization', `Bearer ${tokenFor(caller)}`)
    .send(VALID_BODY);

  assert.equal(response.status, 429);
  assert.deepEqual(response.body, {
    success: false,
    error: {
      code: 'MODERATOR_APPLICATION_REAPPLY_COOLDOWN',
      message: 'You can apply again after the reapplication cooldown ends.',
    },
  });
  assert.equal(created, false);
  const raw = JSON.stringify(response.body);
  assert.equal(raw.includes('Internal review reason'), false);
  assert.equal(raw.includes('passwordHash'), false);
  assert.equal(raw.includes('reviewedBy'), false);
});

for (const { label, reviewedAt } of [
  { label: 'missing (null) reviewedAt', reviewedAt: null },
  { label: 'invalid reviewedAt', reviewedAt: new Date('not-a-real-date') },
]) {
  test(`rejected history with ${label} returns a controlled data-integrity 409, never a bare 500`, async (t) => {
    const caller = userDoc({ emailVerified: true });
    mockAuth(t, caller);
    t.mock.method(userRepository, 'findModeratorApplicantById', async () => caller);
    t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
    t.mock.method(applicationRepository, 'findLatestByUserId', async () => ({
      ...applicationDoc({ status: 'rejected', reason: 'Internal review reason' }),
      reviewedAt,
    }));
    let created = false;
    t.mock.method(applicationRepository, 'createPending', async () => {
      created = true;
    });
    t.mock.method(console, 'error', () => {});

    const response = await request(app)
      .post('/api/v1/staff/moderator-applications')
      .set('Authorization', `Bearer ${tokenFor(caller)}`)
      .send(VALID_BODY);

    assert.equal(response.status, 409);
    assert.deepEqual(response.body, {
      success: false,
      error: {
        code: 'MODERATOR_APPLICATION_HISTORY_INVALID',
        message:
          "We can't process another Moderator application right now. Please try again later or contact an administrator.",
      },
    });
    assert.equal(created, false);
    const raw = JSON.stringify(response.body);
    assert.equal(raw.includes('Internal review reason'), false);
    assert.equal(raw.includes('passwordHash'), false);
    assert.equal(raw.includes('reviewedBy'), false);
    assert.equal(raw.includes(USER_ID), false);
  });
}

test('/staff/me resolves consumer, verify_email, pending, rejected, moderator, and admin', async (t) => {
  const cases = [
    { role: 'user', verified: false, pending: null, rejected: null, mode: 'consumer' },
    { role: 'user', verified: false, pending: applicationDoc(), rejected: null, mode: 'verify_email' },
    { role: 'user', verified: true, pending: applicationDoc(), rejected: null, mode: 'pending' },
    { role: 'user', verified: true, pending: null, rejected: applicationDoc({ status: 'rejected', reason: 'Needs experience' }), mode: 'rejected' },
    { role: 'moderator', verified: true, pending: null, rejected: null, mode: 'moderator' },
    { role: 'admin', verified: true, pending: null, rejected: null, mode: 'admin' },
  ];

  let item = cases[0];
  let caller = userDoc();
  t.mock.method(sessionRepository, 'findActiveById', async () => ({
    _id: SESSION_ID,
    userId: String(caller._id),
  }));
  t.mock.method(userRepository, 'findById', async () => caller);
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => item.pending);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () => item.rejected);
  t.mock.method(userRepository, 'isMfaEnabled', async () => false);

  for (const current of cases) {
    item = current;
    caller = userDoc({ role: item.role, emailVerified: item.verified });
    const response = await request(app)
      .get('/api/v1/staff/me')
      .set('Authorization', `Bearer ${tokenFor(caller)}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.data.mode, item.mode);
    assert.equal(response.headers['cache-control'], 'no-store');
    if (item.mode === 'rejected') {
      assert.equal(response.body.data.application.rejectionReason, 'Needs experience');
      assert.equal('reviewedBy' in response.body.data.application, false);
    }
  }
});

test('historical approval never grants staff mode to a current user', async (t) => {
  const caller = userDoc({ role: 'user', emailVerified: true });
  mockAuth(t, caller);
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () =>
    applicationDoc({ status: 'approved' })
  );
  const response = await request(app)
    .get('/api/v1/staff/me')
    .set('Authorization', `Bearer ${tokenFor(caller, 'moderator')}`);
  assert.equal(response.body.data.mode, 'consumer');
});

test('only admin staff.manage can list applications, with safe pagination and serialization', async (t) => {
  let caller = userDoc({ role: 'user' });
  t.mock.method(sessionRepository, 'findActiveById', async () => ({
    _id: SESSION_ID,
    userId: String(caller._id),
  }));
  t.mock.method(userRepository, 'findById', async () => caller);
  for (const role of ['user', 'moderator']) {
    caller = userDoc({ role });
    const denied = await request(app)
      .get('/api/v1/staff/moderator-applications')
      .set('Authorization', `Bearer ${tokenFor(caller)}`);
    assert.equal(denied.status, 403);
  }

  const admin = userDoc({ id: ADMIN_ID, role: 'admin', emailVerified: true });
  const applicant = userDoc({ emailVerified: true });
  caller = admin;
  t.mock.method(applicationRepository, 'findManyForAdmin', async (options) => {
    assert.deepEqual(options, { status: 'rejected', skip: 5, limit: 5 });
    return [applicationDoc({
      status: 'rejected', reason: 'No', user: applicant,
      statement: 'I cook every day and want to keep the catalog accurate.',
    })];
  });
  t.mock.method(applicationRepository, 'findDecidedHistoryForUsers', async (userIds, excludeIds) => {
    assert.deepEqual(userIds.map(String), [USER_ID]);
    assert.deepEqual(excludeIds.map(String), [APPLICATION_ID]);
    return [{
      _id: '507f1f77bcf86cd799439999', userId: USER_ID, status: 'rejected',
      createdAt: new Date('2026-01-01T00:00:00Z'), reviewedAt: new Date('2026-01-02T00:00:00Z'),
      rejectionReason: 'Too little detail',
    }];
  });
  t.mock.method(applicationRepository, 'countByStatus', async () => 6);
  const response = await request(app)
    .get('/api/v1/staff/moderator-applications?status=rejected&page=2&limit=5')
    .set('Authorization', `Bearer ${tokenFor(admin)}`);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data.pagination, { page: 2, limit: 5, total: 6, totalPages: 2 });
  const [listed] = response.body.data.applications;
  assert.equal(listed.statement, 'I cook every day and want to keep the catalog accurate.');
  assert.equal(listed.guidelinesVersion, '2026-10-v1');
  assert.equal(listed.applicant.createdAt, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(listed.history.map((entry) => [entry.status, entry.rejectionReason]), [['rejected', 'Too little detail']]);
  const raw = JSON.stringify(response.body);
  assert.equal(raw.includes('passwordHash'), false);
  assert.equal(raw.includes(HASH), false);
});

test('list validates status, bounds, and unknown query keys', async (t) => {
  const admin = userDoc({ id: ADMIN_ID, role: 'admin' });
  mockAuth(t, admin);
  for (const query of ['status=draft', 'page=0', 'limit=101', 'role=admin']) {
    const response = await request(app)
      .get(`/api/v1/staff/moderator-applications?${query}`)
      .set('Authorization', `Bearer ${tokenFor(admin)}`);
    assert.equal(response.status, 400);
  }
});

test('admin approval returns the promoted user after one signed transactional row', async (t) => {
  const admin = userDoc({ id: ADMIN_ID, role: 'admin' });
  mockAuth(t, admin);
  t.mock.method(applicationRepository, 'findById', async () => applicationDoc());
  t.mock.method(userRepository, 'findModeratorApplicantById', async () =>
    userDoc({ emailVerified: true }));
  t.mock.method(applicationRepository, 'approvePending', async (_id, decision) =>
    ({ ...applicationDoc(), status: 'approved', ...decision }));
  t.mock.method(userRepository, 'promoteEligibleUserToModerator', async () =>
    userDoc({ role: 'moderator', emailVerified: true }));
  const response = await request(app)
    .post(`/api/v1/staff/moderator-applications/${APPLICATION_ID}/approve`)
    .set('Authorization', `Bearer ${tokenFor(admin)}`).send({});
  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.role, 'moderator');
  const row = auditLogRepository.create.mock.calls[0].arguments[0];
  assert.equal(row.schemaVersion, 2);
  assert.equal(row.eventType, 'admin.staff.moderator_approved');
  assert.equal(row.actorSessionId.toString(), SESSION_ID);
  assert.equal(auditLogRepository.create.mock.callCount(), 1);
});

test('admin rejection retains its reason only on the application', async (t) => {
  const admin = userDoc({ id: ADMIN_ID, role: 'admin' });
  mockAuth(t, admin);
  t.mock.method(applicationRepository, 'findById', async () => applicationDoc());
  t.mock.method(applicationRepository, 'rejectPending', async (_id, decision) =>
    ({ ...applicationDoc(), status: 'rejected', rejectionReason: decision.rejectionReason,
      reviewedBy: decision.reviewedBy, reviewedAt: decision.reviewedAt }));
  const response = await request(app)
    .post(`/api/v1/staff/moderator-applications/${APPLICATION_ID}/reject`)
    .set('Authorization', `Bearer ${tokenFor(admin)}`)
    .send({ reason: '  private explanation  ' });
  assert.equal(response.status, 200);
  assert.equal(response.body.data.application.rejectionReason, 'private explanation');
  assert.equal(JSON.stringify(auditLogRepository.create.mock.calls[0].arguments[0])
    .includes('private explanation'), false);
});

test('staff audit insert failure gives a generic 503', async (t) => {
  const admin = userDoc({ id: ADMIN_ID, role: 'admin' });
  mockAuth(t, admin);
  t.mock.method(userRepository, 'demoteModeratorToUser', async () =>
    userDoc({ id: MODERATOR_ID, role: 'user' }));
  auditLogRepository.create.mock.mockImplementation(async () => { throw Error('private URI'); });
  t.mock.method(console, 'error', () => {});
  const response = await request(app).post(`/api/v1/staff/moderators/${MODERATOR_ID}/demote`)
    .set('Authorization', `Bearer ${tokenFor(admin)}`).send({});
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, 'AUDIT_WRITE_UNAVAILABLE');
  assert.equal(JSON.stringify(response.body).includes('private URI'), false);
});

test('invalid application and target ids are controlled validation errors', async (t) => {
  const admin = userDoc({ id: ADMIN_ID, role: 'admin' });
  mockAuth(t, admin);
  const approve = await request(app)
    .post('/api/v1/staff/moderator-applications/not-an-id/approve')
    .set('Authorization', `Bearer ${tokenFor(admin)}`)
    .send({});
  const demote = await request(app)
    .post('/api/v1/staff/moderators/not-an-id/demote')
    .set('Authorization', `Bearer ${tokenFor(admin)}`)
    .send({});
  assert.equal(approve.status, 400);
  assert.equal(demote.status, 400);
});

test('user and moderator cannot approve, reject, or demote through staff routes', async (t) => {
  let caller = userDoc({ role: 'user' });
  t.mock.method(sessionRepository, 'findActiveById', async () => ({
    _id: SESSION_ID,
    userId: String(caller._id),
  }));
  t.mock.method(userRepository, 'findById', async () => caller);
  const paths = [
    `/api/v1/staff/moderator-applications/${APPLICATION_ID}/approve`,
    `/api/v1/staff/moderator-applications/${APPLICATION_ID}/reject`,
    `/api/v1/staff/moderators/${MODERATOR_ID}/demote`,
  ];
  for (const role of ['user', 'moderator']) {
    caller = userDoc({ role });
    for (const path of paths) {
      const body = path.endsWith('/reject') ? { reason: 'No' } : {};
      const response = await request(app)
        .post(path)
        .set('Authorization', `Bearer ${tokenFor(caller)}`)
        .send(body);
      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'FORBIDDEN');
    }
  }
});

test('apply rejects a missing, short, long, linked, tagged or over-paragraphed statement', async (t) => {
  const caller = userDoc();
  mockAuth(t, caller);
  const createPending = t.mock.method(applicationRepository, 'createPending', async () => {
    throw new Error('must not be reached');
  });
  const base = VALID_BODY.statement;
  const cases = [
    {},
    { guidelinesAccepted: true },
    { statement: base },
    { statement: base, guidelinesAccepted: false },
    { statement: 'too short', guidelinesAccepted: true },
    { statement: 'x'.repeat(501), guidelinesAccepted: true },
    { statement: base + ' https://example.org', guidelinesAccepted: true },
    { statement: base + ' www.example.org', guidelinesAccepted: true },
    { statement: '<b>' + base, guidelinesAccepted: true },
    { statement: [base, base, base, base].join('\n\n').slice(0, 480), guidelinesAccepted: true },
    { statement: 12345, guidelinesAccepted: true },
  ];
  // Four short paragraphs, built explicitly so the case really has four.
  cases.push({ statement: ['One one one one one.', 'Two two two two two.', 'Three three three three.', 'Four four four four.'].join('\n\n'), guidelinesAccepted: true });
  for (const body of cases) {
    await resetApplyLimiters();
    const response = await request(app)
      .post('/api/v1/staff/moderator-applications')
      .set('Authorization', `Bearer ${tokenFor(caller)}`)
      .send(body);
    assert.equal(response.status, 400, JSON.stringify(body).slice(0, 80));
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
  assert.equal(createPending.mock.callCount(), 0);
});

test('apply stores the normalised statement with the guidelines acceptance record', async (t) => {
  const caller = userDoc();
  mockAuth(t, caller);
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => caller);
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () => null);
  let stored;
  t.mock.method(applicationRepository, 'createPending', async (userId, details) => {
    stored = details;
    return applicationDoc();
  });

  const response = await request(app)
    .post('/api/v1/staff/moderator-applications')
    .set('Authorization', `Bearer ${tokenFor(caller)}`)
    .send({ statement: '  ' + VALID_BODY.statement + '  \r\n\r\n\r\n\r\nSecond paragraph about my cooking.  ', guidelinesAccepted: true });

  assert.equal(response.status, 201);
  assert.equal(stored.statement, VALID_BODY.statement + '\n\nSecond paragraph about my cooking.');
  assert.ok(stored.guidelinesAcceptedAt instanceof Date);
  assert.equal(stored.guidelinesVersion, '2026-10-v1');
  // The applicant's own response never echoes the answer back.
  assert.equal('statement' in response.body.data.application, false);
});

test('apply is rate limited per user (5/hour) and per IP (10/hour) with the standard 429', async (t) => {
  assert.deepEqual(MODERATOR_APPLY_RATE_LIMITS.user, { windowMs: 3600000, limit: 5 });
  assert.deepEqual(MODERATOR_APPLY_RATE_LIMITS.ip, { windowMs: 3600000, limit: 10 });
  const caller = userDoc();
  mockAuth(t, caller);
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => caller);
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => applicationDoc());

  const statuses = [];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await request(app)
      .post('/api/v1/staff/moderator-applications')
      .set('Authorization', `Bearer ${tokenFor(caller)}`)
      .send(VALID_BODY);
    statuses.push([response.status, response.body.error?.code]);
  }
  assert.deepEqual(statuses.slice(0, 5).map(([status]) => status), [409, 409, 409, 409, 409]);
  assert.deepEqual(statuses[5], [429, 'RATE_LIMIT_EXCEEDED']);
});

test('/staff/me reports MFA state for staff only, and never exposes factor material', async (t) => {
  const envConfig = require('../src/config/env');
  const realEnv = envConfig.loadEnv();
  t.mock.method(envConfig, 'loadEnv', () => ({
    ...realEnv, staffMfa: { required: true }, mfa: { ...realEnv.mfa, enrollmentEnabled: true },
  }));
  let enabled = false;
  t.mock.method(userRepository, 'isMfaEnabled', async () => enabled);
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () => null);

  for (const [role, expectMfa] of [['moderator', true], ['admin', true], ['user', false]]) {
    for (enabled of [false, true]) {
      const caller = userDoc({ role, emailVerified: true });
      mockAuth(t, caller);
      const response = await request(app)
        .get('/api/v1/staff/me')
        .set('Authorization', `Bearer ${tokenFor(caller)}`);
      assert.equal(response.status, 200);
      if (expectMfa) {
        assert.deepEqual(response.body.data.mfa, { enabled, required: true, enrollmentAvailable: true });
      } else {
        assert.equal('mfa' in response.body.data, false);
      }
    }
  }
});

test('/staff/me reports probation progress to moderators only', async (t) => {
  t.mock.method(userRepository, 'isMfaEnabled', async () => true);
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () => null);
  const cases = [
    { role: 'moderator', moderatorProbation: { startedAt: new Date('2026-10-01T00:00:00Z'), approvedRecipes: 4 },
      expected: { active: true, approvedRecipes: 4, required: 10 } },
    { role: 'moderator', moderatorProbation: { startedAt: new Date('2026-09-01T00:00:00Z'), approvedRecipes: 10 },
      expected: { active: false, approvedRecipes: 10, required: 10 } },
    { role: 'moderator', expected: { active: false, approvedRecipes: null, required: 10 } },
    { role: 'admin', expected: undefined },
    { role: 'user', expected: undefined },
  ];
  for (const { expected, ...extra } of cases) {
    const caller = { ...userDoc({ role: extra.role, emailVerified: true }), ...extra };
    mockAuth(t, caller);
    const response = await request(app)
      .get('/api/v1/staff/me')
      .set('Authorization', `Bearer ${tokenFor(caller)}`);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data.probation, expected, JSON.stringify(extra.moderatorProbation) || extra.role);
  }
});
