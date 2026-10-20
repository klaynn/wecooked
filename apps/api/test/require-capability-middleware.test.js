process.env.NODE_ENV = 'test';
process.env.PORT = '4042';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');

const { requireCapability, operationFor, recordDenied } = require('../src/middleware/require-capability.middleware');
const auditService = require('../src/modules/audit/audit.service');
const { CAPABILITIES } = require('../src/shared/security/capabilities');
const { errorMiddleware } = require('../src/middleware/error.middleware');

test('only exact mapped protected mutations receive a denial operation code', () => {
  assert.equal(operationFor({ method: 'GET', originalUrl: '/api/v1/admin/audit-logs?x=y' }, 'monitoring.read'), 'AUDIT_LOGS_LIST');
  assert.equal(operationFor({ method: 'PATCH', originalUrl: '/api/v1/users/507f1f77bcf86cd799439301' }, 'users.manage'), 'ADMIN_USER_STATUS');
  assert.equal(operationFor({ method: 'POST', originalUrl: '/api/v1/staff/moderator-applications/id/approve' }, 'staff.manage'), 'STAFF_APPLICATION_APPROVE');
  assert.equal(operationFor({ method: 'POST', originalUrl: '/api/v1/recipes/drafts' }, 'catalog.write'), 'CATALOG_RECIPE_WRITE');
  assert.equal(operationFor({ method: 'POST', originalUrl: '/api/v1/ingredients' }, 'catalog.write'), 'CATALOG_INGREDIENT_WRITE');
  assert.equal(operationFor({ method: 'PATCH', originalUrl: '/api/v1/ingredients/id' }, 'catalog.write'), 'CATALOG_INGREDIENT_WRITE');
  assert.equal(operationFor({ method: 'DELETE', originalUrl: '/api/v1/ingredients/id' }, 'catalog.write'), 'CATALOG_INGREDIENT_WRITE');
  assert.equal(operationFor({ method: 'POST', originalUrl: '/api/v1/ingredients/resolve' }, 'catalog.write'), null);
  assert.equal(operationFor({ method: 'POST', originalUrl: '/api/v1/ingredients/alias-collisions' }, 'catalog.write'), null);
  assert.equal(operationFor({ method: 'GET', originalUrl: '/api/v1/users' }, 'users.manage'), null);
});

test('mapped verified denial records only exact server-owned metadata', async (t) => {
  let captured;
  t.mock.method(auditService, 'insertV2', async (event) => { captured = event; return event; });
  await recordDenied({ auth: { userId: '507f1f77bcf86cd799439301', role: 'moderator',
    sessionId: '507f1f77bcf86cd799439302' }, ip: '192.0.2.1' },
  'monitoring.read', 'AUDIT_LOGS_LIST');
  assert.deepEqual(captured.metadata, { operationCode: 'AUDIT_LOGS_LIST', capability: 'monitoring.read' });
  assert.equal(captured.reasonCode, 'CAPABILITY_DENIED');
  assert.equal(JSON.stringify(captured).includes('192.0.2.1'), false);
});

test('repeated anonymous denials beyond the source budget emit a bounded drop signal', async (t) => {
  const warnings = [];
  const insert = t.mock.method(auditService, 'insertV2', async (event) => event);
  t.mock.method(console, 'error', (value) => warnings.push(JSON.parse(value)));
  const req = { ip: '192.0.2.251' };
  for (let attempt = 0; attempt < 1000; attempt++) {
    await recordDenied(req, 'monitoring.read', 'AUDIT_LOGS_LIST');
  }
  assert.equal(insert.mock.callCount(), 5);
  const dropped = warnings.filter((warning) => warning.code === 'AUDIT_RATE_DROPPED');
  assert.equal(dropped.length, 1);
  assert.deepEqual(Object.keys(dropped[0]).sort(), ['code', 'count', 'operation', 'timeBucket']);
  assert.equal(dropped[0].operation, 'AUDIT_LOGS_LIST');
  assert.equal(JSON.stringify(warnings).includes(req.ip), false);
});

function buildTestApp({ role, capability = CAPABILITIES.CATALOG_WRITE, includeAuth = true }) {
  const app = express();
  app.use(express.json());
  app.post(
    '/restricted',
    (req, res, next) => {
      if (includeAuth) {
        req.auth = { userId: 'user-1', role, sessionId: 'session-1' };
      }
      next();
    },
    requireCapability(capability),
    (req, res) => res.json({ success: true, data: { ok: true } })
  );
  app.use(errorMiddleware);
  return app;
}

