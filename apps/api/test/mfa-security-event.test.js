'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Event = require('../src/modules/auth/mfa-security-event.model');
const { createRepository } = require('../src/modules/auth/mfa-security-event.repository');
const input = () => ({ _id: new mongoose.Types.ObjectId(), userId: '507f1f77bcf86cd799439011',
  eventType: 'login_succeeded', createdAt: new Date('2026-10-18T00:00:00.000Z'), outcome: 'success',
  factorVersion: 2, requestId: 'a6cf026e-2482-4fb1-a1fe-80f0008c4b85', clientBucketId: 'a'.repeat(64) });

test('safe events reject arbitrary fields and bounded fields cannot hold raw credentials', async () => {
  const data = input();
  await new Event(data).validate();
  for (const field of ['secret', 'code', 'password', 'ciphertext', 'token', 'email', 'ip', 'payload']) {
    assert.throws(() => new Event({ ...data, [field]: 'sensitive' }), /not in schema/);
  }
  for (const changed of [{ eventType: 'arbitrary_raw_text' }, { outcome: 'raw error' },
    { requestId: 'secret-in-request-id' }, { clientBucketId: '127.0.0.1' }, { factorVersion: 1.2 }]) {
    await assert.rejects(new Event({ ...data, ...changed }).validate());
  }
  assert.equal(Event.collection.collectionName, 'mfasecurityevents');
  assert.equal(Event.schema.options.autoCreate, false);
  assert.equal(Event.schema.options.autoIndex, false);
  assert.deepEqual(Event.schema.indexes(), [[{ userId: 1, createdAt: -1, _id: -1 }, { name: 'mfa_security_event_user_time' }]]);
});

test('append-only event repository requires active transaction and preallocated identity/time', async () => {
  const writes = [];
  const repo = createRepository({ create: async (rows, options) => { writes.push({ rows, options }); return rows; } });
  assert.deepEqual(Object.keys(repo), ['appendEvent']);
  const data = input();
  for (const session of [undefined, {}, { inTransaction: () => false }]) {
    await assert.rejects(repo.appendEvent(data, { session }), /active transaction/);
  }
  const session = { inTransaction: () => true };
  await assert.rejects(repo.appendEvent({ ...data, _id: undefined }, { session }), /preallocated/);
  await assert.rejects(repo.appendEvent({ ...data, createdAt: undefined }, { session }), /preallocated/);
  assert.equal(writes.length, 0);
  assert.equal(await repo.appendEvent(data, { session }), data);
  assert.deepEqual(writes[0].rows, [data]);
  assert.equal(writes[0].options.session, session);
});
