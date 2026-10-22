process.env.NODE_ENV = 'test';
process.env.PORT = '4092';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const service = require('../src/modules/moderator-applications/moderator-application.service');
const applicationRepository = require('../src/modules/moderator-applications/moderator-application.repository');
const userRepository = require('../src/modules/users/user.repository');
const auditLogRepository = require('../src/modules/audit/audit-log.repository');
const auditService = require('../src/modules/audit/audit.service');
const { AppError } = require('../src/shared/errors/app-error');

const USER_ID = '507f1f77bcf86cd799439201';
const ADMIN_ID = '507f1f77bcf86cd799439202';
const APPLICATION_ID = '507f1f77bcf86cd799439203';
const ADMIN_SESSION_ID = '507f1f77bcf86cd799439204';
const NOW = new Date('2026-09-16T12:00:00.000Z');
const VALID_APPLICATION = Object.freeze({
  statement: 'I have cooked Filipino home food for ten years and keep a small recipe notebook.',
  guidelinesAccepted: true,
});

test.beforeEach((t) => {
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (fn, options) => {
      assert.deepEqual(options.writeConcern, { w: 'majority' });
      return fn();
    }, endSession: async () => {},
  }));
  t.mock.method(userRepository, 'findPrivilegedActor', async () => ({
    _id: ADMIN_ID, role: 'admin',
  }));
  t.mock.method(auditLogRepository, 'create', async (row) => row);
});

function eligibleUser(overrides = {}) {
  return {
    _id: USER_ID,
    role: 'user',
    status: 'active',
    emailVerified: true,
    passwordHash: 'bcrypt-hash',
    ...overrides,
  };
}

function application(overrides = {}) {
  return {
    _id: APPLICATION_ID,
    userId: USER_ID,
    status: 'pending',
    createdAt: new Date(),
    ...overrides,
  };
}

test('a normal duplicate pending application is a controlled conflict', async (t) => {
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => application());
  let created = false;
  t.mock.method(applicationRepository, 'createPending', async () => (created = true));
  await assert.rejects(
    () => service.apply(USER_ID, VALID_APPLICATION),
    (error) => error.code === 'MODERATOR_APPLICATION_ALREADY_PENDING' && error.statusCode === 409
  );
  assert.equal(created, false);
});

test('approved history does not block a demoted current user from applying immediately', async (t) => {
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () =>
    application({ status: 'approved', reviewedAt: NOW })
  );
  t.mock.method(applicationRepository, 'createPending', async () => application());
  const created = await service.apply(USER_ID, { ...VALID_APPLICATION, now: NOW });
  assert.equal(created.status, 'pending');
});

for (const { label, elapsed, allowed } of [
  { label: '23h59m59s after rejection', elapsed: service.MODERATOR_REAPPLICATION_COOLDOWN_MS - 1000, allowed: false },
  { label: 'exactly 24h after rejection', elapsed: service.MODERATOR_REAPPLICATION_COOLDOWN_MS, allowed: true },
  { label: 'more than 24h after rejection', elapsed: service.MODERATOR_REAPPLICATION_COOLDOWN_MS + 1000, allowed: true },
]) {
  test(`${label} is ${allowed ? 'allowed' : 'denied'}`, async (t) => {
    t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
    t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
    t.mock.method(applicationRepository, 'findLatestByUserId', async () =>
      application({
        status: 'rejected',
        reviewedAt: new Date(NOW.getTime() - elapsed),
      })
    );
    let createCalls = 0;
    t.mock.method(applicationRepository, 'createPending', async () => {
      createCalls += 1;
      return application();
    });

    if (allowed) {
      const created = await service.apply(USER_ID, { ...VALID_APPLICATION, now: NOW });
      assert.equal(created.status, 'pending');
      assert.equal(createCalls, 1);
    } else {
      await assert.rejects(
        () => service.apply(USER_ID, { ...VALID_APPLICATION, now: NOW }),
        (error) => {
          assert.equal(error.code, 'MODERATOR_APPLICATION_REAPPLY_COOLDOWN');
          assert.equal(error.statusCode, 429);
          assert.equal(
            error.message,
            'You can apply again after the reapplication cooldown ends.'
          );
          return true;
        }
      );
      assert.equal(createCalls, 0);
    }
  });
}

