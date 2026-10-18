'use strict';

const { randomBytes, createHmac, timingSafeEqual } = require('node:crypto');

const ALGORITHM_VERSION = 'hmac-sha256-v1';
const CODE_BYTES = 20;
const SALT_BYTES = 16;
const KEY_VERSION = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CODE = /^(?:[A-Fa-f0-9]{40}|(?:[A-Fa-f0-9]{4}-){9}[A-Fa-f0-9]{4})$/;

function normalizeCode(code) {
  return typeof code === 'string' && CODE.test(code) ? code.replace(/-/g, '').toUpperCase() : null;
}

function assertContext({ userId, factorVersion }) {
  if (typeof userId !== 'string' || !/^[a-f0-9]{24}$/.test(userId)
    || !Number.isSafeInteger(factorVersion) || factorVersion < 1) throw new TypeError('Invalid recovery-code context.');
}

function assertKey(pepper, keyVersion) {
  if (!Buffer.isBuffer(pepper) || pepper.length !== 32 || typeof keyVersion !== 'string' || !KEY_VERSION.test(keyVersion)) {
    throw new TypeError('Recovery verification key is unavailable.');
  }
}

function verifierFor({ normalized, salt, pepper, keyVersion, userId, factorVersion }) {
  return createHmac('sha256', pepper).update(JSON.stringify([
    'wecooked-mfa-recovery', ALGORITHM_VERSION, keyVersion, userId, factorVersion, salt, normalized,
  ])).digest('hex');
}

function generateCodes({ pepper, keyVersion, userId, factorVersion, now }) {
  assertContext({ userId, factorVersion });
  assertKey(pepper, keyVersion);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError('Recovery-code creation time is required.');
  const codes = [];
  const records = [];
  const generated = new Set();
  while (codes.length < 10) {
    const normalized = randomBytes(CODE_BYTES).toString('hex').toUpperCase();
    if (generated.has(normalized)) continue;
    generated.add(normalized);
    const salt = randomBytes(SALT_BYTES).toString('hex');
    codes.push(normalized.match(/.{4}/g).join('-'));
    records.push({ verifier: verifierFor({ normalized, salt, pepper, keyVersion, userId, factorVersion }),
      salt, algorithmVersion: ALGORITHM_VERSION, keyVersion, createdAt: new Date(now.getTime()) });
  }
  // Only records may be persisted; codes belong in the one-time post-commit
  // response. Generation itself does not consume proof or authorize issuance.
  return { codes, records };
}

function verifyCode({ code, record, pepper, userId, factorVersion }) {
  assertContext({ userId, factorVersion });
  // Missing key is operational failure, never interpreted as bad user proof.
  assertKey(pepper, record?.keyVersion);
  const normalized = normalizeCode(code);
  if (!normalized || !record || record.algorithmVersion !== ALGORITHM_VERSION
    || typeof record.salt !== 'string' || !/^[a-f0-9]{32}$/.test(record.salt)
    || typeof record.verifier !== 'string' || !/^[a-f0-9]{64}$/.test(record.verifier)) return false;
  const expected = verifierFor({ normalized, salt: record.salt, pepper, keyVersion: record.keyVersion, userId, factorVersion });
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(record.verifier, 'hex'));
}

module.exports = { ALGORITHM_VERSION, generateCodes, normalizeCode, verifyCode };
