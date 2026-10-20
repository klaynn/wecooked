const repository = require('./moderator-application.repository');
const { MODERATOR_STATEMENT_RETENTION_DAYS } = require('@wecooked/contracts');

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * An applicant's free-text answer is kept only while it can still help a decision, then
 * erased MODERATOR_STATEMENT_RETENTION_DAYS after that decision. What stays: the status,
 * reviewer, dates, rejection reason, guidelines record and the audit log. Pending
 * applications are never touched.
 */
function retentionCutoff(now = new Date(), days = MODERATOR_STATEMENT_RETENTION_DAYS) {
  return new Date(now.getTime() - days * DAY_MS);
}

async function eraseExpiredStatements({ now = new Date(), days = MODERATOR_STATEMENT_RETENTION_DAYS } = {}) {
  const decidedBefore = retentionCutoff(now, days);
  const result = await repository.eraseDecidedStatements({ decidedBefore, erasedAt: now });
  return { erased: result?.modifiedCount ?? 0, decidedBefore };
}

// Daily, in-process, idempotent: a missed or repeated run changes nothing it should not.
// Failures are logged and retried at the next interval; they never stop the server.
function startStatementRetentionJob({
  run = eraseExpiredStatements,
  intervalMs = DAY_MS,
  firstRunDelayMs = 60 * 1000,
  logger = console,
} = {}) {
  let timer = null;
  let stopped = false;
  let running = false;

  const schedule = (delay) => {
    if (stopped) return;
    timer = setTimeout(tick, delay);
    timer.unref?.();
  };

  async function tick() {
    if (stopped || running) return;
    running = true;
    try {
      const { erased } = await run();
      if (erased > 0) logger.log(`[moderator-applications] erased ${erased} expired application statement(s)`);
    } catch (error) {
      logger.error('[moderator-applications] statement retention run failed', { errorName: error?.name || 'Error' });
    } finally {
      running = false;
      schedule(intervalMs);
    }
  }

  schedule(firstRunDelayMs);
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

module.exports = {
  retentionCutoff,
  eraseExpiredStatements,
  startStatementRetentionJob,
};