const actor = { reviewedBy: ADMIN_ID, actorSessionId: ADMIN_SESSION_ID };
// A refused approval is audited as its own failure row; this helper ignores it so
// "no decision audit" assertions still mean no success row was committed.
const auditRowsExceptRefusals = () => auditLogRepository.create.mock.calls
  .filter((call) => call.arguments[0].eventType !== 'admin.staff.application_approval_refused').length;

test('approval CAS, promotion, and signed event share one majority transaction', async (t) => {
  const build = t.mock.method(auditService, 'buildV2');
  const pending = application();
  t.mock.method(applicationRepository, 'findById', async () => pending);
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
  const order = [];
  const transaction = { withTransaction: async (fn, options) => {
    assert.deepEqual(options.writeConcern, { w: 'majority' });
    const result = await fn(); order.push('commit'); return result;
  }, endSession: async () => {} };
  mongoose.startSession.mock.mockImplementation(async () => {
    assert.equal(build.mock.callCount(), 1);
    order.push('start'); return transaction;
  });
  t.mock.method(applicationRepository, 'approvePending', async (_id, _decision, session) => {
    assert.equal(session, transaction); order.push('decision');
    return application({ status: 'approved' });
  });
  t.mock.method(userRepository, 'promoteEligibleUserToModerator', async (_id, session) => {
    assert.equal(session, transaction); order.push('promotion');
    return eligibleUser({ role: 'moderator' });
  });
  auditLogRepository.create.mock.mockImplementation(async (row, session) => {
    assert.equal(session, transaction); order.push('audit');
    assert.equal(row.schemaVersion, 2);
    assert.equal(row.eventType, 'admin.staff.moderator_approved');
    assert.equal(row.actorSessionId.toString(), ADMIN_SESSION_ID);
    assert.equal(row.metadata.applicationId.toString(), APPLICATION_ID);
    assert.equal(row.integrity.digest.length, 64);
    return row;
  });
  const result = await service.approve({ applicationId: APPLICATION_ID, ...actor });
  assert.equal(result.user.role, 'moderator');
  assert.deepEqual(order, ['start', 'decision', 'promotion', 'audit', 'commit']);
});

test('failed promotion aborts the approval decision without compensation or audit', async (t) => {
  t.mock.method(applicationRepository, 'findById', async () => application());
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
  let decision = 'pending';
  t.mock.method(applicationRepository, 'approvePending', async () => {
    decision = 'approved'; return application({ status: 'approved' });
  });
  t.mock.method(userRepository, 'promoteEligibleUserToModerator', async () => null);
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => { try { return await fn(); } catch (error) {
      decision = 'pending'; throw error;
    } }, endSession: async () => {},
  }));
  await assert.rejects(() => service.approve({ applicationId: APPLICATION_ID, ...actor }),
    { code: 'MODERATOR_APPLICATION_NOT_ELIGIBLE' });
  assert.equal(decision, 'pending');
  assert.equal(auditRowsExceptRefusals(), 0);
});

test('rejection appends only the winning decision without its private reason', async (t) => {
  t.mock.method(applicationRepository, 'findById', async () => application());
  t.mock.method(applicationRepository, 'rejectPending', async (_id, decision) =>
    application({ status: 'rejected', rejectionReason: decision.rejectionReason }));
  const result = await service.reject({ applicationId: APPLICATION_ID, ...actor,
    reason: 'private explanation' });
  assert.equal(result.status, 'rejected');
  const row = auditLogRepository.create.mock.calls[0].arguments[0];
  assert.equal(row.eventType, 'admin.staff.application_rejected');
  assert.equal(JSON.stringify(row).includes('private explanation'), false);
  assert.equal(auditLogRepository.create.mock.callCount(), 1);
});

test('successful demotion signs the exact fixed role transition', async (t) => {
  t.mock.method(userRepository, 'demoteModeratorToUser', async () =>
    eligibleUser({ role: 'user' }));
  const result = await service.demote({ userId: USER_ID, actorUserId: ADMIN_ID,
    actorSessionId: ADMIN_SESSION_ID });
  assert.equal(result.role, 'user');
  const row = auditLogRepository.create.mock.calls[0].arguments[0];
  assert.equal(row.schemaVersion, 2);
  assert.equal(row.eventType, 'admin.staff.moderator_demoted');
  assert.equal(row.targetId.toString(), USER_ID);
  assert.deepEqual(row.metadata, { fromRole: 'moderator', toRole: 'user' });
  assert.equal(row.integrity.digest.length, 64);
});

