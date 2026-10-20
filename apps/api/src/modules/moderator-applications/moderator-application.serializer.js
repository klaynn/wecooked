function toApplication(application) {
  return {
    id: String(application._id),
    status: application.status,
    createdAt: application.createdAt,
    reviewedAt: application.reviewedAt ?? null,
    rejectionReason: application.rejectionReason ?? null,
  };
}

function toApplicantState(application) {
  return {
    ...toApplication(application),
    updatedAt: application.updatedAt,
  };
}

const { moderatorProbationState } = require('../users/moderator-probation');

function toHistoryEntry(entry) {
  return {
    id: String(entry._id),
    status: entry.status,
    createdAt: entry.createdAt,
    reviewedAt: entry.reviewedAt ?? null,
    rejectionReason: entry.rejectionReason ?? null,
  };
}

function toAdminApplication(application, history = []) {
  const applicant = application.userId;
  return {
    ...toApplication(application),
    // Absent on applications made before the statement existed.
    statement: application.statement ?? null,
    statementErasedAt: application.statementErasedAt ?? null,
    guidelinesAcceptedAt: application.guidelinesAcceptedAt ?? null,
    guidelinesVersion: application.guidelinesVersion ?? null,
    history: history.map(toHistoryEntry),
    applicant: applicant
      ? {
          id: String(applicant._id),
          name: applicant.name,
          email: applicant.email,
          emailVerified: applicant.emailVerified,
          role: applicant.role,
          status: applicant.status,
          createdAt: applicant.createdAt ?? null,
          // Only for current moderators who have a probation record.
          probation: applicant.role === 'moderator' && applicant.moderatorProbation
            ? moderatorProbationState(applicant)
            : null,
        }
      : null,
    reviewedBy: application.reviewedBy ? String(application.reviewedBy) : null,
  };
}

module.exports = { toApplication, toApplicantState, toAdminApplication };
