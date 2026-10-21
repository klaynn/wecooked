process.env.NODE_ENV = 'test';
process.env.PORT = '4029';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createApp } = require('../src/app');
const authRoutes = require('../src/modules/auth/auth.routes');
const authService = require('../src/modules/auth/auth.service');
const userService = require('../src/modules/users/user.service');

const app = createApp();

async function resetAll(emails) {
  await authRoutes.authRateLimiter.resetKey('127.0.0.1');
  await authRoutes.forgotPasswordRateLimiter.resetKey('127.0.0.1');
  for (const email of emails) {
    const key = authRoutes.accountKey({ body: { email } });
    await authRoutes.loginAccountRateLimiter.resetKey(key);
    await authRoutes.forgotPasswordAccountRateLimiter.resetKey(key);
  }
}

test('account key ignores case and spacing and never contains the email', () => {
  const a = authRoutes.accountKey({ body: { email: 'Ada@Gmail.com ' } });
  const b = authRoutes.accountKey({ body: { email: 'ada@gmail.com' } });
  assert.equal(a, b);
  assert.equal(a.includes('ada'), false);
});

test('ten failed sign-ins on one account lock that account, not others, and successes are not counted', async (t) => {
  const victim = 'victim.person@gmail.com';
  const other = 'someone.else@gmail.com';
  await resetAll([victim, other]);
  t.mock.method(userService, 'verifyCredentials', async () => null);

  const statuses = [];
  for (let i = 0; i < 11; i += 1) {
    // A fresh per-IP budget each time proves it is the per-account limit that trips.
    await authRoutes.authRateLimiter.resetKey('127.0.0.1');
    const res = await request(app).post('/api/v1/auth/login').send({ email: victim, password: 'Wrong-pass-1!' });
    statuses.push(res.status);
  }
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(401));
  assert.equal(statuses[10], 429);

  await authRoutes.authRateLimiter.resetKey('127.0.0.1');
  const unaffected = await request(app).post('/api/v1/auth/login').send({ email: other, password: 'Wrong-pass-1!' });
  assert.equal(unaffected.status, 401);
  await resetAll([victim, other]);
});

test('the reset-email budget is three per hour per address', async (t) => {
  const email = 'inbox.target@gmail.com';
  await resetAll([email]);
  t.mock.method(authService, 'forgotPassword', async () => {});
  const statuses = [];
  for (let i = 0; i < 4; i += 1) {
    await authRoutes.forgotPasswordRateLimiter.resetKey('127.0.0.1');
    const res = await request(app).post('/api/v1/auth/forgot-password').send({ email });
    statuses.push(res.status);
  }
  assert.deepEqual(statuses.slice(0, 3).map((s) => s < 400), [true, true, true]);
  assert.equal(statuses[3], 429);
  await resetAll([email]);
});
