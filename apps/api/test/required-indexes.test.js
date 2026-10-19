process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  REQUIRED_INDEXES,
  MODERATOR_APPLICATION_REQUIRED_INDEXES,
  NOTIFICATION_REQUIRED_INDEXES,
  PUSH_INSTALLATION_REQUIRED_INDEXES,
  NOTIFICATION_DELIVERY_REQUIRED_INDEXES,
  verifyRequiredIndexes,
} = require('../src/config/required-indexes');
const {
  AUTH_IDENTITY_INDEX_SPEC,
  AUTH_IDENTITY_INDEX_OPTIONS,
} = require('../scripts/migrate-auth-identities');

const silentLogger = { log() {} };

const ai2Catalogues = [
  ['assistantConversationCollection', 'assistant-conversation.model', 'assistantconversations', [
    { name: 'userId_1_createRequestId_1', key: { userId: 1, createRequestId: 1 }, unique: true },
    { name: 'userId_1_createdAt_-1__id_-1', key: { userId: 1, createdAt: -1, _id: -1 } },
    { name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]],
  ['assistantMessageCollection', 'assistant-message.model', 'assistantmessages', [
    { name: 'userId_1_conversationId_1_sequence_1', key: { userId: 1, conversationId: 1, sequence: 1 }, unique: true },
    { name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]],
  ['assistantRequestCollection', 'assistant-request.model', 'assistantrequests', [
    { name: 'userId_1_conversationId_1_requestId_1', key: { userId: 1, conversationId: 1, requestId: 1 }, unique: true },
    { name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]],
];

for (const [option, moduleName, collectionName, catalogue] of ai2Catalogues) {
  test(`AI2 ${collectionName}: accepts frozen schema indexes without writes`, async () => {
    const model = require(`../src/modules/assistant/${moduleName}`);
    assert.deepEqual(model.schema.indexes().map(([key, options]) => ({
      name: options.name ?? Object.entries(key).flat().join('_'), key,
      ...(options.unique ? { unique: true } : {}),
      ...(options.expireAfterSeconds !== undefined ? { expireAfterSeconds: options.expireAfterSeconds } : {}),
    })), catalogue);
    await verifyRequiredIndexes({ collection: fakeCollection([validIndex()]),
      [option]: fakeCollection(catalogue, { collectionName }), logger: silentLogger });
  });

  test(`AI2 ${collectionName}: rejects missing and malformed ownership/order/TTL indexes`, async (t) => {
    for (const [position, original] of catalogue.entries()) {
      const cases = [
        ['missing', null],
        ['renamed', { ...original, name: 'wrong_name' }],
        ['wrong key', { ...original, key: { unrelated: 1 } }],
        ['wrong uniqueness', { ...original, unique: !original.unique }],
        ['partial', { ...original, partialFilterExpression: { userId: { $exists: true } } }],
        ['sparse', { ...original, sparse: true }],
        ['TTL changed', { ...original, expireAfterSeconds: 30 }],
      ];
      if (Object.keys(original.key).length > 1) {
        cases.push(['reordered', { ...original, key: Object.fromEntries(Object.entries(original.key).reverse()) }]);
      }
      if (original.expireAfterSeconds === 0) {
        const withoutTtl = { ...original }; delete withoutTtl.expireAfterSeconds;
        cases.push(['TTL missing', withoutTtl]);
      }
      for (const [label, replacement] of cases) {
        await t.test(`${original.name}: ${label}`, async () => {
          const indexes = catalogue.flatMap((entry, index) => index === position ? (replacement ? [replacement] : []) : [entry]);
          await assert.rejects(verifyRequiredIndexes({ collection: fakeCollection([validIndex()]),
            [option]: fakeCollection(indexes, { collectionName }), logger: silentLogger }),
          (error) => error.message.includes('Required AI2 index') && error.message.includes(collectionName)
            && !error.message.includes('migrate:notif3'));
        });
      }
    }
  });
}

test('production startup verifies all 23 indexes, including COMM7 and all three AI2 collections', async (t) => {
  const config = require('../src/config/required-indexes');
  const modelSets = [
    ['users/user.model', config.REQUIRED_INDEXES],
    ['moderator-applications/moderator-application.model', config.MODERATOR_APPLICATION_REQUIRED_INDEXES],
    ['notifications/notification.model', config.NOTIFICATION_REQUIRED_INDEXES],
    ['push-installations/push-installation.model', config.PUSH_INSTALLATION_REQUIRED_INDEXES],
    ['notifications/notification-delivery.model', config.NOTIFICATION_DELIVERY_REQUIRED_INDEXES],
    ['assistant/assistant-conversation.model', config.ASSISTANT_CONVERSATION_REQUIRED_INDEXES],
    ['assistant/assistant-message.model', config.ASSISTANT_MESSAGE_REQUIRED_INDEXES],
    ['assistant/assistant-request.model', config.ASSISTANT_REQUEST_REQUIRED_INDEXES],
    ['community/community-feed-snapshot.model', config.COMMUNITY_FEED_SNAPSHOT_REQUIRED_INDEXES],
  ];
  const reads = [];
  for (const [moduleName, specs] of modelSets) {
    const model = require(`../src/modules/${moduleName}`);
    t.mock.method(model.collection, 'listIndexes', () => {
      reads.push(moduleName);
      return { toArray: async () => specs.map((spec) => ({ name: spec.name, key: Object.fromEntries(spec.key),
        unique: spec.unique, partialFilterExpression: spec.partialFilterExpression,
        ...(spec.expireAfterSeconds !== null ? { expireAfterSeconds: spec.expireAfterSeconds } : {}) })) };
    });
    for (const method of ['createIndex', 'createIndexes', 'dropIndex', 'dropIndexes']) {
      t.mock.method(model.collection, method, () => { throw new Error('startup must never write'); });
    }
  }
  const lines = [];
  await verifyRequiredIndexes({ logger: { log: (line) => lines.push(line) } });
  assert.deepEqual(reads, modelSets.map(([moduleName]) => moduleName));
  assert.deepEqual(lines, ['[database] verified 23 required index(es) across required collections']);
});

test('all 14 NOTIF3 indexes reject hidden/non-simple drift and accept effective simple collation', async () => {
  const config = require('../src/config/required-indexes');
  for (const specs of [config.REQUIRED_INDEXES, config.MODERATOR_APPLICATION_REQUIRED_INDEXES,
    config.NOTIFICATION_REQUIRED_INDEXES, config.PUSH_INSTALLATION_REQUIRED_INDEXES,
    config.NOTIFICATION_DELIVERY_REQUIRED_INDEXES]) {
    const indexes = specs.map((spec) => ({ name: spec.name, key: Object.fromEntries(spec.key),
      unique: spec.unique, partialFilterExpression: spec.partialFilterExpression,
      ...(spec.expireAfterSeconds !== null ? { expireAfterSeconds: spec.expireAfterSeconds } : {}) }));
    for (const position of indexes.keys()) {
      await assert.rejects(config.verifyCollectionIndexes(fakeCollection([
        ...indexes, { ...indexes[position], name: 'alternate_locale', collation: { locale: 'en', strength: 2 } },
      ]), specs), /conflicting same-key index/);
      for (const drift of [{ collation: { locale: 'en', strength: 2 } }, { hidden: true }]) {
        await assert.rejects(config.verifyCollectionIndexes(fakeCollection(indexes.map((entry, index) =>
          index === position ? { ...entry, ...drift } : entry)), specs), /collation|visible/);
      }
    }
    await config.verifyCollectionIndexes(fakeCollection(indexes), specs);
    await config.verifyCollectionIndexes(fakeCollection(indexes.map((entry) =>
      ({ ...entry, collation: { locale: 'simple' }, hidden: false }))), specs);
  }
});

// The exact shape MongoDB reports for the index the migration creates.
function validIndex() {
  return {
    v: 2,
    name: 'uniq_auth_identity_provider_subject',
    key: { 'authIdentities.provider': 1, 'authIdentities.subject': 1 },
    unique: true,
    partialFilterExpression: {
      'authIdentities.provider': { $exists: true },
      'authIdentities.subject': { $exists: true },
    },
  };
}

// A read-only stub: every write entry point throws, so a verifier that tried to
// create or repair an index would fail the test rather than pass it silently.
function fakeCollection(indexes, { onListIndexes, collectionName = 'users' } = {}) {
  const forbidden = (name) => () => {
    throw new Error(`verifier must never call ${name}`);
  };
  return {
    collectionName,
    listIndexes() {
      if (onListIndexes) onListIndexes();
      return { toArray: async () => indexes };
    },
    createIndex: forbidden('createIndex'),
    createIndexes: forbidden('createIndexes'),
    dropIndex: forbidden('dropIndex'),
    dropIndexes: forbidden('dropIndexes'),
    ensureIndex: forbidden('ensureIndex'),
  };
}

function validNotificationIndexes() {
  return NOTIFICATION_REQUIRED_INDEXES.map((required) => ({
    name: required.name,
    key: Object.fromEntries(required.key),
    ...(required.unique ? { unique: true } : {}),
    ...(required.expireAfterSeconds !== null ? { expireAfterSeconds: required.expireAfterSeconds } : {}),
  }));
}

function validPushInstallationIndexes() {
  return PUSH_INSTALLATION_REQUIRED_INDEXES.map((required) => ({
    name: required.name,
    key: Object.fromEntries(required.key),
    ...(required.unique ? { unique: true } : {}),
    ...(required.partialFilterExpression ? { partialFilterExpression: required.partialFilterExpression } : {}),
  }));
}

test('startup verifies the exact four PushInstallation indexes read-only', async () => {
  await verifyRequiredIndexes({
    collection: fakeCollection([{ name: '_id_', key: { _id: 1 } }, validIndex()]),
    pushInstallationCollection: fakeCollection(validPushInstallationIndexes(), { collectionName: 'pushinstallations' }),
    logger: silentLogger,
  });
  assert.equal(PUSH_INSTALLATION_REQUIRED_INDEXES.length, 4);
  assert.deepEqual(PUSH_INSTALLATION_REQUIRED_INDEXES[3], {
    name: 'push_installation_recipient_token_census',
    key: [
      ['recipientId', 1], ['provider', 1], ['status', 1],
      ['expoPushToken', 1], ['_id', 1],
    ],
    unique: false, partialFilterExpression: null, expireAfterSeconds: null,
  });
});

test('startup registers all three private NotificationDelivery indexes read-only', async () => {
  const indexes = NOTIFICATION_DELIVERY_REQUIRED_INDEXES.map((required) => ({
    name: required.name, key: Object.fromEntries(required.key),
    ...(required.unique ? { unique: true } : {}),
    ...(required.expireAfterSeconds !== null ? { expireAfterSeconds: required.expireAfterSeconds } : {}),
  }));
  await verifyRequiredIndexes({
    collection: fakeCollection([{ name: '_id_', key: { _id: 1 } }, validIndex()]),
    notificationDeliveryCollection: fakeCollection(indexes, { collectionName: 'notificationdeliveries' }),
    logger: silentLogger,
  });
  indexes[1].key = { nextAttemptAt: 1, status: 1, leaseUntil: 1, _id: 1 };
  await assert.rejects(() => verifyRequiredIndexes({
    collection: fakeCollection([{ name: '_id_', key: { _id: 1 } }, validIndex()]),
    notificationDeliveryCollection: fakeCollection(indexes, { collectionName: 'notificationdeliveries' }),
    logger: silentLogger,
  }), /Required index/);
});

test('startup rejects PushInstallation partial, uniqueness, key-order, sparse, and TTL drift', async () => {
  const mutations = [
    (indexes) => { indexes[0].unique = false; },
    (indexes) => { indexes[1].partialFilterExpression = { status: 'active' }; },
    (indexes) => { indexes[2].key = { status: 1, recipientId: 1, sessionId: 1 }; },
    (indexes) => { indexes[0].sparse = true; },
    (indexes) => { indexes[2].expireAfterSeconds = 60; },
    (indexes) => { indexes[3].key = { provider: 1, recipientId: 1, status: 1, expoPushToken: 1, _id: 1 }; },
  ];
  for (const mutate of mutations) {
    const indexes = validPushInstallationIndexes();
    mutate(indexes);
    await assert.rejects(() => verifyRequiredIndexes({
      collection: fakeCollection([{ name: '_id_', key: { _id: 1 } }, validIndex()]),
      pushInstallationCollection: fakeCollection(indexes, { collectionName: 'pushinstallations' }),
      logger: silentLogger,
    }), /Required index/);
  }
});

test('startup verifies the exact four migration-owned Notification indexes read-only', async () => {
  const notificationCollection = fakeCollection(validNotificationIndexes(), { collectionName: 'notifications' });
  await verifyRequiredIndexes({
    collection: fakeCollection([{ name: '_id_', key: { _id: 1 } }, validIndex()]),
    notificationCollection,
    logger: silentLogger,
  });
  assert.equal(NOTIFICATION_REQUIRED_INDEXES.length, 4);
});

test('startup rejects Notification key order, uniqueness, TTL, partial, and sparse drift', async () => {
  const mutations = [
    (indexes) => { indexes[0].key = { archivedAt: 1, recipientId: 1, createdAt: -1, _id: -1 }; },
    (indexes) => { indexes[2].unique = false; },
    (indexes) => { indexes[3].expireAfterSeconds = 60; },
    (indexes) => { indexes[1].partialFilterExpression = { readAt: null }; },
    (indexes) => { indexes[0].sparse = true; },
  ];
  for (const mutate of mutations) {
    const indexes = validNotificationIndexes();
    mutate(indexes);
    await assert.rejects(() => verifyRequiredIndexes({
      collection: fakeCollection([{ name: '_id_', key: { _id: 1 } }, validIndex()]),
      notificationCollection: fakeCollection(indexes, { collectionName: 'notifications' }),
      logger: silentLogger,
    }), /Required index/);
  }
});

function verify(indexes, options) {
  return verifyRequiredIndexes({
    collection: fakeCollection(indexes, options),
    logger: silentLogger,
  });
}

test('the verifier accepts the exact required index', async () => {
  await verify([{ name: '_id_', key: { _id: 1 } }, validIndex()]);
});

test('startup rejects a non-default collation or hidden required index', async () => {
  for (const incompatible of [
    { collation: { locale: 'en', strength: 2 } },
    { hidden: true },
  ]) {
    await assert.rejects(
      () => verify([
        { name: '_id_', key: { _id: 1 } },
        { ...validIndex(), ...incompatible },
      ]),
      /collation|visible to query planning/
    );
  }
});

test('startup accepts an explicit simple collation as the default index contract', async () => {
  await verify([
    { name: '_id_', key: { _id: 1 } },
    { ...validIndex(), collation: { locale: 'simple' } },
  ]);
});

test('the required shape matches the index the migration actually creates', () => {
  const [required] = REQUIRED_INDEXES;
  assert.equal(required.name, AUTH_IDENTITY_INDEX_OPTIONS.name);
  assert.equal(required.unique, AUTH_IDENTITY_INDEX_OPTIONS.unique);
  assert.deepEqual(required.key.map(([field]) => field), Object.keys(AUTH_IDENTITY_INDEX_SPEC));
  assert.deepEqual(
    required.key.map(([, direction]) => direction),
    Object.values(AUTH_IDENTITY_INDEX_SPEC)
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(required.partialFilterExpression)),
    AUTH_IDENTITY_INDEX_OPTIONS.partialFilterExpression
  );
});

test('the verifier rejects a missing index', async () => {
  await assert.rejects(
    () => verify([{ name: '_id_', key: { _id: 1 } }]),
    /Required index "uniq_auth_identity_provider_subject".*is missing/s
  );
});

test('the verifier rejects a wrong key specification', async () => {
  const wrongField = { ...validIndex(), key: { 'authIdentities.provider': 1, email: 1 } };
  const wrongDirection = {
    ...validIndex(),
    key: { 'authIdentities.provider': 1, 'authIdentities.subject': -1 },
  };
  const extraKey = {
    ...validIndex(),
    key: { 'authIdentities.provider': 1, 'authIdentities.subject': 1, email: 1 },
  };

  for (const index of [wrongField, wrongDirection, extraKey]) {
    await assert.rejects(() => verify([index]), /must be keyed exactly/);
  }
});

test('the verifier rejects a reversed key order even though the fields match', async () => {
  const reversed = {
    ...validIndex(),
    key: { 'authIdentities.subject': 1, 'authIdentities.provider': 1 },
  };
  await assert.rejects(() => verify([reversed]), /must be keyed exactly/);
});

test('the verifier rejects a non-unique index', async () => {
  const notUnique = { ...validIndex() };
  delete notUnique.unique;
  await assert.rejects(() => verify([notUnique]), /must be unique: true, found unique: false/);
  await assert.rejects(
    () => verify([{ ...validIndex(), unique: false }]),
    /must be unique: true, found unique: false/
  );
});

test('the verifier rejects a missing or wrong partial filter', async () => {
  const noFilter = { ...validIndex() };
  delete noFilter.partialFilterExpression;
  const wrongFilter = {
    ...validIndex(),
    partialFilterExpression: { 'authIdentities.provider': { $exists: true } },
  };
  const wrongOperator = {
    ...validIndex(),
    partialFilterExpression: {
      'authIdentities.provider': { $exists: true },
      'authIdentities.subject': { $type: 'string' },
    },
  };

  for (const index of [noFilter, wrongFilter, wrongOperator]) {
    await assert.rejects(() => verify([index]), /must carry the partial filter/);
  }
});

test('the partial filter comparison ignores only key order, not content', async () => {
  const reorderedFilter = {
    ...validIndex(),
    partialFilterExpression: {
      'authIdentities.subject': { $exists: true },
      'authIdentities.provider': { $exists: true },
    },
  };
  await verify([reorderedFilter]);
});

test('the verifier reads the catalogue exactly once and never writes', async () => {
  let listCalls = 0;
  await verify([validIndex()], { onListIndexes: () => (listCalls += 1) });
  assert.equal(listCalls, 1);

  // The stub throws on every index-mutating method, so reaching here proves
  // none was called on the accepting path. Prove it for a rejecting path too:
  // a malformed index must fail startup, not trigger a repair.
  await assert.rejects(() => verify([{ ...validIndex(), unique: false }]), /must be unique/);
});

test('an unreadable index catalogue fails startup rather than being assumed safe', async () => {
  const collection = {
    collectionName: 'users',
    listIndexes() {
      return {
        toArray: async () => {
          throw Object.assign(new Error('ns does not exist: wecooked.users'), { code: 26 });
        },
      };
    },
  };

  await assert.rejects(
    () => verifyRequiredIndexes({ collection, logger: silentLogger }),
    /Could not read indexes on collection "users".*ns does not exist/s
  );
});

test('a successful verification logs one non-sensitive summary line', async () => {
  const lines = [];
  await verifyRequiredIndexes({
    collection: fakeCollection([validIndex()]),
    logger: { log: (line) => lines.push(line) },
  });
  assert.deepEqual(lines, ['[database] verified 1 required index(es) on "users"']);
});

test('startup registration verifies both ModeratorApplication indexes read-only', async () => {
  const writes = [];
  const moderatorApplicationCollection = {
    collectionName: 'moderatorapplications',
    listIndexes() {
      return {
        toArray: async () => [
          {
            name: 'uniq_pending_moderator_application_per_user',
            key: { userId: 1 },
            unique: true,
            partialFilterExpression: { status: 'pending' },
          },
          {
            name: 'moderator_application_queue',
            key: { status: 1, createdAt: -1, _id: -1 },
          },
        ],
      };
    },
    createIndex: (...args) => writes.push(args),
    dropIndex: (...args) => writes.push(args),
  };
  const lines = [];
  await verifyRequiredIndexes({
    collection: fakeCollection([validIndex()]),
    moderatorApplicationCollection,
    logger: { log: (line) => lines.push(line) },
  });
  assert.equal(MODERATOR_APPLICATION_REQUIRED_INDEXES.length, 2);
  assert.deepEqual(writes, []);
  assert.deepEqual(lines, [
    '[database] verified 3 required index(es) across required collections',
  ]);
});