test('rejection audit failure aborts the pending decision', async (t) => {
  t.mock.method(applicationRepository, 'findById', async () => application());
  let status = 'pending';
  t.mock.method(applicationRepository, 'rejectPending', async () => {
    status = 'rejected'; return application({ status });
  });
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => { try { return await fn(); } catch (error) {
      status = 'pending'; throw error;
    } }, endSession: async () => {},
  }));
  auditLogRepository.create.mock.mockImplementation(async () => { throw Error('private'); });
  t.mock.method(console, 'error', () => {});
  await assert.rejects(() => service.reject({ applicationId: APPLICATION_ID,
    ...actor, reason: 'No' }), { statusCode: 503, code: 'AUDIT_WRITE_UNAVAILABLE' });
  assert.equal(status, 'pending');
});

test('approval audit failure aborts both decision and promotion', async (t) => {
  t.mock.method(applicationRepository, 'findById', async () => application());
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
  let status = 'pending';
  let role = 'user';
  t.mock.method(applicationRepository, 'approvePending', async () => {
    status = 'approved'; return application({ status });
  });
  t.mock.method(userRepository, 'promoteEligibleUserToModerator', async () => {
    role = 'moderator'; return eligibleUser({ role });
  });
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => { try { return await fn(); } catch (error) {
      status = 'pending'; role = 'user'; throw error;
    } }, endSession: async () => {},
  }));
  auditLogRepository.create.mock.mockImplementation(async () => { throw Error('private'); });
  t.mock.method(console, 'error', () => {});
  await assert.rejects(() => service.approve({ applicationId: APPLICATION_ID, ...actor }),
    { statusCode: 503, code: 'AUDIT_WRITE_UNAVAILABLE' });
  assert.equal(status, 'pending');
  assert.equal(role, 'user');
});

test('losing rejection and demotion produce no success event', async (t) => {
  t.mock.method(applicationRepository, 'findById', async () => application());
  t.mock.method(applicationRepository, 'rejectPending', async () => null);
  t.mock.method(userRepository, 'demoteModeratorToUser', async () => null);
  await assert.rejects(() => service.reject({ applicationId: APPLICATION_ID, ...actor,
    reason: 'No' }), { code: 'MODERATOR_APPLICATION_NOT_PENDING' });
  await assert.rejects(() => service.demote({ userId: USER_ID, actorUserId: ADMIN_ID,
    actorSessionId: ADMIN_SESSION_ID }), { code: 'MODERATOR_TARGET_INVALID' });
  assert.equal(auditLogRepository.create.mock.callCount(), 0);
});

test('demotion audit failure aborts the role change and returns 503', async (t) => {
  let role = 'moderator';
  t.mock.method(userRepository, 'demoteModeratorToUser', async () => {
    role = 'user'; return eligibleUser({ role });
  });
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => { try { return await fn(); } catch (error) {
      role = 'moderator'; throw error;
    } }, endSession: async () => {},
  }));
  auditLogRepository.create.mock.mockImplementation(async () => { throw Error('private'); });
  t.mock.method(console, 'error', () => {});
  await assert.rejects(() => service.demote({ userId: USER_ID, actorUserId: ADMIN_ID,
    actorSessionId: ADMIN_SESSION_ID }), { statusCode: 503, code: 'AUDIT_WRITE_UNAVAILABLE' });
  assert.equal(role, 'moderator');
});

test('driver callback retry reuses the preallocated audit id', async (t) => {
  const build = t.mock.method(auditService, 'buildV2');
  t.mock.method(userRepository, 'demoteModeratorToUser', async () => eligibleUser({ role: 'user' }));
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => { await fn(); return fn(); }, endSession: async () => {},
  }));
  await service.demote({ userId: USER_ID, actorUserId: ADMIN_ID,
    actorSessionId: ADMIN_SESSION_ID });
  const calls = auditLogRepository.create.mock.calls;
  assert.equal(calls.length, 2);
  assert.equal(calls[0].arguments[0], calls[1].arguments[0]);
  assert.equal(String(calls[0].arguments[0]._id), String(calls[1].arguments[0]._id));
  assert.equal(build.mock.callCount(), 1);
});

