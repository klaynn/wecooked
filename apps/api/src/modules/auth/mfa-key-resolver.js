'use strict';

// MFA key custody adapter. The keys come from ONE secret, MFA_KEYS, injected into
// the process environment by the deployment secret store (for Bitwarden Secrets
// Manager: `bws run -- node src/server.js`). Nothing is read per request and no
// key is ever logged. Everything is validated once at startup so a bad secret
// stops the server instead of failing a login later.
//
// MFA_KEYS = {
//   "token":      { "current": "t1", "keys": { "t1": "<base64 of 32 random bytes>" } },
//   "encryption": { "current": "e1", "keys": { "e1": "..." } },
//   "recovery":   { "current": "r1", "keys": { "r1": "..." } },
//   "rate":       { "current": "l1", "keys": { "l1": "..." } }
// }
// Rotation: add a new id, switch "current", and keep older ids until nothing
// refers to them. Each purpose needs its own, distinct key material.

const PURPOSES = ['token', 'encryption', 'recovery', 'rate'];
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const UNSAFE_IDS = new Set(['__proto__', 'constructor', 'prototype']);

function fail(message) {
  return new Error(`MFA_KEYS is invalid: ${message}`);
}

function decodeKey(value, where) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) throw fail(`${where} must be base64`);
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw fail(`${where} must decode to exactly 32 bytes`);
  return key;
}

function createMfaKeyResolver(raw, { forbiddenSecrets = [] } = {}) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw fail('not valid JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw fail('expected an object');

  const sets = {};
  const forbidden = new Set(forbiddenSecrets.filter(Boolean).map(String));
  const seen = new Set([...forbidden].map((secret) => Buffer.from(secret, 'utf8').toString('base64')));
  for (const purpose of PURPOSES) {
    const entry = parsed[purpose];
    if (!entry || typeof entry !== 'object' || !entry.keys || typeof entry.keys !== 'object' || Array.isArray(entry.keys)) {
      throw fail(`${purpose} is missing`);
    }
    const ids = Object.keys(entry.keys);
    if (ids.length === 0 || ids.length > 10) throw fail(`${purpose} needs 1 to 10 keys`);
    const keys = new Map();
    for (const id of ids) {
      if (!ID_PATTERN.test(id) || UNSAFE_IDS.has(id)) throw fail(`${purpose} has an invalid key id`);
      if (forbidden.has(entry.keys[id])) throw fail(`${purpose}.${id} reuses key material`);
      const key = decodeKey(entry.keys[id], `${purpose}.${id}`);
      const fingerprint = key.toString('base64');
      if (seen.has(fingerprint)) throw fail(`${purpose}.${id} reuses key material`);
      seen.add(fingerprint);
      keys.set(id, key);
    }
    if (typeof entry.current !== 'string' || !keys.has(entry.current)) throw fail(`${purpose}.current is not one of its keys`);
    sets[purpose] = { current: entry.current, keys };
  }

  const one = (purpose, id) => {
    const key = typeof id === 'string' ? sets[purpose].keys.get(id) : undefined;
    return key ? Buffer.from(key) : null;
  };
  const current = (purpose, idName) => {
    const { current: id, keys } = sets[purpose];
    return { [idName]: id, key: Buffer.from(keys.get(id)) };
  };

  return {
    isTokenKeyRetained: (id) => typeof id === 'string' && sets.token.keys.has(id),
    getTokenKey: async (id) => one('token', id),
    getCurrentTokenKey: async () => current('token', 'keyId'),
    getEncryptionKey: async (id) => one('encryption', id),
    getCurrentEncryptionKey: async () => current('encryption', 'keyId'),
    getRecoveryKey: async (version) => one('recovery', version),
    getCurrentRecoveryKey: async () => current('recovery', 'keyVersion'),
    getCurrentRateKey: async () => current('rate', 'keyVersion'),
  };
}

module.exports = { createMfaKeyResolver };
