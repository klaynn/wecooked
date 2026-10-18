'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { generateCodes, normalizeCode, verifyCode } = require('../src/modules/auth/recovery-code');
const pepper = Buffer.alloc(32, 73);
const context = { userId: '507f1f77bcf86cd799439011', factorVersion: 3 };
const keyVersion = 'test-recovery-v1';
const now = new Date('2026-10-18T00:00:00.000Z');
const generate = (extra = {}) => generateCodes({ pepper, keyVersion, now, ...context, ...extra });
const verify = (code, record, extra = {}) => verifyCode({ code, record, pepper, ...context, ...extra });

test('generates ten unique high-entropy codes and independently salted nonplaintext records', () => {
  const first = generate();
  const second = generate();
  assert.equal(first.codes.length, 10);
  assert.equal(first.records.length, 10);
  assert.equal(new Set([...first.codes, ...second.codes]).size, 20);
  assert.equal(new Set(first.records.map((row) => row.salt)).size, 10);
  for (const [index, code] of first.codes.entries()) {
    const record = first.records[index];
    assert.match(code, /^(?:[A-F0-9]{4}-){9}[A-F0-9]{4}$/);
    assert.equal(verify(code, record), true);
    assert.equal(verify(code.toLowerCase(), record), true);
    assert.equal(verify(code.replace(/-/g, ''), record), true);
    assert.equal(verify(second.codes[index], record), false);
    assert.deepEqual(record.createdAt, now);
    assert.notEqual(record.createdAt, now);
    assert.equal(record.algorithmVersion, 'hmac-sha256-v1');
    assert.deepEqual(Object.keys(record).sort(), ['algorithmVersion', 'createdAt', 'keyVersion', 'salt', 'verifier']);
    assert.ok(!JSON.stringify(first.records).includes(normalizeCode(code)));
  }
});

test('verifier uses the declared, context-bound HMAC construction', () => {
  const { codes, records } = generate();
  const record = records[0];
  const expected = createHmac('sha256', pepper).update(JSON.stringify([
    'wecooked-mfa-recovery', 'hmac-sha256-v1', keyVersion, context.userId, context.factorVersion,
    record.salt, normalizeCode(codes[0]),
  ])).digest('hex');
  assert.equal(record.verifier, expected);
  for (const changed of [{ userId: '507f1f77bcf86cd799439012' }, { factorVersion: 4 }, { pepper: Buffer.alloc(32, 74) }]) {
    assert.equal(verify(codes[0], record, changed), false);
  }
  for (const changed of [{ salt: 'a'.repeat(32) }, { keyVersion: 'test-recovery-v2' },
    { verifier: '0'.repeat(64) }, { algorithmVersion: 'unapproved-v2' }]) {
    assert.equal(verify(codes[0], { ...record, ...changed }), false);
  }
});

test('rejects noncanonical/oversized proof and malformed stored verifiers', () => {
  const { codes, records } = generate();
  for (const invalid of [null, undefined, 1, {}, '', 'A'.repeat(39), 'A'.repeat(41), 'A'.repeat(100000),
    ' ' + codes[0], codes[0] + '\n', codes[0].replace('-', '--'), codes[0].replace(/[A-F0-9]/, 'G')]) {
    assert.equal(normalizeCode(invalid), null);
    assert.equal(verify(invalid, records[0]), false);
  }
  for (const malformed of [{ salt: '' }, { salt: 'Z'.repeat(32) }, { verifier: '' }, { verifier: 'g'.repeat(64) }]) {
    assert.equal(verify(codes[0], { ...records[0], ...malformed }), false);
  }
});

test('missing key fails operationally; old verifier remains usable only with its own retained key', () => {
  const oldSet = generate();
  const newPepper = Buffer.alloc(32, 75);
  const nextSet = generate({ pepper: newPepper, keyVersion: 'test-recovery-v2' });
  assert.throws(() => verify(oldSet.codes[0], oldSet.records[0], { pepper: undefined }), /key is unavailable/);
  assert.equal(verify(oldSet.codes[0], oldSet.records[0]), true);
  assert.equal(verify(oldSet.codes[0], oldSet.records[0], { pepper: newPepper }), false);
  assert.equal(verify(nextSet.codes[0], nextSet.records[0], { pepper: newPepper }), true);
  assert.equal(verify(oldSet.codes[0], nextSet.records[0], { pepper: newPepper }), false);
  assert.throws(() => generate({ now: new Date(NaN) }), /creation time/);
  assert.throws(() => generate({ userId: '$ne' }), /context/);
});

test('verification does not mutate or consume a stored recovery verifier', () => {
  const { codes, records } = generate();
  const record = records[0];
  const before = structuredClone(record);
  Object.freeze(record);
  assert.equal(verify(codes[0], record), true);
  assert.equal(verify(codes[0], record), true);
  assert.deepEqual(record, before);
  // One-use consumption belongs to the future atomic repository mutation.
});
