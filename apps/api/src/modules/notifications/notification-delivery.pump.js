const { AsyncLocalStorage } = require('node:async_hooks');
const repository = require('./notification-delivery.repository');
const service = require('./notification-delivery.service');

const requestContext = new AsyncLocalStorage();

function markFollowCommitted() {
  const context = requestContext.getStore();
  if (context) context.newFollow = true;
}

function responseSignals(pump) {
  return (req, res, next) => {
    const context = { newFollow: false };
    requestContext.run(context, () => {
      let signaled = false;
      const afterResponse = () => {
        if (signaled || !req.auth?.userId || !req.originalUrl?.startsWith('/api/v1/')) return;
        if (!context.newFollow && (res.statusCode < 200 || res.statusCode >= 300
          || !res.writableFinished)) return;
        signaled = true;
        pump.signal(context.newFollow ? 'follow' : 'traffic');
      };
      res.once('finish', afterResponse);
      res.once('close', afterResponse);
      next();
    });
  };
}

function createPump({ enabled = false, jobs = repository, processor = service.processClaimedJob,
  clock = Date.now, defer = setImmediate, cancel = clearImmediate, logger = console } = {}) {
  let stopping = false;
  let scheduled = null;
  let running = null;
  let lastTrafficAt = -Infinity;
  let lastSuccessAt = null;
  let lastFailureAt = null;

  function safeBacklog(groups) {
    const age = (value) => value ? Math.max(0, clock() - new Date(value).getTime()) : null;
    return groups.map((group) => ({
      status: ['pending', 'leased', 'done', 'dead'].includes(group?._id?.status)
        ? group._id.status : 'other',
      code: typeof group?._id?.code === 'string' && /^[A-Z_]{1,64}$/.test(group._id.code)
        ? group._id.code : null,
      count: group.count, duplicateTicketTargets: group.duplicateTicketTargets,
      beyondSendWindow: group.beyondSendWindow,
      oldestDueAgeMS: age(group.oldestDue), oldestLeaseAgeMS: age(group.oldestLease),
      oldestReceiptAgeMS: age(group.oldestReceiptDue),
    }));
  }

  async function runOnce() {
    if (!enabled || stopping || running) return { jobs: 0, providerCalls: 0 };
    const deadline = clock() + 20000;
    const work = (async () => {
      let claimed = 0;
      let providerCalls = 0;
      for (let attempts = 0; attempts < 2 && !stopping; attempts += 1) {
        const remaining = deadline - clock();
        if (claimed >= 2 || providerCalls >= 2 || remaining < 3000) break;
        const job = await jobs.claimDue({ timeoutMS: Math.min(2000, remaining) });
        if (!job) break;
        claimed += 1;
        const outcome = await processor(job, { deadline, clock, repository: jobs });
        providerCalls += outcome?.providerCalls || 0;
      }
      lastSuccessAt = new Date(clock());
      if (!stopping && deadline - clock() > 1000 && typeof jobs.backlogSummary === 'function') {
        try {
          const summary = await jobs.backlogSummary(Math.min(1000, deadline - clock()));
          logger.info('[notification-delivery] backlog', {
            groups: safeBacklog(summary.slice(0, 64)), truncated: summary.length > 64,
            lastSuccessAt, lastFailureAt,
          });
        } catch (_) {
          logger.warn('[notification-delivery] backlog summary unavailable');
        }
      }
      return { jobs: claimed, providerCalls };
    })();
    running = work;
    try {
      return await work;
    } catch (error) {
      lastFailureAt = new Date(clock());
      const code = typeof error?.code === 'string' && /^[A-Z_]{1,64}$/.test(error.code)
        ? error.code : 'DELIVERY_RUN_FAILED';
      logger.error('[notification-delivery] bounded run failed', code);
      return { error: code };
    } finally {
      if (running === work) running = null;
    }
  }

  function signal(reason) {
    if (!enabled || stopping || running || scheduled) return false;
    if (reason === 'traffic') {
      if (clock() - lastTrafficAt < 30000) return false;
      lastTrafficAt = clock();
    }
    scheduled = defer(() => {
      scheduled = null;
      // The asynchronous task catches its own failures. Signals never await it.
      void runOnce();
    });
    return true;
  }

  async function stopAndDrain(timeoutMS = 22000) {
    stopping = true;
    if (scheduled != null) { cancel(scheduled); scheduled = null; }
    if (!running) return true;
    let timer;
    const drained = await Promise.race([
      running.then(() => true, () => true),
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMS); }),
    ]);
    clearTimeout(timer);
    return drained;
  }

  function status() {
    return { enabled, stopping, running: Boolean(running), lastSuccessAt, lastFailureAt };
  }
  return { signal, runOnce, stopAndDrain, status };
}

// Activation is a separate gate after migration, physical Mongo acceptance,
// and provider approval. No environment switch can enable live sends yet.
const deliveryPump = createPump({ enabled: false });

module.exports = { createPump, deliveryPump, responseSignals, markFollowCommitted };
