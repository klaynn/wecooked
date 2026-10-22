const applicationRepository = require('./moderator-application.repository');
const userRepository = require('../users/user.repository');
const { runPrivilegedAuditTransaction } = require('../users/user.service');
const { AppError } = require('../../shared/errors/app-error');
const auditService = require('../audit/audit.service');
const envConfig = require('../../config/env');
const staffNotifications = require('../notifications/staff-notification.service');
const { moderatorProbationState } = require('../users/moderator-probation');
const {
  MODERATOR_GUIDELINES_VERSION,
  normalizeModeratorStatement,
  validateModeratorStatement,
} = require('@wecooked/contracts');

const DUPLICATE_KEY_ERROR_CODE = 11000;
const MODERATOR_REAPPLICATION_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function appError(message, statusCode, code) {
  return new AppError(message, { statusCode, code });
}

function hasLocalPassword(user) {
  return typeof user?.passwordHash === 'string' && user.passwordHash.trim().length > 0;
}

function applicationNotFound() {
  return appError('Moderator application not found.', 404, 'MODERATOR_APPLICATION_NOT_FOUND');
}

function applicationNotPending() {
  return appError(
    'Moderator application is no longer pending.',
    409,
    'MODERATOR_APPLICATION_NOT_PENDING'
  );
}

function applicationHistoryInvalid() {
  return appError(
    "We can't process another Moderator application right now. Please try again later or contact an administrator.",
    409,
    'MODERATOR_APPLICATION_HISTORY_INVALID'
  );
}

// Defense in depth: the route already validated and normalised the body, but
// the service is the persistence authority, so it never stores an answer the
// shared rules would refuse.
function requireApplicationDetails({ statement, guidelinesAccepted }) {
  const normalized = typeof statement === 'string' ? normalizeModeratorStatement(statement) : '';
  if (guidelinesAccepted !== true || validateModeratorStatement(normalized).length > 0) {
    throw appError(
      'A valid application statement and guidelines acceptance are required.',
      400,
      'MODERATOR_APPLICATION_DETAILS_INVALID'
    );
  }
  return normalized;
}

async function apply(userId, { statement, guidelinesAccepted, actorSessionId = null, now = new Date() } = {}) {
  const normalizedStatement = requireApplicationDetails({ statement, guidelinesAccepted });
  const user = await userRepository.findModeratorApplicantById(userId);
  if (!user || user.status !== 'active' || user.role !== 'user') {
    throw appError(
      'This account is not eligible to apply for Moderator.',
      409,
      'MODERATOR_APPLICATION_NOT_ELIGIBLE'
    );
  }
  if (!hasLocalPassword(user)) {
    throw appError(
      'A local password is required to apply for Moderator.',
      409,
      'MODERATOR_APPLICATION_PASSWORD_REQUIRED'
    );
  }

  if (await applicationRepository.findPendingByUserId(userId)) {
    throw appError(
      'A Moderator application is already pending.',
      409,
      'MODERATOR_APPLICATION_ALREADY_PENDING'
    );
  }

  const latestApplication = await applicationRepository.findLatestByUserId(userId);
  if (latestApplication?.status === 'rejected') {
    const nowMs = now instanceof Date ? now.getTime() : Number.NaN;
    const reviewedAtMs =
      latestApplication.reviewedAt instanceof Date
        ? latestApplication.reviewedAt.getTime()
        : Number.NaN;
    if (!Number.isFinite(nowMs)) {
      throw new TypeError('Moderator application clock must be a valid Date.');
    }
    if (!Number.isFinite(reviewedAtMs)) {
      // A rejected decision without its server-owned review timestamp is
      // inconsistent history. The cooldown boundary can't be safely computed,
      // so fail closed with a controlled, explicit state rather than either
      // bypassing the cooldown or leaking a recurring 500.
      console.error('[moderator-applications] rejected application has invalid reviewedAt', {
        applicationId: String(latestApplication._id),
      });
      throw applicationHistoryInvalid();
    }
    if (nowMs < reviewedAtMs + MODERATOR_REAPPLICATION_COOLDOWN_MS) {
      throw appError(
        'You can apply again after the reapplication cooldown ends.',
        429,
        'MODERATOR_APPLICATION_REAPPLY_COOLDOWN'
      );
    }
  }

  try {
    const created = await applicationRepository.createPending(userId, {
      statement: normalizedStatement,
      guidelinesAcceptedAt: now,
      guidelinesVersion: MODERATOR_GUIDELINES_VERSION,
    });
    // The application is already stored, so a dropped audit write must not fail the
    // request; insertV2 reports its own drops.
    if (created?._id && actorSessionId) {
      await auditService.insertV2({
        eventType: 'staff.application.submitted', actorKind: 'verified_user',
        actorUserId: userId, actorRole: user.role, actorSessionId,
        targetType: 'moderator_application', targetId: created._id,
        outcome: 'success', reasonCode: null, metadata: {},
      });
    }
    staffNotifications.notifyAdmins({
      type: 'applicationSubmitted',
      eventKey: `applicationSubmitted:${created?._id ?? userId}`,
      title: 'New moderator application',
      body: `${user.name || 'Someone'} applied to become a moderator.`,
      action: { kind: 'tab', tab: 'staff' },
    });
    return created;
  } catch (error) {
    // The unique partial index is authoritative for concurrent requests. Do
    // not expose Mongo's index name/key payload.
    if (error?.code === DUPLICATE_KEY_ERROR_CODE) {
      throw appError(
        'A Moderator application is already pending.',
        409,
        'MODERATOR_APPLICATION_ALREADY_PENDING'
      );
    }
    throw error;
  }
}

