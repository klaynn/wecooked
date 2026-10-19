import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// The viewer filters must offer exactly what the API can record, so new audit events
// (catalog, community, auth, session, security) can always be found in the Admin viewer.
const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
process.env.NODE_ENV = 'test';
const model = require('../../api/src/modules/audit/audit-log.model.js');
const server = await createServer({
  root: adminRoot, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});
after(() => server.close());
const { AUDIT_EVENT_TYPES, AUDIT_TARGET_TYPES, AUDIT_OUTCOMES } = await server.ssrLoadModule('/src/auditLogApi.js');

test('viewer event filter lists every audit event the API can record', () => {
  assert.deepEqual([...AUDIT_EVENT_TYPES].sort(), [...model.EVENT_TYPES].sort());
});

test('viewer target and outcome filters match the API enums', () => {
  assert.deepEqual([...AUDIT_TARGET_TYPES].sort(), [...model.TARGET_TYPES].sort());
  assert.deepEqual([...AUDIT_OUTCOMES].sort(), [...model.OUTCOMES].sort());
});
