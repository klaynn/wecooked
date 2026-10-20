process.env.NODE_ENV = 'test';
process.env.PORT = '4069';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';
process.env.BCRYPT_ROUNDS = '10';

// Synthetic fixtures only: these prove wiring and fail-closed behaviour, never predictive quality.
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const repository = require('../src/modules/analytics/forecast.repository');
const analytics = require('../src/modules/analytics/analytics.service');
const forecastService = require('../src/modules/analytics/forecast.service');
const sessions = require('../src/modules/sessions/session.repository');
const users = require('../src/modules/users/user.repository');
const { signAccessToken } = require('../src/shared/security/access-token');

const app = createApp();
const PATH = '/api/v1/admin/analytics/forecast';
const USER_ID = '507f1f77bcf86cd799439401';
const SESSION_ID = '507f1f77bcf86cd799439402';
const NOW = new Date('2027-06-01T04:00:00.000Z');

function days(start, n) {
  const first = Date.parse(`${start}T00:00:00.000Z`);
  return Array.from({ length: n }, (_, i) => {
    const date = new Date(first + i * 86400000).toISOString().slice(0, 10);
    return { date, revision: 1, availableAt: new Date(first + (i + 3) * 86400000 - 8 * 3600000).toISOString(),
      coverageVerified: true, count: 3 };
  });
}

function admin(t, role = 'admin') {
  t.mock.method(sessions, 'findActiveById', async () => ({ _id: SESSION_ID, userId: USER_ID, securityGeneration: 0 }));
  t.mock.method(users, 'findById', async () => ({ _id: USER_ID, role, status: 'active', sessionGeneration: 0 }));
  t.mock.method(analytics, 'assertCurrentAdmin', async () => {});
}

test('no captured observations: every output is insufficient_history, never zero', async (t) => {
  t.mock.method(analytics, 'assertCurrentAdmin', async () => {});
  t.mock.method(repository, 'listObservations', async () => []);
  const result = await forecastService.getForecast({}, NOW);
  assert.equal(result.outputs.length, 4);
  for (const output of result.outputs) {
    assert.equal(output.status, 'insufficient_history');
    assert.equal(output.reason, 'no_sealed_observations');
    assert.equal(output.forecasts, undefined);
  }
  assert.equal(result.recipeForecasts.status, 'insufficient_history');
  assert.equal(result.origin, '2027-06-01T16:00:00.000Z');
});

test('fewer than 26 weeks of history is not evaluated or forecast', async (t) => {
  t.mock.method(analytics, 'assertCurrentAdmin', async () => {});
  t.mock.method(repository, 'listObservations', async () => days('2027-03-01', 60));
  const result = await forecastService.getForecast({}, NOW);
  for (const output of result.outputs) {
    assert.equal(output.status, 'insufficient_history');
    assert.equal(output.reason, 'evaluation_not_yet_possible');
  }
});

test('flat synthetic history never qualifies, so no forecast numbers are served', async (t) => {
  t.mock.method(analytics, 'assertCurrentAdmin', async () => {});
  t.mock.method(repository, 'listObservations', async () => days('2026-01-01', 300));
  const result = await forecastService.getForecast({}, NOW);
  for (const output of result.outputs) {
    assert.notEqual(output.status, 'qualified');
    assert.equal(output.forecasts, undefined);
  }
});

test('route requires an admin, is no-store, and rejects query strings', async (t) => {
  const noToken = await request(app).get(PATH);
  assert.equal(noToken.status, 401);
  assert.equal(noToken.headers['cache-control'], 'no-store');
  admin(t);
  t.mock.method(repository, 'listObservations', async () => []);
  const token = signAccessToken({ userId: USER_ID, role: 'admin', sessionId: SESSION_ID });
  const bad = await request(app).get(`${PATH}?recipeId=1`).set('Authorization', `Bearer ${token}`);
  assert.equal(bad.status, 400);
  const ok = await request(app).get(PATH).set('Authorization', `Bearer ${token}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['cache-control'], 'no-store');
  assert.equal(ok.body.data.outputs.length, 4);
});

test('a moderator is denied before any forecast read', async (t) => {
  admin(t, 'moderator');
  let read = false;
  t.mock.method(repository, 'listObservations', async () => { read = true; return []; });
  const token = signAccessToken({ userId: USER_ID, role: 'moderator', sessionId: SESSION_ID });
  const res = await request(app).get(PATH).set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 403);
  assert.equal(read, false);
});