async function getStaffState(userId) {
  const user = await userRepository.findById(userId);
  if (!user || user.status !== 'active') {
    throw appError('Session is no longer valid.', 401, 'AUTH_SESSION_INVALID');
  }

  if (user.role === 'admin' || user.role === 'moderator') {
    // Lets the portal route a staff account without a factor to enrollment.
    const env = envConfig.loadEnv();
    return {
      mode: user.role,
      application: null,
      mfa: {
        enabled: await userRepository.isMfaEnabled(userId),
        required: env.staffMfa.required,
        enrollmentAvailable: env.mfa.enrollmentEnabled,
      },
      ...(user.role === 'moderator' ? { probation: moderatorProbationState(user) } : {}),
    };
  }

  const pending = await applicationRepository.findPendingByUserId(userId);
  if (pending) {
    return {
      mode: user.emailVerified ? 'pending' : 'verify_email',
      application: pending,
    };
  }

  const latest = await applicationRepository.findLatestByUserId(userId);
  if (latest?.status === 'rejected') return { mode: 'rejected', application: latest };
  return { mode: 'consumer', application: null };
}

async function list({ status, page, limit }) {
  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    applicationRepository.findManyForAdmin({ status, skip, limit }),
    applicationRepository.countByStatus(status),
  ]);
  const applicantIds = items.map((item) => item.userId?._id).filter(Boolean);
  const decided = await applicationRepository.findDecidedHistoryForUsers(
    applicantIds,
    items.map((item) => item._id)
  );
  const historyByUser = {};
  for (const entry of decided) {
    const key = String(entry.userId);
    (historyByUser[key] ||= []).push(entry);
  }
  return { items, total, page, limit, historyByUser };
}

async function loadPendingDecision(applicationId, session) {
  const application = await applicationRepository.findById(applicationId, session);
  if (!application) throw applicationNotFound();
  if (application.status !== 'pending') throw applicationNotPending();
  return application;
}

const APPROVAL_REFUSAL_REASONS = Object.freeze({
  MODERATOR_APPLICATION_EMAIL_UNVERIFIED: 'APPLICANT_EMAIL_UNVERIFIED',
  MODERATOR_APPLICATION_NOT_ELIGIBLE: 'APPLICANT_NOT_ELIGIBLE',
  MODERATOR_APPLICATION_PASSWORD_REQUIRED: 'APPLICANT_PASSWORD_REQUIRED',
});

// A refused approval is recorded as a failure row. Best effort: the refusal
// the admin sees is authoritative whether or not the audit write lands.
async function approve(input) {
  try {
    return await approveApplication(input);
  } catch (error) {
    const reasonCode = APPROVAL_REFUSAL_REASONS[error?.code];
    if (reasonCode) {
      try {
        await auditService.insertV2({
          eventType: 'admin.staff.application_approval_refused', actorKind: 'verified_user',
          actorUserId: input.reviewedBy, actorRole: 'admin', actorSessionId: input.actorSessionId,
          targetType: 'moderator_application', targetId: input.applicationId,
          outcome: 'failure', reasonCode, metadata: {},
        });
      } catch { /* insertV2 reports its own write drops */ }
    }
    throw error;
  }
}

