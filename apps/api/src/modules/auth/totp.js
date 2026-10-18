'use strict';

const { randomBytes, createHmac, timingSafeEqual } = require('node:crypto');

const SECRET_BYTES = 20;
const PERIOD_MS = 30_000;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function assertSecret(secret) {
  if (!Buffer.isBuffer(secret) || secret.length !== SECRET_BYTES) {
    throw new TypeError('TOTP requires a 20-byte secret.');
  }
}

function generateSecret() {
  return randomBytes(SECRET_BYTES);
}

function encodeSecret(secret) {
  assertSecret(secret);
  let bits = 0;
  let value = 0;
  let encoded = '';
  for (const byte of secret) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += BASE32[(value >>> bits) & 31];
    }
    // Discard consumed bits; never let bitwise integer truncation retain state.
    value &= (1 << bits) - 1;
  }
  if (bits) encoded += BASE32[(value << (5 - bits)) & 31];
  return encoded;
}

function timeStep(nowMs) {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) {
    throw new TypeError('TOTP time must be a non-negative safe integer in milliseconds.');
  }
  return Math.floor(nowMs / PERIOD_MS);
}

function codeAtStep(secret, step) {
  // The moving factor is encoded as the full unsigned 64-bit HOTP counter.
  // JavaScript bitwise operators must never truncate it to 32 bits.
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', secret).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, '0');
}

function generateCode(secret, nowMs) {
  assertSecret(secret);
  return codeAtStep(secret, timeStep(nowMs));
}

// This result is a candidate accepted step, not a mutation or authorization.
// The caller must atomically CAS factor version/generation/lastAcceptedStep
// and consume its challenge in the final transaction before granting access.
function verifyCode({ secret, code, nowMs, lastAcceptedStep }) {
  assertSecret(secret);
  const current = timeStep(nowMs);
  if (!Number.isSafeInteger(lastAcceptedStep) || lastAcceptedStep < -1) {
    throw new TypeError('TOTP requires an explicit last accepted step.');
  }
  if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) return null;
  const submitted = Buffer.from(code, 'ascii');
  let accepted = null;
  for (const step of [current - 1, current, current + 1]) {
    if (step < 0) continue;
    const matches = timingSafeEqual(Buffer.from(codeAtStep(secret, step), 'ascii'), submitted);
    if (matches && step > lastAcceptedStep) accepted = step;
  }
  return accepted;
}

module.exports = { SECRET_BYTES, PERIOD_MS, generateSecret, encodeSecret, generateCode, verifyCode };
