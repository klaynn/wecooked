'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createMfaKeyResolver } = require('../src/modules/auth/mfa-key-resolver');
const authService = require('../src/modules/auth/auth.service');

const b64 = () => crypto.randomBytes(32).toString('base64');
function keyset(overrides = {}) {
  return {
    token: { current: 't2', keys: { t1: b64(), t2: b64() } },
    encryption: { current: 'e1', keys: { e1: b64() } },
    recovery: { current: 'r1', keys: { r1: b64() } },
    rate: { current: 'l1', keys: { l1: b64() } },
    ...overrides,
  };
}
const make = (value, options) => createMfaKeyResolver(typeof value === 'string' ? value : JSON.stringify(value), options);

test('resolver exposes exactly the eight methods the MFA service requires', () => {
  const resolver = make(keyset());
  for (const method of ['isTokenKeyRetained', 'getTokenKey', 'getCurrentTokenKey', 'getEncryptionKey',
    'getCurrentEncryptionKey', 'getRecoveryKey', 'getCurrentRecoveryKey', 'getCurrentRateKey']) {
    assert.equal(typeof resolver[method], 'function', method);
  }
});

test('current keys return a versioned id and a 32-byte key; older ids stay resolvable for rotation', async () => {
  const set = keyset();
  const resolver = make(set);
  const token = await resolver.getCurrentTokenKey();
  assert.equal(token.keyId, 't2');
  assert.equal(token.key.length, 32);
  assert.deepEqual(token.key, Buffer.from(set.token.keys.t2, 'base64'));
  assert.deepEqual(await resolver.getTokenKey('t1'), Buffer.from(set.token.keys.t1, 'base64'));
  assert.equal(resolver.isTokenKeyRetained('t1'), true);
  assert.equal(resolver.isTokenKeyRetained('t9'), false);
  assert.equal((await resolver.getCurrentEncryptionKey()).keyId, 'e1');
  assert.equal((await resolver.getCurrentRecoveryKey()).keyVersion, 'r1');
  assert.equal((await resolver.getCurrentRateKey()).keyVersion, 'l1');
  assert.deepEqual(await resolver.getEncryptionKey('e1'), Buffer.from(set.encryption.keys.e1, 'base64'));
  assert.deepEqual(await resolver.getRecoveryKey('r1'), Buffer.from(set.recovery.keys.r1, 'base64'));
});

test('unknown ids resolve to null so the MFA service fails closed', async () => {
  const resolver = make(keyset());
  assert.equal(await resolver.getTokenKey('nope'), null);
  assert.equal(await resolver.getEncryptionKey('nope'), null);
  assert.equal(await resolver.getRecoveryKey(undefined), null);
  assert.equal(await resolver.getEncryptionKey('__proto__'), null);
});

test('callers cannot mutate the stored key material', async () => {
  const resolver = make(keyset());
  (await resolver.getCurrentRateKey()).key.fill(0);
  assert.notDeepEqual((await resolver.getCurrentRateKey()).key, Buffer.alloc(32));
});

test('startup rejects missing, malformed, short, or inconsistent secrets', () => {
  const bad = [
    ['not json', 'nope'],
    ['array', '[]'],
    ['missing purpose', (() => { const s = keyset(); delete s.rate; return s; })()],
    ['short key', keyset({ rate: { current: 'l1', keys: { l1: crypto.randomBytes(16).toString('base64') } } })],
    ['non-base64 key', keyset({ rate: { current: 'l1', keys: { l1: '!!!' } } })],
    ['current not a key', keyset({ rate: { current: 'zz', keys: { l1: b64() } } })],
    ['bad id', keyset({ rate: { current: 'bad id', keys: { 'bad id': b64() } } })],
    ['no keys', keyset({ rate: { current: 'l1', keys: {} } })],
  ];
  for (const [label, value] of bad) assert.throws(() => make(value), /MFA_KEYS is invalid/, label);
});

test('the same key material may not be reused across purposes or equal the JWT secret', () => {
  const shared = b64();
  assert.throws(() => make(keyset({ rate: { current: 'l1', keys: { l1: shared } },
    recovery: { current: 'r1', keys: { r1: shared } } })), /reuses key material/);
  const jwt = b64();
  assert.throws(() => make(keyset({ rate: { current: 'l1', keys: { l1: jwt } } }), { forbiddenSecrets: [jwt] }),
    /reuses key material/);
});

test('error messages never contain key material', () => {
  const set = keyset({ rate: { current: 'l1', keys: { l1: crypto.randomBytes(16).toString('base64') } } });
  try { make(set); assert.fail('expected throw'); } catch (error) {
    for (const group of Object.values(set)) for (const value of Object.values(group.keys)) {
      assert.equal(error.message.includes(value), false);
    }
  }
});

test('a resolver built from valid keys is accepted by configureMfaKeyResolver', () => {
  // Run in a child so the module-level one-shot resolver slot stays untouched for other suites.
  const { execFileSync } = require('node:child_process');
  const script = `
    const { createMfaKeyResolver } = require('./src/modules/auth/mfa-key-resolver');
    const auth = require('./src/modules/auth/auth.service');
    const b = () => require('node:crypto').randomBytes(32).toString('base64');
    const p = (id) => ({ current: id, keys: { [id]: b() } });
    auth.configureMfaKeyResolver(createMfaKeyResolver(JSON.stringify({ token: p('t1'), encryption: p('e1'), recovery: p('r1'), rate: p('l1') })));
    console.log(auth.hasMfaKeyResolver());
    process.exit(0);`;
  const out = execFileSync(process.execPath, ['-e', script], {
    cwd: require('node:path').join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:27017/wecooked_test',
      JWT_ACCESS_SECRET: 'test-suite-access-secret-at-least-32-chars-long' },
  }).toString().trim();
  assert.equal(out.split('\n').pop(), 'true');
});