async function approveApplication({ applicationId, reviewedBy, actorSessionId }) {
  const application = await loadPendingDecision(applicationId);
  const user = await userRepository.findModeratorApplicantById(application.userId);

  if (!user || user.status !== 'active' || user.role !== 'user') {
    throw appError(
      'The applicant is no longer eligible for approval.',
      409,
      'MODERATOR_APPLICATION_NOT_ELIGIBLE'
    );
  }
  if (!user.emailVerified) {
    throw appError(
      'The applicant must verify their email before approval.',
      409,
      'MODERATOR_APPLICATION_EMAIL_UNVERIFIED'
    );
  }
  if (!hasLocalPassword(user)) {
    throw appError(
      'The applicant no longer has a required local password.',
      409,
      'MODERATOR_APPLICATION_PASSWORD_REQUIRED'
    );
  }

  const outcome = await runPrivilegedAuditTransaction({
    actorUserId: reviewedBy, actorSessionId, capability: 'staff.manage',
    operation: 'STAFF_APPLICATION_APPROVE',
    event: {
      eventType: 'admin.staff.moderator_approved', actorKind: 'verified_user',
      actorUserId: reviewedBy, actorRole: 'admin', actorSessionId,
      targetType: 'user', targetId: application.userId, outcome: 'success',
      reasonCode: null,
      metadata: { applicationId, fromRole: 'user', toRole: 'moderator' },
    },
    mutate: async (transaction) => {
      const pending = await loadPendingDecision(applicationId, transaction);
      const currentUser = await userRepository.findModeratorApplicantById(pending.userId, transaction);
      if (!currentUser || currentUser.status !== 'active' || currentUser.role !== 'user') {
        throw appError('The applicant is no longer eligible for approval.', 409,
          'MODERATOR_APPLICATION_NOT_ELIGIBLE');
      }
      if (!currentUser.emailVerified) throw appError(
        'The applicant must verify their email before approval.', 409,
        'MODERATOR_APPLICATION_EMAIL_UNVERIFIED');
      if (!hasLocalPassword(currentUser)) throw appError(
        'The applicant no longer has a required local password.', 409,
        'MODERATOR_APPLICATION_PASSWORD_REQUIRED');
      const approved = await applicationRepository.approvePending(applicationId, {
        reviewedAt: new Date(), reviewedBy,
      }, transaction);
      if (!approved) throw applicationNotPending();
      const promoted = await userRepository.promoteEligibleUserToModerator(pending.userId, transaction);
      if (!promoted) throw appError('The applicant is no longer eligible for approval.', 409,
        'MODERATOR_APPLICATION_NOT_ELIGIBLE');
      return { winner: true, application: approved, user: promoted };
    },
  });
  return { application: outcome.application, user: outcome.user };
}

async function reject({ applicationId, reviewedBy, actorSessionId, reason }) {
  await loadPendingDecision(applicationId);
  const outcome = await runPrivilegedAuditTransaction({
    actorUserId: reviewedBy, actorSessionId, capability: 'staff.manage',
    operation: 'STAFF_APPLICATION_REJECT',
    event: {
      eventType: 'admin.staff.application_rejected', actorKind: 'verified_user',
      actorUserId: reviewedBy, actorRole: 'admin', actorSessionId,
      targetType: 'moderator_application', targetId: applicationId,
      outcome: 'success', reasonCode: null, metadata: { applicationId },
    },
    mutate: async (transaction) => {
      await loadPendingDecision(applicationId, transaction);
      const rejected = await applicationRepository.rejectPending(applicationId, {
        reviewedAt: new Date(), reviewedBy, rejectionReason: reason,
      }, transaction);
      if (!rejected) throw applicationNotPending();
      return { winner: true, rejected };
    },
  });
  return outcome.rejected;
}

async function demote({ userId, actorUserId, actorSessionId }) {
  const outcome = await runPrivilegedAuditTransaction({
    actorUserId, actorSessionId, capability: 'staff.manage',
    operation: 'STAFF_MODERATOR_DEMOTE',
    event: {
      eventType: 'admin.staff.moderator_demoted', actorKind: 'verified_user',
      actorUserId, actorRole: 'admin', actorSessionId, targetType: 'user',
      targetId: userId, outcome: 'success', reasonCode: null,
      metadata: { fromRole: 'moderator', toRole: 'user' },
    },
    mutate: async (transaction) => {
      const demoted = await userRepository.demoteModeratorToUser(userId, transaction);
      if (!demoted) throw appError('The target is not a current Moderator.', 409,
        'MODERATOR_TARGET_INVALID');
      return { winner: true, demoted };
    },
  });
  return outcome.demoted;
}

module.exports = {
  apply,
  getStaffState,
  list,
  approve,
  reject,
  demote,
  hasLocalPassword,
  MODERATOR_REAPPLICATION_COOLDOWN_MS,
};
