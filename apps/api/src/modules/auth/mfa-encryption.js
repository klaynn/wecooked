'use strict';

const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');

const PURPOSES = new Set(['totp-active', 'totp-enroll', 'totp-replace']);
const FORMAT_VERSION = 1;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function aadFor({ userId, factorVersion, purpose, keyId }) {
  if (typeof userId !== 'string' || !/^[a-f0-9]{24}$/.test(userId)
    || !Number.isSafeInteger(factorVersion) || factorVersion < 1 || !PURPOSES.has(purpose)) {
    throw new TypeError('Invalid MFA encryption context.');
  }
  return Buffer.from(JSON.stringify(['wecooked-mfa', FORMAT_VERSION, keyId, userId, factorVersion, purpose]), 'utf8');
}

function assertKey(keyId, key) {
  if (typeof keyId !== 'string' || !KEY_ID.test(keyId) || !Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError('Invalid MFA encryption key.');
  }
}

function readBase64(value, bytes) {
  if (typeof value !== 'string' || value.length !== Math.ceil(bytes / 3) * 4) throw new Error('Invalid encrypted factor.');
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length !== bytes || decoded.toString('base64') !== value) throw new Error('Invalid encrypted factor.');
  return decoded;
}

// Keys are supplied only by an authorized runtime key resolver. This module
// does not load .env, fetch Bitwarden, log secrets, or cache key material.
function encryptSecret({ secret, keyId, key, userId, factorVersion, purpose }) {
  assertKey(keyId, key);
  const aad = aadFor({ userId, factorVersion, purpose, keyId });
  if (!Buffer.isBuffer(secret) || secret.length !== 20) throw new TypeError('Invalid TOTP secret length.');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()]);
  return { formatVersion: FORMAT_VERSION, keyId, nonce: nonce.toString('base64'),
    ciphertext: ciphertext.toString('base64'), authTag: cipher.getAuthTag().toString('base64') };
}

function decryptSecret({ encrypted, key, userId, factorVersion, purpose }) {
  let pendingPlaintext;
  // Decryption failures intentionally expose no provider IDs, secret content,
  // raw crypto errors, or distinction between tamper/wrong context/wrong key.
  try {
    if (!encrypted || typeof encrypted !== 'object' || Array.isArray(encrypted)
      || Object.keys(encrypted).sort().join(',') !== 'authTag,ciphertext,formatVersion,keyId,nonce'
      || encrypted.formatVersion !== FORMAT_VERSION) throw new Error('Invalid encrypted factor.');
    assertKey(encrypted.keyId, key);
    const nonce = readBase64(encrypted.nonce, 12);
    const ciphertext = readBase64(encrypted.ciphertext, 20);
    const authTag = readBase64(encrypted.authTag, 16);
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
    decipher.setAAD(aadFor({ userId, factorVersion, purpose, keyId: encrypted.keyId }));
    decipher.setAuthTag(authTag);
    pendingPlaintext = decipher.update(ciphertext);
    return Buffer.concat([pendingPlaintext, decipher.final()]);
  } catch (_) {
    throw new Error('MFA_SECRET_UNAVAILABLE');
  } finally {
    if (pendingPlaintext) pendingPlaintext.fill(0);
  }
}

module.exports = { encryptSecret, decryptSecret };
