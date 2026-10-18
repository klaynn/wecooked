const test = require('node:test');
const assert = require('node:assert/strict');
const AuditLog = require('../src/modules/audit/audit-log.model');
const repository = require('../src/modules/audit/audit-log.repository');

test('repository inserts with the supplied transaction session', async (t) => {
  const session = { marker: true };
  const saved = { _id: '507f1f77bcf86cd799439301' };
  const save = t.mock.method(AuditLog.prototype, 'save', async function (options) {
    assert.equal(options.session, session);
    return saved;
  });
  assert.equal(await repository.create({ eventType: 'security.audit_log.read', schemaVersion: 2,
    integrity: { version: 1, keyId: 'test', digest: 'a'.repeat(64) } }, session), saved);
  assert.equal(save.mock.callCount(), 1);
});

test('repository refuses unsigned new events before a persistence call and accepts legacy', async (t) => {
  const create = t.mock.method(AuditLog, 'create', async (event) => event);
  const save = t.mock.method(AuditLog.prototype, 'save', async function () { return this; });
  for (const eventType of AuditLog.EVENT_TYPES.filter((type) => !AuditLog.LEGACY_EVENT_TYPES.includes(type))) {
    assert.throws(() => repository.create({ eventType }), /signed v2/);
    assert.throws(() => repository.create({ eventType }, {}), /signed v2/);
  }
  assert.equal(create.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 0);
  const legacy = { eventType: AuditLog.LEGACY_EVENT_TYPES[0] };
  assert.equal(await repository.create(legacy), legacy);
});

test('repository uses stable descending keyset work without skip or count', async (t) => {
  const calls = [];
  const expected = [{ _id: '507f1f77bcf86cd799439302' }];
  const query = { sort(value) { calls.push(['sort', value]); return this; },
    limit(value) { calls.push(['limit', value]); return this; },
    lean() { calls.push(['lean']); return expected; } };
  t.mock.method(AuditLog, 'find', (value) => { calls.push(['find', value]); return query; });
  const filter = { eventType: 'security.audit_log.read' };
  assert.equal(await repository.findMany({ filter, limit: 21 }), expected);
  assert.deepEqual(calls, [ ['find', filter], ['sort', { createdAt: -1, _id: -1 }],
    ['limit', 21], ['lean'] ]);
  assert.deepEqual(Object.keys(repository).sort(), ['create', 'findMany']);
});