test('fresh staff authority denial occurs before any decision or audit write', async (t) => {
  t.mock.method(applicationRepository, 'findById', async () => application());
  const reject = t.mock.method(applicationRepository, 'rejectPending', async () =>
    application({ status: 'rejected' }));
  userRepository.findPrivilegedActor.mock.mockImplementation(async () => {
    throw new AppError('Forbidden.', { code: 'FORBIDDEN', statusCode: 403 });
  });
  await assert.rejects(() => service.reject({ applicationId: APPLICATION_ID,
    ...actor, reason: 'No' }), { code: 'FORBIDDEN' });
  assert.equal(reject.mock.callCount(), 0);
  assert.equal(auditLogRepository.create.mock.callCount(), 0);
});

test('unknown staff commit returns indeterminate 503 without a second mutation', async (t) => {
  const demote = t.mock.method(userRepository, 'demoteModeratorToUser', async () =>
    eligibleUser({ role: 'user' }));
  mongoose.startSession.mock.mockImplementation(async () => ({
    withTransaction: async (fn) => { await fn(); throw {
      hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult',
    }; }, endSession: async () => {},
  }));
  t.mock.method(console, 'error', () => {});
  const signals = t.mock.method(auditService, 'signal', () => {});
  await assert.rejects(() => service.demote({ userId: USER_ID, actorUserId: ADMIN_ID,
    actorSessionId: ADMIN_SESSION_ID }), { statusCode: 503, code: 'AUDIT_TXN_INDETERMINATE' });
  assert.equal(demote.mock.callCount(), 1);
  assert.equal(auditLogRepository.create.mock.callCount(), 1);
  assert.deepEqual(signals.mock.calls[0].arguments, ['AUDIT_TXN_UNKNOWN', 'STAFF_MODERATOR_DEMOTE']);
});

for (const operation of ['approve', 'reject', 'demote']) {
  test(`${operation} signing failure prevents all business writes and emits one redacted signal`, async (t) => {
    t.mock.method(applicationRepository, 'findById', async () => application());
    t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
    const writes = [
      t.mock.method(applicationRepository, 'approvePending', async () => application()),
      t.mock.method(applicationRepository, 'rejectPending', async () => application()),
      t.mock.method(userRepository, 'promoteEligibleUserToModerator', async () => eligibleUser()),
      t.mock.method(userRepository, 'demoteModeratorToUser', async () => eligibleUser()),
    ];
    const emitted = t.mock.method(console, 'error', () => {});
    const signals = t.mock.method(auditService, 'signal');
    t.mock.method(auditService, 'buildV2', () => { throw Error('private key/reason/credentials'); });
    const args = operation === 'demote' ? { userId: USER_ID, actorUserId: ADMIN_ID, actorSessionId: ADMIN_SESSION_ID }
      : { applicationId: APPLICATION_ID, ...actor, reason: 'private reason' };
    await assert.rejects(() => service[operation](args), {
      statusCode: 503, code: 'AUDIT_WRITE_UNAVAILABLE', message: 'Audit transaction is unavailable.',
    });
    assert.equal(mongoose.startSession.mock.callCount(), 0);
    assert.equal(writes.every((write) => write.mock.callCount() === 0), true);
    assert.equal(auditLogRepository.create.mock.callCount(), 0);
    assert.equal(signals.mock.callCount(), 1);
    const operationCode = { approve: 'STAFF_APPLICATION_APPROVE',
      reject: 'STAFF_APPLICATION_REJECT', demote: 'STAFF_MODERATOR_DEMOTE' }[operation];
    assert.deepEqual(signals.mock.calls[0].arguments, ['AUDIT_WRITE_FAILED', operationCode]);
    // Mock call records include `this` (the service and its event definitions).
    // Verify the actual signal arguments and emitted stderr, not mock metadata.
    assert.equal(/private|credentials|reason/i.test(JSON.stringify(signals.mock.calls[0].arguments)), false);
    assert.equal(emitted.mock.callCount(), 1);
    const output = emitted.mock.calls[0].arguments;
    assert.equal(output.length, 1);
    const signal = JSON.parse(output[0]);
    assert.deepEqual(Object.keys(signal).sort(), ['code', 'count', 'operation', 'timeBucket']);
    assert.equal(signal.code, 'AUDIT_WRITE_FAILED');
    assert.equal(signal.operation, operationCode);
    assert.equal(signal.count, 1);
    assert.equal(new Date(signal.timeBucket).toISOString(), signal.timeBucket);
    assert.equal(/private|credentials|reason|507f1f77/i.test(JSON.stringify(output)), false);
  });
}

