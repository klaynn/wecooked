process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { MODERATOR_STATEMENT_RETENTION_DAYS } = require('@wecooked/contracts');
const ModeratorApplication = require('../src/modules/moderator-applications/moderator-application.model');
const repository = require('../src/modules/moderator-applications/moderator-application.repository');
const retention = require('../src/modules/moderator-applications/statement-retention');
const { toAdminApplication } = require('../src/modules/moderator-applications/moderator-application.serializer');
const purge = require('../scripts/purge-moderator-statements');

const NOW = new Date('2026-10-20T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

test('answers are kept for ninety days after the decision', () => {
  assert.equal(MODERATOR_STATEMENT_RETENTION_DAYS, 90);
  assert.equal(retention.retentionCutoff(NOW).toISOString(), '2026-07-22T12:00:00.000Z');
  assert.equal(retention.retentionCutoff(NOW, 1).getTime(), NOW.getTime() - DAY);
});

test('the erase targets only decided applications past the cutoff that still hold an answer', async (t) => {
  let call;
  t.mock.method(ModeratorApplication, 'updateMany', async (...args) => { call = args; return { modifiedCount: 3 }; });
  const result = await retention.eraseExpiredStatements({ now: NOW });

  assert.deepEqual(call[0], {
    status: { $in: ['approved', 'rejected'] },
    reviewedAt: { $lt: new Date('2026-07-22T12:00:00.000Z') },
    statement: { $exists: true },
  });
  assert.deepEqual(call[1], { $unset: { statement: 1 }, $set: { statementErasedAt: NOW } });
  assert.equal(result.erased, 3);
  // A pending application can never match: it has no decision and 'pending' is not listed.
  assert.equal(call[0].status.$in.includes('pending'), false);
});

test('the erase reports zero when nothing is due and tolerates an empty driver result', async (t) => {
  t.mock.method(ModeratorApplication, 'updateMany', async () => ({ modifiedCount: 0 }));
  assert.equal((await retention.eraseExpiredStatements({ now: NOW })).erased, 0);
  t.mock.method(repository, 'eraseDecidedStatements', async () => undefined);
  assert.equal((await retention.eraseExpiredStatements({ now: NOW })).erased, 0);
});

test('the schema records when an answer was erased, and the admin payload explains the gap', () => {
  assert.equal(ModeratorApplication.schema.path('statementErasedAt').instance, 'Date');
  const erased = new Date('2026-10-01T00:00:00Z');
  const application = (extra) => toAdminApplication({
    _id: 'a1', status: 'approved', createdAt: NOW, userId: { _id: 'u1', name: 'M', email: 'm@gmail.com', role: 'moderator' }, ...extra,
  });
  assert.equal(application({ statementErasedAt: erased }).statement, null);
  assert.equal(application({ statementErasedAt: erased }).statementErasedAt, erased);
  assert.equal(application({}).statementErasedAt, null);
  assert.equal(application({ statement: 'Still here and long enough to keep.' }).statement, 'Still here and long enough to keep.');
});

// ---- the daily job ---------------------------------------------------------------

function fakeLogger() {
  const lines = { log: [], error: [] };
  return { lines, log: (...a) => lines.log.push(a.join(' ')), error: (...a) => lines.error.push(a) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the job runs after the first delay, then on every interval, and logs only counts', async () => {
  const logger = fakeLogger();
  let runs = 0;
  const job = retention.startStatementRetentionJob({
    run: async () => { runs += 1; return { erased: runs === 1 ? 2 : 0 }; },
    firstRunDelayMs: 5, intervalMs: 10, logger,
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  job.stop();
  const after = runs;
  assert.ok(after >= 2, `expected repeated runs, got ${after}`);
  assert.deepEqual(logger.lines.log, ['[moderator-applications] erased 2 expired application statement(s)']);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(runs, after, 'no run happens after stop()');
});

test('a failing run is logged without details and retried; it never throws out of the job', async () => {
  const logger = fakeLogger();
  let runs = 0;
  const job = retention.startStatementRetentionJob({
    run: async () => { runs += 1; if (runs === 1) throw Object.assign(new Error('mongo at 10.0.0.1 down'), { name: 'MongoError' }); return { erased: 0 }; },
    firstRunDelayMs: 1, intervalMs: 5, logger,
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  job.stop();
  assert.ok(runs >= 2, 'the job keeps going after a failure');
  assert.equal(logger.lines.error.length, 1);
  assert.deepEqual(logger.lines.error[0][1], { errorName: 'MongoError' });
  assert.equal(JSON.stringify(logger.lines.error).includes('10.0.0.1'), false);
});

test('a run that is still going is never overlapped by the next tick', async () => {
  let active = 0;
  let overlapped = false;
  const job = retention.startStatementRetentionJob({
    run: async () => {
      active += 1;
      if (active > 1) overlapped = true;
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
      return { erased: 0 };
    },
    firstRunDelayMs: 1, intervalMs: 1, logger: fakeLogger(),
  });
  await new Promise((resolve) => setTimeout(resolve, 80));
  job.stop();
  await settle();
  assert.equal(overlapped, false);
});

test('stopping before the first run prevents it entirely', async () => {
  let runs = 0;
  const job = retention.startStatementRetentionJob({ run: async () => { runs += 1; return { erased: 0 }; }, firstRunDelayMs: 10, logger: fakeLogger() });
  job.stop();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(runs, 0);
});

// ---- the manual script -------------------------------------------------------------

test('the script defaults to a dry run that counts but never writes or prints an answer', async () => {
  const logger = fakeLogger();
  const written = [];
  const collection = {
    countDocuments: async (filter) => { assert.deepEqual(filter, purge.eligibleFilter(retention.retentionCutoff(NOW))); return 4; },
    updateMany: async () => { written.push('write'); return { modifiedCount: 4 }; },
  };
  const result = await purge.runPurge({ collection, now: NOW, logger });
  assert.deepEqual(result, { applied: false, eligible: 4 });
  assert.deepEqual(written, []);
  assert.ok(logger.lines.log.some((line) => line.includes('mode=dry-run')));
  assert.ok(logger.lines.log.some((line) => line.includes('eligible=4')));
});

test('--apply erases through the same filter and reports how many', async () => {
  const logger = fakeLogger();
  let update;
  const collection = {
    countDocuments: async () => 2,
    updateMany: async (filter, change) => { update = { filter, change }; return { modifiedCount: 2 }; },
  };
  const result = await purge.runPurge({ collection, now: NOW, apply: true, logger });
  assert.deepEqual(result, { applied: true, eligible: 2, modified: 2 });
  assert.deepEqual(update.filter, purge.eligibleFilter(retention.retentionCutoff(NOW)));
  assert.deepEqual(update.change, { $unset: { statement: 1 }, $set: { statementErasedAt: NOW } });
});

test('the script accepts only --apply and connects and disconnects around the work', async () => {
  assert.deepEqual(purge.parseArgs([]), { apply: false });
  assert.deepEqual(purge.parseArgs(['--apply']), { apply: true });
  for (const bad of [['--force'], ['--apply', '--apply'], ['apply']]) {
    assert.throws(() => purge.parseArgs(bad), /Usage/);
  }
  const events = [];
  await purge.runCommand({
    argv: [],
    loadEnvironment: () => ({ mongodbUri: 'mongodb://example' }),
    connect: async () => events.push('connect'),
    disconnect: async () => events.push('disconnect'),
    getCollection: () => ({ countDocuments: async () => 0 }),
    logger: fakeLogger(),
  });
  assert.deepEqual(events, ['connect', 'disconnect']);
  // A failed run still disconnects.
  const failures = [];
  await assert.rejects(purge.runCommand({
    argv: [],
    loadEnvironment: () => ({ mongodbUri: 'x' }),
    connect: async () => failures.push('connect'),
    disconnect: async () => failures.push('disconnect'),
    getCollection: () => ({ countDocuments: async () => { throw new Error('boom'); } }),
    logger: fakeLogger(),
  }), /boom/);
  assert.deepEqual(failures, ['connect', 'disconnect']);
});
