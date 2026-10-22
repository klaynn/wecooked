process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseArgs, assertTargetAllowed, validateAdminInput } = require('../scripts/create-admin');
const { registerSchema } = require('../src/modules/auth/auth.validation');

test('parseArgs is dry-run by default and rejects unknown flags', () => {
  assert.deepEqual(parseArgs([]), { apply: false, confirmTarget: null });
  assert.throws(() => parseArgs(['--role=admin']), /Unknown argument/);
});

test('assertTargetAllowed refuses protected databases and an unconfirmed apply', () => {
  assert.throws(() => assertTargetAllowed({ targetName: 'wecooked-dev', apply: false }), /protected/);
  assert.throws(() => assertTargetAllowed({ targetName: 'wecooked-production', apply: true, confirmTarget: 'wecooked-production' }), /protected/);
  assert.throws(() => assertTargetAllowed({ targetName: 'wecooked-staging', apply: true, confirmTarget: 'x' }), /--confirm-target=wecooked-staging/);
  assert.doesNotThrow(() => assertTargetAllowed({ targetName: 'wecooked-staging', apply: true, confirmTarget: 'wecooked-staging' }));
  assert.doesNotThrow(() => assertTargetAllowed({ targetName: 'wecooked-staging', apply: false }));
});

test('validateAdminInput applies the registration password policy without echoing it', () => {
  const good = validateAdminInput({ name: 'Ada Admin', email: 'ada@gmail.com', password: 'Correct-Horse-9-Battery' }, registerSchema);
  assert.equal(good.name, 'Ada Admin');
  assert.throws(
    () => validateAdminInput({ name: 'Ada', email: 'ada@gmail.com', password: 'short' }, registerSchema),
    (error) => /password/.test(error.message) && !error.message.includes('short')
  );
});