test('known invalid applicant opens no business session', async (t) => {
  t.mock.method(applicationRepository, 'findById', async () => application());
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser({ emailVerified: false }));
  await assert.rejects(() => service.approve({ applicationId: APPLICATION_ID, ...actor }),
    { code: 'MODERATOR_APPLICATION_EMAIL_UNVERIFIED' });
  assert.equal(mongoose.startSession.mock.callCount(), 0);
});

for (const operation of ['approve', 'reject', 'demote']) {
  for (const fault of ['unknown commit', 'known abort', 'revoked session']) {
    test(`${operation}: ${fault} never replays or compensates the mutation`, async (t) => {
      const state = { status: 'pending', role: operation === 'demote' ? 'moderator' : 'user' };
      const initial = { ...state };
      t.mock.method(applicationRepository, 'findById', async () => application());
      t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
      const approve = t.mock.method(applicationRepository, 'approvePending', async () => {
        state.status = 'approved'; return application({ status: state.status });
      });
      const reject = t.mock.method(applicationRepository, 'rejectPending', async () => {
        state.status = 'rejected'; return application({ status: state.status });
      });
      const promote = t.mock.method(userRepository, 'promoteEligibleUserToModerator', async () => {
        state.role = 'moderator'; return eligibleUser({ role: state.role });
      });
      const demote = t.mock.method(userRepository, 'demoteModeratorToUser', async () => {
        state.role = 'user'; return eligibleUser({ role: state.role });
      });
      const lookup = t.mock.method(auditLogRepository, 'findMany', async () => { throw Error('no recovery lookup'); });
      const signals = t.mock.method(auditService, 'signal', () => {});
      let callbackCount = 0;
      let committedAudit = null;
      const transaction = {
        withTransaction: async (fn, options) => {
          assert.deepEqual(options, { writeConcern: { w: 'majority' } });
          callbackCount += 1;
          await fn();
          if (fault === 'unknown commit') {
            // Model a real commit with a lost acknowledgment. Do not undo it.
            committedAudit = auditLogRepository.create.mock.calls[0].arguments[0];
            throw Object.assign(new Error('private lost response'), {
              hasErrorLabel: label => label === 'UnknownTransactionCommitResult',
            });
          }
          Object.assign(state, initial); // Known abort discards every staged domain change.
          throw Error('private known abort');
        },
        endSession: async () => { throw Error('private cleanup'); },
      };
      mongoose.startSession.mock.mockImplementation(async () => transaction);
      userRepository.findPrivilegedActor.mock.mockImplementation(async (...args) => {
        assert.deepEqual(args, [ADMIN_ID, ADMIN_SESSION_ID, 'staff.manage', transaction]);
        if (fault === 'revoked session') throw new AppError('Session is no longer valid.', {
          statusCode: 401, code: 'AUTH_SESSION_INVALID',
        });
        return { _id: ADMIN_ID, role: 'admin' };
      });
      auditLogRepository.create.mock.mockImplementation(async (row, session) => {
        assert.equal(session, transaction);
        return row;
      });
      const args = operation === 'demote'
        ? { userId: USER_ID, actorUserId: ADMIN_ID, actorSessionId: ADMIN_SESSION_ID }
        : { applicationId: APPLICATION_ID, ...actor, reason: 'private rejection' };
      const expected = fault === 'revoked session'
        ? { statusCode: 401, code: 'AUTH_SESSION_INVALID' }
        : { statusCode: 503, code: fault === 'unknown commit'
          ? 'AUDIT_TXN_INDETERMINATE' : 'AUDIT_WRITE_UNAVAILABLE' };
      await assert.rejects(() => service[operation](args), expected);
      assert.equal(callbackCount, 1);
      assert.equal(mongoose.startSession.mock.callCount(), 1);
      const wrote = fault !== 'revoked session' ? 1 : 0;
      assert.equal(approve.mock.callCount(), operation === 'approve' ? wrote : 0);
      assert.equal(promote.mock.callCount(), operation === 'approve' ? wrote : 0);
      assert.equal(reject.mock.callCount(), operation === 'reject' ? wrote : 0);
      assert.equal(demote.mock.callCount(), operation === 'demote' ? wrote : 0);
      assert.equal(auditLogRepository.create.mock.callCount(), wrote);
      assert.equal(lookup.mock.callCount(), 0);
      if (fault === 'unknown commit') {
        assert.ok(committedAudit);
        assert.equal(state.status, operation === 'demote' ? 'pending'
          : operation === 'approve' ? 'approved' : 'rejected');
        assert.equal(state.role, operation === 'approve' ? 'moderator' : 'user');
      } else {
        assert.equal(committedAudit, null);
        assert.deepEqual(state, initial);
      }
      assert.deepEqual(signals.mock.calls.map(call => call.arguments), fault === 'revoked session' ? []
        : [[fault === 'unknown commit' ? 'AUDIT_TXN_UNKNOWN' : 'AUDIT_WRITE_FAILED', {
          approve: 'STAFF_APPLICATION_APPROVE', reject: 'STAFF_APPLICATION_REJECT', demote: 'STAFF_MODERATOR_DEMOTE',
        }[operation]]]);
    });
  }
}

