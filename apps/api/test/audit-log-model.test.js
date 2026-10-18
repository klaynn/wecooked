const test = require('node:test');
const assert = require('node:assert/strict');
const AuditLog = require('../src/modules/audit/audit-log.model');

test('AuditLog preserves the collection and legacy fields while adding only v2 fields', () => {
  assert.equal(AuditLog.collection.name, 'auditlogs');
  assert.equal(AuditLog.schema.options.autoIndex, false);
  assert.equal(AuditLog.schema.options.autoCreate, false);
  assert.equal(AuditLog.schema.options.versionKey, false);
  assert.deepEqual(Object.keys(AuditLog.schema.paths).sort(), [
    '_id', 'actorKind', 'actorRole', 'actorSessionId', 'actorUserId', 'createdAt',
    'eventType', 'integrity', 'metadata', 'outcome', 'reasonCode', 'schemaVersion',
    'targetId', 'targetType',
  ].sort());
  assert.equal(AuditLog.schema.path('updatedAt'), undefined);
  assert.equal(AuditLog.schema.path('metadata.email'), undefined);
  assert.equal(AuditLog.schema.path('metadata.rejectionReason'), undefined);
});

test('AuditLog validates approved enum vocabulary and rejects arbitrary fields', async () => {
  const base = { eventType: 'security.audit_log.read', actorKind: 'verified_user',
    actorUserId: '507f1f77bcf86cd799439301', actorRole: 'admin',
    actorSessionId: '507f1f77bcf86cd799439302', targetType: null, targetId: null,
    outcome: 'success', reasonCode: null, metadata: {}, schemaVersion: 2,
    integrity: { version: 1, keyId: 'key_one', digest: 'a'.repeat(64) } };
  await assert.doesNotReject(() => new AuditLog(base).validate());
  await assert.rejects(() => new AuditLog({ ...base, integrity: undefined }).validate());
  await assert.rejects(() => new AuditLog({ ...base, eventType: 'unknown' }).validate());
  assert.throws(() => new AuditLog({ ...base, email: 'private@example.com' }), /strict/i);
  await assert.rejects(() => new AuditLog({ ...base, metadata: { token: 'secret' } }).validate(), /strict/i);
  assert.equal(AuditLog.EVENT_TYPES.includes('security.authorization.denied'), true);
  assert.equal(AuditLog.TARGET_TYPES.includes('community_comment'), true);
});

test('all new event types require signed v2 fields while exactly four legacy types remain valid', async () => {
  const base = { actorUserId: '507f1f77bcf86cd799439301', actorRole: 'admin',
    targetType: 'user', targetId: '507f1f77bcf86cd799439302',
    outcome: 'success', metadata: {} };
  const legacy = [
    'admin.user.status_changed', 'admin.staff.moderator_approved',
    'admin.staff.application_rejected', 'admin.staff.moderator_demoted',
  ];
  assert.deepEqual(AuditLog.LEGACY_EVENT_TYPES, legacy);
  for (const eventType of AuditLog.EVENT_TYPES) {
    const document = new AuditLog({ ...base, eventType });
    if (legacy.includes(eventType)) await assert.doesNotReject(() => document.validate());
    else await assert.rejects(() => document.validate(), /signed v2/);
  }
});

test('auditlogs has only the existing non-TTL newest-first index', () => {
  assert.deepEqual(AuditLog.schema.indexes(), [[
    { createdAt: -1, _id: -1 }, { name: 'audit_log_newest_first' },
  ]]);
  assert.equal(Object.keys(AuditLog.schema.statics).length, 0);
});
