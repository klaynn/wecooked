const test = require('node:test');
const assert = require('node:assert/strict');
const { listAuditLogsSchema } = require('../src/modules/audit/audit.validation');
const ID = '507f1f77bcf86cd799439301';
function parse(query) { return listAuditLogsSchema.safeParse({ query }); }

test('audit query accepts only approved scalar filters and keyset cursor', () => {
  const result = parse({ eventType: 'security.audit_log.read', actorUserId: ID,
    targetType: 'user', targetId: ID, outcome: 'success', limit: '100',
    from: '2026-10-01T00:00:00Z', to: '2026-10-10T00:00:00+08:00',
    cursor: 'YWJj.ZGVm' });
  assert.equal(result.success, true);
  assert.equal(result.data.query.limit, 100);
  assert.ok(result.data.query.from instanceof Date);
});

test('audit query rejects offset/count, unknown keys, malformed dates, ranges, and operators', () => {
  for (const query of [ { page: '1' }, { skip: '20' }, { count: 'true' },
    { actorRole: 'admin' }, { eventType: { $ne: 'x' } }, { limit: ['20'] },
    { limit: '101' }, { targetId: ID }, { targetType: 'unknown' },
    { from: '2026-10-01' }, { from: '2026-10-10T00:00:00Z', to: '2026-10-10T00:00:00Z' },
    { from: '2026-01-01T00:00:00Z', to: '2026-05-01T00:00:00Z' },
    { cursor: 'x'.repeat(2049) }, { outcome: 'unexpected' } ]) {
    assert.equal(parse(query).success, false, JSON.stringify(query));
  }
});
