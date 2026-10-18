'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { encryptSecret, decryptSecret } = require('../src/modules/auth/mfa-encryption');
const secret = Buffer.from('12345678901234567890');
const key = Buffer.alloc(32, 42);
const context = { userId: '507f1f77bcf86cd799439011', factorVersion: 1, purpose: 'totp-enroll' };
const encrypt = (extra = {}) => encryptSecret({ secret, key, keyId: 'test-encryption-v1', ...context, ...extra });
const decrypt = (encrypted, extra = {}) => decryptSecret({ encrypted, key, ...context, ...extra });

test('authenticated encryption round-trips all factor purposes with fresh 12-byte nonces', () => {
  const nonces = new Set();
  for (const purpose of ['totp-enroll', 'totp-replace', 'totp-active']) {
    for (let i = 0; i < 32; i++) {
      const encrypted = encrypt({ purpose });
      assert.equal(Buffer.from(encrypted.nonce, 'base64').length, 12);
      assert.equal(Buffer.from(encrypted.authTag, 'base64').length, 16);
      assert.equal(Buffer.from(encrypted.ciphertext, 'base64').length, 20);
      assert.deepEqual(decrypt(encrypted, { purpose }), secret);
      assert.ok(!JSON.stringify(encrypted).includes(secret.toString('base64')));
      assert.ok(!JSON.stringify(encrypted).includes(secret.toString('hex')));
      nonces.add(encrypted.nonce);
    }
  }
  assert.equal(nonces.size, 96);
});

test('ciphertext, nonce and tag tampering always fail closed', () => {
  const encrypted = encrypt();
  for (const field of ['nonce', 'authTag', 'ciphertext']) {
    const bytes = Buffer.from(encrypted[field], 'base64');
    for (const position of bytes.keys()) {
      const modified = Buffer.from(bytes); modified[position] ^= 1;
      assert.throws(() => decrypt({ ...encrypted, [field]: modified.toString('base64') }), /^Error: MFA_SECRET_UNAVAILABLE$/);
    }
  }
});

test('AAD prevents cross-account, version, purpose and key-ID substitution', () => {
  const encrypted = encrypt();
  for (const changed of [{ userId: '507f1f77bcf86cd799439012' }, { factorVersion: 2 }, { purpose: 'totp-active' }]) {
    assert.throws(() => decrypt(encrypted, changed), /^Error: MFA_SECRET_UNAVAILABLE$/);
  }
  assert.throws(() => decrypt({ ...encrypted, keyId: 'test-encryption-v2' }), /^Error: MFA_SECRET_UNAVAILABLE$/);
  assert.throws(() => decrypt(encrypted, { key: Buffer.alloc(32, 43) }), /^Error: MFA_SECRET_UNAVAILABLE$/);
  assert.throws(() => decrypt(encrypted, { key: undefined }), /^Error: MFA_SECRET_UNAVAILABLE$/);
});

test('rejects malformed envelopes and noncanonical encodings without raw crypto errors', () => {
  const encrypted = encrypt();
  const invalid = [null, [], {}, { ...encrypted, formatVersion: 2 }, { ...encrypted, extra: true },
    { ...encrypted, nonce: encrypted.nonce + '\n' }, { ...encrypted, authTag: '' },
    { ...encrypted, ciphertext: 'A'.repeat(encrypted.ciphertext.length) }, { ...encrypted, keyId: '../key' }];
  for (const item of invalid) assert.throws(() => decrypt(item), /^Error: MFA_SECRET_UNAVAILABLE$/);
  for (const override of [{ secret: Buffer.alloc(19) }, { key: Buffer.alloc(31) },
    { keyId: '' }, { userId: 'untrusted' }, { factorVersion: 0 }, { purpose: 'login' }]) {
    assert.throws(() => encrypt(override), TypeError);
  }
});

test('key rotation requires decrypt then fresh-context encryption and retains old key readability', () => {
  const original = encrypt({ purpose: 'totp-active' });
  const recovered = decrypt(original, { purpose: 'totp-active' });
  const nextKey = Buffer.alloc(32, 44);
  const rotated = encrypt({ secret: recovered, purpose: 'totp-active', key: nextKey, keyId: 'test-encryption-v2' });
  recovered.fill(0);
  assert.notEqual(rotated.nonce, original.nonce);
  assert.deepEqual(decrypt(rotated, { key: nextKey, purpose: 'totp-active' }), secret);
  assert.deepEqual(decrypt(original, { purpose: 'totp-active' }), secret);
  assert.throws(() => decrypt(original, { key: nextKey, purpose: 'totp-active' }), /MFA_SECRET_UNAVAILABLE/);
});