for (const change of [{ status: 'suspended' }, { role: 'moderator' },
  { emailVerified: false }, { passwordHash: null }]) {
  test(`approval rechecks applicant ${Object.keys(change)[0]} inside the transaction`, async (t) => {
    t.mock.method(applicationRepository, 'findById', async () => application());
    let reads = 0;
    t.mock.method(userRepository, 'findModeratorApplicantById', async () =>
      eligibleUser(++reads === 1 ? {} : change));
    const decision = t.mock.method(applicationRepository, 'approvePending', async () => application());
    const promote = t.mock.method(userRepository, 'promoteEligibleUserToModerator', async () => eligibleUser());
    await assert.rejects(() => service.approve({ applicationId: APPLICATION_ID, ...actor }),
      error => error.statusCode === 409);
    assert.equal(reads, 2);
    assert.equal(decision.mock.callCount(), 0);
    assert.equal(promote.mock.callCount(), 0);
    assert.equal(auditRowsExceptRefusals(), 0);
  });
}

for (const [operation, publicCode] of [
  ['approve', 'MODERATOR_APPLICATION_NOT_ELIGIBLE'],
  ['reject', 'MODERATOR_APPLICATION_NOT_PENDING'],
  ['demote', 'MODERATOR_TARGET_INVALID'],
]) {
  for (const expected of [false, true]) {
    test(`${operation}: proven-aborted ${expected ? 'public' : 'unexpected'} domain failure preserves error policy`, async (t) => {
      const state = { status: 'pending', role: operation === 'demote' ? 'moderator' : 'user' };
      const initial = { ...state };
      const failure = expected
        ? new AppError('Expected public decision error.', { statusCode: 409, code: publicCode })
        : new Error('private domain failure with credentials and rejection reason');
      t.mock.method(applicationRepository, 'findById', async () => application());
      t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
      const decision = t.mock.method(applicationRepository, 'approvePending', async () => {
        state.status = 'approved';
        return application({ status: state.status });
      });
      const promotion = t.mock.method(userRepository, 'promoteEligibleUserToModerator', async () => {
        state.role = 'moderator';
        throw failure;
      });
      const rejection = t.mock.method(applicationRepository, 'rejectPending', async () => {
        state.status = 'rejected';
        throw failure;
      });
      const demotion = t.mock.method(userRepository, 'demoteModeratorToUser', async () => {
        state.role = 'user';
        throw failure;
      });
      let aborted = false;
      mongoose.startSession.mock.mockImplementation(async () => ({
        withTransaction: async (fn, options) => {
          assert.deepEqual(options, { writeConcern: { w: 'majority' } });
          try { return await fn(); }
          catch (error) {
            Object.assign(state, initial);
            aborted = true;
            throw error;
          }
        },
        endSession: async () => {},
      }));
      const logged = t.mock.method(console, 'error', () => {});
      const args = operation === 'demote'
        ? { userId: USER_ID, actorUserId: ADMIN_ID, actorSessionId: ADMIN_SESSION_ID }
        : { applicationId: APPLICATION_ID, ...actor, reason: 'private rejection reason' };
      await assert.rejects(() => service[operation](args), error => {
        assert.equal(aborted, true);
        if (expected) assert.equal(error, failure);
        else {
          assert.ok(error instanceof AppError);
          assert.equal(error.statusCode, 503);
          assert.equal(error.code, 'AUDIT_WRITE_UNAVAILABLE');
          assert.equal(error.message, 'Audit transaction is unavailable.');
        }
        return true;
      });
      assert.deepEqual(state, initial);
      assert.equal(mongoose.startSession.mock.callCount(), 1);
      assert.equal(decision.mock.callCount(), operation === 'approve' ? 1 : 0);
      assert.equal(promotion.mock.callCount(), operation === 'approve' ? 1 : 0);
      assert.equal(rejection.mock.callCount(), operation === 'reject' ? 1 : 0);
      assert.equal(demotion.mock.callCount(), operation === 'demote' ? 1 : 0);
      assert.equal(auditRowsExceptRefusals(), 0);
      assert.equal(logged.mock.callCount(), expected ? 0 : 1);
      if (!expected) {
        const signal = JSON.parse(logged.mock.calls[0].arguments[0]);
        assert.deepEqual(Object.keys(signal).sort(), ['code', 'count', 'operation', 'timeBucket']);
        assert.equal(signal.code, 'AUDIT_WRITE_FAILED');
        assert.equal(signal.operation, {
          approve: 'STAFF_APPLICATION_APPROVE', reject: 'STAFF_APPLICATION_REJECT', demote: 'STAFF_MODERATOR_DEMOTE',
        }[operation]);
        assert.equal(/private|credentials|rejection|507f1f77/i.test(JSON.stringify(signal)), false);
      }
    });
  }
}

