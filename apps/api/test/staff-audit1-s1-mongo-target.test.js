'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isolatedTarget } = require('./helpers/staff-audit1-s1-mongo-target');

const safe = 'mongodb://127.0.0.1:27181/wc_staff_audit1_s1_test?replicaSet=wc_acceptance';

test('S1 Mongo gate accepts only explicit loopback replica-set target', () => {
  assert.equal(isolatedTarget({ enabled: '1', uri: safe }), safe);
});

test('S1 Mongo gate rejects missing opt-in, missing URI, remote, shared and production-like targets', () => {
  assert.throws(() => isolatedTarget({ enabled: '0', uri: safe }), /MONGO_QA=1/);
  assert.throws(() => isolatedTarget({ enabled: '1', uri: '' }), /TEST_MONGODB_URI/);
  for (const uri of [
    'mongodb+srv://cluster.example/wc_staff_audit1_s1_test',
    'mongodb://mongo.example:27181/wc_staff_audit1_s1_test?replicaSet=wc_acceptance',
    'mongodb://127.0.0.1:27181/wecooked_test?replicaSet=wc_acceptance',
    'mongodb://127.0.0.1:27181/wecooked_prod?replicaSet=wc_acceptance',
    'mongodb://user:pass@127.0.0.1:27181/wc_staff_audit1_s1_test?replicaSet=wc_acceptance',
    'mongodb://127.0.0.1:27017/wc_staff_audit1_s1_test?replicaSet=wc_acceptance',
    'mongodb://127.0.0.1:27181/wc_staff_audit1_s1_test?replicaSet=wrong',
  ]) assert.throws(() => isolatedTarget({ enabled: '1', uri }));
});
