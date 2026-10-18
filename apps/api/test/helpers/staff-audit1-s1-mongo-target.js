'use strict';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const PORT = '27181';
const DATABASE = 'wc_staff_audit1_s1_test';
const REPLICA_SET = 'wc_acceptance';

function isolatedTarget({ enabled = process.env.STAFF_AUDIT1_S1_MONGO_QA,
  uri = process.env.STAFF_AUDIT1_S1_TEST_MONGODB_URI } = {}) {
  if (enabled !== '1') throw new Error('STAFF_AUDIT1_S1_MONGO_QA=1 is required.');
  if (!uri) throw new Error('STAFF_AUDIT1_S1_TEST_MONGODB_URI is required.');
  let parsed;
  try { parsed = new URL(uri); } catch { throw new Error('Invalid S1 Mongo test URI.'); }
  if (parsed.protocol !== 'mongodb:' || !LOOPBACK.has(parsed.hostname)
    || parsed.port !== PORT || parsed.username || parsed.password
    || parsed.pathname !== `/${DATABASE}` || parsed.hash
    || parsed.searchParams.size !== 1 || parsed.searchParams.get('replicaSet') !== REPLICA_SET) {
    throw new Error('S1 Mongo URI must target the exact loopback replica-set database.');
  }
  return uri;
}

module.exports = { isolatedTarget, DATABASE, PORT, REPLICA_SET };
