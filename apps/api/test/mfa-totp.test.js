'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateSecret, encodeSecret, generateCode, verifyCode } = require('../src/modules/auth/totp');

// RFC 6238 Appendix B SHA-1 vectors; six-digit HOTP is the last six
// decimal digits of its eight-digit vectors. Public synthetic seed only.
const secret = Buffer.from('12345678901234567890', 'ascii');
const vectors = [
  [59, '287082'], [1111111109, '081804'], [1111111111, '050471'],
  [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130'],
];

for (const [seconds, expected] of vectors) {
  test(`RFC 6238 SHA-1 six-digit vector at ${seconds}s`, () => {
    const nowMs = seconds * 1000;
    assert.equal(generateCode(secret, nowMs), expected);
    assert.equal(verifyCode({ secret, code: expected, nowMs, lastAcceptedStep: -1 }), Math.floor(seconds / 30));
  });
}

test('generates unique 20-byte seeds and canonical unpadded Base32', () => {
  const secrets = Array.from({ length: 64 }, () => generateSecret());
  assert.ok(secrets.every((entry) => entry.length === 20));
  assert.equal(new Set(secrets.map((entry) => entry.toString('hex'))).size, 64);
  assert.equal(encodeSecret(secret), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.ok(secrets.every((entry) => /^[A-Z2-7]{32}$/.test(encodeSecret(entry))));
});

test('accepts precisely current step plus/minus one and fences already accepted steps', () => {
  const nowMs = 1_234_567_890_000;
  const step = Math.floor(nowMs / 30_000);
  for (const offset of [-2, -1, 0, 1, 2]) {
    const code = generateCode(secret, (step + offset) * 30_000);
    const result = verifyCode({ secret, code, nowMs, lastAcceptedStep: step - 3 });
    assert.equal(result, Math.abs(offset) <= 1 ? step + offset : null);
  }
  const confirmed = generateCode(secret, step * 30_000);
  assert.equal(verifyCode({ secret, code: confirmed, nowMs, lastAcceptedStep: step }), null);
  assert.equal(verifyCode({ secret, code: confirmed, nowMs, lastAcceptedStep: step + 1 }), null);
  const future = generateCode(secret, (step + 1) * 30_000);
  assert.equal(verifyCode({ secret, code: future, nowMs, lastAcceptedStep: step }), step + 1);
  assert.equal(verifyCode({ secret, code: future, nowMs: nowMs + 30_000, lastAcceptedStep: step + 1 }), null);
});

test('uses exact period boundaries and a full 64-bit counter', () => {
  assert.equal(generateCode(secret, 29_999), generateCode(secret, 0));
  assert.notEqual(generateCode(secret, 30_000), generateCode(secret, 29_999));
  const highStep = 2 ** 32 + 1;
  assert.equal(generateCode(secret, highStep * 30_000), '108930');
  assert.notEqual(generateCode(secret, highStep * 30_000), generateCode(secret, 30_000));
  assert.equal(verifyCode({ secret, code: generateCode(secret, 0), nowMs: 0, lastAcceptedStep: -1 }), 0);
});

test('rejects malformed proof and refuses invalid internal state without leaking secret data', () => {
  for (const code of [123456, null, undefined, '', '12345', '1234567', ' 287082', '287082\n', '１２３４５６', '٠١٢٣٤٥', '1e0000', {}]) {
    assert.equal(verifyCode({ secret, code, nowMs: 59_000, lastAcceptedStep: -1 }), null);
  }
  for (const nowMs of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, '59000', undefined]) {
    assert.throws(() => generateCode(secret, nowMs), /time must be/);
  }
  for (const lastAcceptedStep of [-2, undefined, null, 1.5, Infinity]) {
    assert.throws(() => verifyCode({ secret, code: '287082', nowMs: 59_000, lastAcceptedStep }), /accepted step/);
  }
  for (const invalid of [Buffer.alloc(19), Buffer.alloc(21), secret.toString('hex')]) {
    assert.throws(() => encodeSecret(invalid), /20-byte secret/);
  }
});