test('rejection after demotion blocks immediate reapply and permits it after 24 hours', async (t) => {
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  let latest = application({ status: 'approved', reviewedAt: new Date('2026-09-15T00:00:00Z') });
  t.mock.method(applicationRepository, 'findLatestByUserId', async () => latest);
  let createCalls = 0;
  t.mock.method(applicationRepository, 'createPending', async () => {
    createCalls += 1;
    return application();
  });

  await service.apply(USER_ID, { ...VALID_APPLICATION, now: NOW });
  latest = application({ status: 'rejected', reviewedAt: NOW });
  await assert.rejects(
    () => service.apply(USER_ID, { ...VALID_APPLICATION, now: NOW }),
    (error) => error.code === 'MODERATOR_APPLICATION_REAPPLY_COOLDOWN'
  );
  await service.apply(USER_ID, {
    ...VALID_APPLICATION,
    now: new Date(NOW.getTime() + service.MODERATOR_REAPPLICATION_COOLDOWN_MS),
  });
  assert.equal(createCalls, 2);
});

test('the pending unique-index result remains authoritative after cooldown expiry', async (t) => {
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () =>
    application({
      status: 'rejected',
      reviewedAt: new Date(NOW.getTime() - service.MODERATOR_REAPPLICATION_COOLDOWN_MS),
    })
  );
  let pendingCreated = false;
  t.mock.method(applicationRepository, 'createPending', async () => {
    if (pendingCreated) {
      throw Object.assign(new Error('database duplicate detail'), { code: 11000 });
    }
    pendingCreated = true;
    return application();
  });

  const results = await Promise.allSettled([
    service.apply(USER_ID, { ...VALID_APPLICATION, now: NOW }),
    service.apply(USER_ID, { ...VALID_APPLICATION, now: NOW }),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const rejected = results.find((result) => result.status === 'rejected');
  assert.equal(rejected.reason.code, 'MODERATOR_APPLICATION_ALREADY_PENDING');
  assert.equal(rejected.reason.statusCode, 409);
});

for (const { label, reviewedAt } of [
  { label: 'missing (null) reviewedAt', reviewedAt: null },
  { label: 'invalid reviewedAt', reviewedAt: new Date('not-a-real-date') },
]) {
  test(`rejected history with ${label} fails closed as a controlled data-integrity error`, async (t) => {
    t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
    t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
    t.mock.method(applicationRepository, 'findLatestByUserId', async () =>
      application({ status: 'rejected', reviewedAt, rejectionReason: 'Internal review reason' })
    );
    let created = false;
    t.mock.method(applicationRepository, 'createPending', async () => {
      created = true;
    });
    t.mock.method(console, 'error', () => {});

    await assert.rejects(
      () => service.apply(USER_ID, { ...VALID_APPLICATION, now: NOW }),
      (error) => {
        assert.equal(error.code, 'MODERATOR_APPLICATION_HISTORY_INVALID');
        assert.equal(error.statusCode, 409);
        assert.equal(
          error.message,
          "We can't process another Moderator application right now. Please try again later or contact an administrator."
        );
        assert.equal(JSON.stringify(error).includes('Internal review reason'), false);
        return true;
      }
    );
    assert.equal(created, false);
  });
}

test('a refused approval is audited as a failure with the refusal reason; the refusal still reaches the caller', async (t) => {
  const events = [];
  t.mock.method(auditService, 'insertV2', async (event) => { events.push(event); });
  t.mock.method(applicationRepository, 'findById', async () => application());
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser({ emailVerified: false }));
  await assert.rejects(() => service.approve({ applicationId: APPLICATION_ID, ...actor }),
    { code: 'MODERATOR_APPLICATION_EMAIL_UNVERIFIED' });
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, 'admin.staff.application_approval_refused');
  assert.equal(events[0].outcome, 'failure');
  assert.equal(events[0].reasonCode, 'APPLICANT_EMAIL_UNVERIFIED');
  assert.equal(events[0].targetType, 'moderator_application');
  assert.equal(String(events[0].targetId), String(APPLICATION_ID));
  assert.equal(String(events[0].actorUserId), String(actor.reviewedBy));
});

