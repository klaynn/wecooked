const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { configureMongooseForEnvironment, isNotif3QaTarget } = require('../src/config/mongoose-safety');

test('only the exact NOTIF3 QA test target disables Mongoose schema creation', () => {
  const calls = [];
  const mongoose = { set: (...args) => calls.push(args) };
  const target = { nodeEnv: 'test', mongodbUri: 'mongodb://qa.example/wecooked_notif3_test' };

  assert.equal(isNotif3QaTarget(target), true);
  assert.equal(configureMongooseForEnvironment(mongoose, target), true);
  assert.deepEqual(calls, [['autoIndex', false], ['autoCreate', false]]);
  assert.equal(isNotif3QaTarget({ ...target, nodeEnv: 'development' }), false);
  assert.equal(isNotif3QaTarget({ ...target, mongodbUri: 'mongodb://localhost/wecooked-dev' }), false);
  assert.equal(configureMongooseForEnvironment(mongoose, { ...target, nodeEnv: 'development' }), false);
});

test('API entry applies the QA override before importing app models', () => {
  const serverPath = path.join(__dirname, '..', 'src', 'server.js');
  const source = fs.readFileSync(serverPath, 'utf8');
  const configure = source.indexOf('configureMongooseForEnvironment(mongoose, env)');
  const appImport = source.indexOf("require('./app')");

  assert.notEqual(configure, -1);
  assert.notEqual(appImport, -1);
  assert.ok(configure < appImport);
});