test('an authenticated role with the required capability passes', async () => {
  const response = await request(buildTestApp({ role: 'moderator' }))
    .post('/restricted')
    .send({});
  assert.equal(response.status, 200);
});

test('an authenticated role without the capability gets stable 403 FORBIDDEN', async () => {
  const response = await request(buildTestApp({ role: 'admin' }))
    .post('/restricted')
    .send({});
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'FORBIDDEN');
});

test('unknown and missing roles are denied with 403 FORBIDDEN', async () => {
  for (const role of ['superadmin', undefined]) {
    const response = await request(buildTestApp({ role })).post('/restricted').send({});
    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'FORBIDDEN');
  }
});

test('missing req.auth is rejected as unauthenticated', async () => {
  const response = await request(buildTestApp({ includeAuth: false }))
    .post('/restricted')
    .send({});
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'AUTH_TOKEN_MISSING');
});

test('request body, query, and headers cannot influence authorization', async () => {
  const response = await request(buildTestApp({ role: 'user' }))
    .post('/restricted?role=moderator')
    .set('X-Role', 'moderator')
    .send({ role: 'moderator' });
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'FORBIDDEN');
});

// ---- STAFF_MFA_REQUIRED
const envConfig = require('../src/config/env');
const userService = require('../src/modules/users/user.service');

function withStaffMfa(t, { required, enabled, reject = false }) {
  const realEnv = envConfig.loadEnv();
  t.mock.method(envConfig, 'loadEnv', () => ({ ...realEnv, staffMfa: { required } }));
  return t.mock.method(userService, 'isMfaEnabled', async () => {
    if (reject) throw new Error('database unavailable');
    return enabled;
  });
}

test('with staff MFA off, staff capabilities never look at MFA state', async (t) => {
  const lookup = withStaffMfa(t, { required: false, enabled: false });
  const response = await request(buildTestApp({ role: 'moderator' })).post('/restricted').send({});
  assert.equal(response.status, 200);
  assert.equal(lookup.mock.callCount(), 0);
});

test('with staff MFA required, a moderator without a factor is refused with MFA_ENROLLMENT_REQUIRED', async (t) => {
  withStaffMfa(t, { required: true, enabled: false });
  const response = await request(buildTestApp({ role: 'moderator' })).post('/restricted').send({});
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'MFA_ENROLLMENT_REQUIRED');
});

test('with staff MFA required, an enrolled moderator and admin pass their capabilities', async (t) => {
  withStaffMfa(t, { required: true, enabled: true });
  assert.equal((await request(buildTestApp({ role: 'moderator' })).post('/restricted').send({})).status, 200);
  const adminCapability = await request(buildTestApp({ role: 'admin', capability: CAPABILITIES.USERS_MANAGE }))
    .post('/restricted').send({});
  assert.equal(adminCapability.status, 200);
});

test('with staff MFA required, an unenrolled admin is refused on every staff capability', async (t) => {
  withStaffMfa(t, { required: true, enabled: false });
  for (const capability of [CAPABILITIES.USERS_MANAGE, CAPABILITIES.STAFF_MANAGE, CAPABILITIES.MONITORING_READ,
    CAPABILITIES.CATALOG_READ_ALL]) {
    const response = await request(buildTestApp({ role: 'admin', capability })).post('/restricted').send({});
    assert.equal(response.status, 403, capability);
    assert.equal(response.body.error.code, 'MFA_ENROLLMENT_REQUIRED', capability);
  }
});

test('the consumer capability and ordinary users are never subject to the staff MFA requirement', async (t) => {
  const lookup = withStaffMfa(t, { required: true, enabled: false });
  const consumer = await request(buildTestApp({ role: 'user', capability: CAPABILITIES.CONSUMER }))
    .post('/restricted').send({});
  assert.equal(consumer.status, 200);
  const moderatorConsumer = await request(buildTestApp({ role: 'moderator', capability: CAPABILITIES.CONSUMER }))
    .post('/restricted').send({});
  assert.equal(moderatorConsumer.status, 200);
  assert.equal(lookup.mock.callCount(), 0);
});

test('a role without the capability is still FORBIDDEN, not an MFA error', async (t) => {
  withStaffMfa(t, { required: true, enabled: false });
  const response = await request(buildTestApp({ role: 'admin' })).post('/restricted').send({});
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'FORBIDDEN');
});

test('if MFA state cannot be read, the staff capability is not granted (fails closed)', async (t) => {
  withStaffMfa(t, { required: true, reject: true });
  t.mock.method(console, 'error', () => {});
  const response = await request(buildTestApp({ role: 'moderator' })).post('/restricted').send({});
  assert.notEqual(response.status, 200);
  assert.ok(response.status >= 500);
});