test('a failed audit write cannot change the approval refusal, and unrelated errors write nothing', async (t) => {
  let calls = 0;
  t.mock.method(auditService, 'insertV2', async () => { calls++; throw new Error('audit down'); });
  t.mock.method(applicationRepository, 'findById', async () => application());
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser({ emailVerified: false }));
  await assert.rejects(() => service.approve({ applicationId: APPLICATION_ID, ...actor }),
    { code: 'MODERATOR_APPLICATION_EMAIL_UNVERIFIED' });
  assert.equal(calls, 1);
  t.mock.method(applicationRepository, 'findById', async () => null);
  await assert.rejects(() => service.approve({ applicationId: APPLICATION_ID, ...actor }),
    { code: 'MODERATOR_APPLICATION_NOT_FOUND' });
  assert.equal(calls, 1);
});

test('a submitted application is audited as staff.application.submitted for the applicant session', async (t) => {
  const SESSION_ID = '507f1f77bcf86cd799439205';
  t.mock.method(userRepository, 'findModeratorApplicantById', async () => eligibleUser());
  t.mock.method(applicationRepository, 'findPendingByUserId', async () => null);
  t.mock.method(applicationRepository, 'findLatestByUserId', async () => null);
  t.mock.method(applicationRepository, 'createPending', async () => application());
  const rows = [];
  t.mock.method(auditService, 'insertV2', async (input) => { rows.push(input); return input; });
  await service.apply(USER_ID, { ...VALID_APPLICATION, actorSessionId: SESSION_ID, now: NOW });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    eventType: 'staff.application.submitted', actorKind: 'verified_user',
    actorUserId: USER_ID, actorRole: 'user', actorSessionId: SESSION_ID,
    targetType: 'moderator_application', targetId: APPLICATION_ID,
    outcome: 'success', reasonCode: null, metadata: {},
  });
});

test('a backfilled submission is an admin event that names its application and original time', () => {
  const config = { currentKeyId: 'k', keyring: { k: 'test-audit-key-0123456789abcdef0123456789' } };
  const event = (overrides = {}) => ({
    eventType: 'staff.application.submission_backfilled', actorKind: 'verified_user',
    actorUserId: ADMIN_ID, actorRole: 'admin', actorSessionId: ADMIN_SESSION_ID,
    targetType: 'moderator_application', targetId: APPLICATION_ID, outcome: 'success', reasonCode: null,
    metadata: { applicationId: APPLICATION_ID, submittedAt: NOW.toISOString() }, ...overrides,
  });
  const row = auditService.buildV2(event(), config);
  assert.equal(row.metadata.submittedAt, NOW.toISOString());
  assert.equal(auditService.verifyV2(row, config), true);
  assert.throws(() => auditService.buildV2(event({ actorRole: 'moderator' }), config), TypeError);
  assert.throws(() => auditService.buildV2(event({
    metadata: { applicationId: USER_ID, submittedAt: NOW.toISOString() } }), config), TypeError);
  assert.throws(() => auditService.buildV2(event({
    metadata: { applicationId: APPLICATION_ID, submittedAt: 'yesterday' } }), config), TypeError);
});
