const notificationRepository = require('./notification.repository');
const deliveryRepository = require('./notification-delivery.repository');
const installationRepository = require('../push-installations/push-installation.repository');
const followRepository = require('../community/community-follow.repository');
const User = require('../users/user.model');
const expo = require('../../shared/push/expo-push.adapter');

const SEND_WINDOW_MS = 24 * 60 * 60 * 1000;
const RECEIPT_DELAY_MS = 15 * 60 * 1000;
const RECEIPT_INTERVAL_MS = 60 * 60 * 1000;
const MAX_RECEIPT_PROBES = 24;
const MAX_ATTEMPTS = 5;
const TEMPORARY_TICKETS = new Set(['MessageRateExceeded', 'ExpoNetworkError']);

function budget(deadline, clock) { return Math.max(0, deadline - clock()); }
function remaining(deadline, clock) { return Math.min(2000, budget(deadline, clock)); }
function requireTime(deadline, clock) {
  const time = remaining(deadline, clock);
  if (!time) throw Object.assign(new Error('Delivery deadline exhausted.'), { code: 'DELIVERY_DEADLINE' });
  return time;
}

function retryDelay(attempts, random) {
  return Math.floor(Math.min(900000, 30000 * 2 ** Math.max(0, attempts - 1))
    * (0.5 + Math.max(0, Math.min(1, random())) / 2));
}

function terminalize(target, now, sendEndsAt, code) {
  if (target.status === 'pendingSend' || target.status === 'sending') {
    if (target.sendAttempts >= MAX_ATTEMPTS) {
      target.status = 'unknown'; target.code = code || 'SEND_ATTEMPTS_EXHAUSTED';
    } else if (now >= sendEndsAt) {
      target.status = target.sendAttempts ? 'unknown' : 'expiredUnsent';
      target.code = target.sendAttempts ? 'SEND_WINDOW_UNCERTAIN' : 'SEND_WINDOW_EXPIRED';
    }
  }
}

function settle(targets, now, sendEndsAt, random) {
  for (const target of targets) terminalize(target, now, sendEndsAt);
  const outstanding = targets.filter((target) => target.status === 'pendingSend');
  const cleanup = targets.some((target) => target.cleanupPending);
  const waiting = targets.filter((target) => target.status === 'waitingReceipt');
  if (outstanding.length || cleanup || waiting.length) {
    const retried = outstanding.filter((target) => target.sendAttempts);
    const due = waiting.map((target) => new Date(target.nextReceiptAt).getTime())
      .filter(Number.isFinite).map((time) => Math.max(0, time - now));
    const delays = [
      ...(outstanding.length ? [retried.length
        ? Math.min(...retried.map((target) => retryDelay(target.sendAttempts, random))) : 0] : []),
      ...(cleanup && outstanding.length === 0 ? [30000] : []), ...due,
    ];
    const delay = delays.length ? Math.min(...delays) : RECEIPT_DELAY_MS;
    return { status: 'pending', nextDelayMS: Math.max(1000, delay), code: null };
  }
  if (targets.some((target) => target.status === 'unknown')) {
    return { status: 'dead', nextDelayMS: null, code: 'UNKNOWN_ACCEPTANCE' };
  }
  if (targets.some((target) => target.code === 'TOKEN_CLEANUP_EXHAUSTED'
    || target.code === 'TOKEN_CLEANUP_UNSAFE')) {
    return { status: 'dead', nextDelayMS: null, code: targets.some((target) =>
      target.code === 'TOKEN_CLEANUP_UNSAFE') ? 'TOKEN_CLEANUP_UNSAFE' : 'TOKEN_CLEANUP_EXHAUSTED' };
  }
  return { status: 'done', nextDelayMS: null, code: null };
}

async function currentEligibility(job, targets, { deadline, clock, users, follows, inboxes, installations }) {
  const time = requireTime(deadline, clock);
  const now = new Date(clock());
  const user = await users.findOne({ _id: job.recipientId, status: 'active', deactivatedAt: null })
    .lean().setOptions({ maxTimeMS: time, timeoutMS: time });
  if (remaining(deadline, clock) === 0) throw Object.assign(new Error('Delivery deadline exhausted.'), { code: 'DELIVERY_DEADLINE' });
  if (!job.pushEligibleAtCreation || !user
    || user.preferences?.notifications?.push !== true
    || recipientGeneration(user) !== job.recipientGeneration) return { eligible: new Set(), inbox: null };
  if (!job.sourceFollowId || !job.followerId || !job.recipientId) {
    return { eligible: new Set(), inbox: null };
  }
  const follow = await follows.findById(job.sourceFollowId, requireTime(deadline, clock));
  if (!follow || String(follow._id) !== String(job.sourceFollowId)
    || String(follow.followerId) !== String(job.followerId)
    || String(follow.followedUserId) !== String(job.recipientId)) {
    return { eligible: new Set(), inbox: null };
  }
  const inbox = await inboxes.findDeliveryInbox(job.notificationId, job.recipientId,
    job.sourceFollowId, now, requireTime(deadline, clock));
  if (!inbox) return { eligible: new Set(), inbox: null };
  const ids = await installations.findExactSnapshotBindings(job.recipientId, targets,
    job.recipientGeneration, now, () => requireTime(deadline, clock));
  requireTime(deadline, clock);
  return { eligible: new Set(ids), inbox };
}

async function persist(job, targets, state, { repository, deadline, clock }) {
  const time = remaining(deadline, clock);
  if (!time) throw Object.assign(new Error('Delivery persistence deadline exhausted.'), { code: 'DELIVERY_DEADLINE' });
  if (!await repository.saveLeased(job, targets, state, time)) {
    throw Object.assign(new Error('Delivery lease was lost.'), { code: 'DELIVERY_LEASE_LOST' });
  }
}

async function cleanupPending(job, targets, { repository, installations, deadline, clock }) {
  for (const target of targets.filter((item) => item.cleanupPending)) {
    const available = budget(deadline, clock);
    if (available < 2500) break;
    const barrier = deliveryRepository.cleanupBarrier(targets, target);
    if (barrier === 'defer') continue;
    if (barrier !== 'ready') {
      target.cleanupPending = false;
      target.code = 'TOKEN_CLEANUP_UNSAFE';
      continue;
    }
    try {
      if (!await repository.cleanupExactLeased(job, target, installations,
        new Date(clock()), Math.min(1500, Math.floor((available - 1000) / 3)))) {
        throw Object.assign(new Error('Delivery lease or cleanup barrier was lost.'),
          { code: 'DELIVERY_LEASE_LOST' });
      }
      target.cleanupPending = false;
    } catch (error) {
      if (error?.code === 'DELIVERY_LEASE_LOST') throw error;
      target.cleanupAttempts = (target.cleanupAttempts || 0) + 1;
      if (target.cleanupAttempts >= 5) {
        target.code = 'TOKEN_CLEANUP_EXHAUSTED'; target.cleanupPending = false;
      }
    }
  }
}

function expireReceipts(targets, now) {
  for (const target of targets) {
    if (target.status !== 'waitingReceipt') continue;
    const acceptedAt = new Date(target.acceptedAt).getTime();
    if (!target.ticketId || !Number.isFinite(acceptedAt)
      || !Number.isFinite(new Date(target.nextReceiptAt).getTime())
      || target.nextReceiptAt == null) {
      target.status = 'unknown'; target.code = 'RECEIPT_MAPPING_INVALID';
    } else if (now >= acceptedAt + SEND_WINDOW_MS) {
      target.status = 'unknown'; target.code = 'RECEIPT_DEADLINE';
    } else if (target.receiptProbes >= MAX_RECEIPT_PROBES) {
      target.status = 'unknown'; target.code = 'RECEIPT_PROBES_EXHAUSTED';
    }
    if (target.status === 'unknown') target.nextReceiptAt = null;
  }
}

function validateReceiptResults(results, probes) {
  return Array.isArray(results) && results.length === probes.length
    && results.every((result, index) => result && result.id === probes[index].id
      && result.token === probes[index].token
      && (result.status === 'pending' || result.status === 'receiptOk'
        || result.status === 'deviceNotRegistered'
        || result.status === 'rejected' && typeof result.code === 'string'
          && result.code.length > 0 && result.code.length <= 100));
}

function quarantineDuplicateTickets(targets) {
  const counts = new Map();
  for (const target of targets) if (target.ticketId) {
    counts.set(target.ticketId, (counts.get(target.ticketId) || 0) + 1);
  }
  let changed = false;
  for (const target of targets) if (target.ticketId && counts.get(target.ticketId) > 1) {
    changed ||= target.status !== 'unknown' || target.code !== 'DUPLICATE_TICKET_ID'
      || target.nextReceiptAt != null || target.cleanupPending;
    target.status = 'unknown'; target.code = 'DUPLICATE_TICKET_ID';
    target.nextReceiptAt = null; target.cleanupPending = false;
  }
  return changed;
}

async function processDueReceipts(job, targets, { repository, provider, installations,
  deadline, clock, random, sendEndsAt }) {
  const terminalizedBefore = targets.some((target, index) =>
    target.status !== job.targets[index].status);
  const quarantined = quarantineDuplicateTickets(targets);
  const priorStatuses = targets.map((target) => target.status);
  expireReceipts(targets, clock());
  const changed = terminalizedBefore || quarantined
    || targets.some((target, index) => target.status !== priorStatuses[index]);
  if (changed && !await repository.saveDuringLease(job, targets,
    requireTime(deadline, clock))) {
    throw Object.assign(new Error('Delivery lease was lost.'), { code: 'DELIVERY_LEASE_LOST' });
  }
  const due = targets.filter((target) => target.status === 'waitingReceipt'
    && new Date(target.nextReceiptAt).getTime() <= clock()).slice(0, 300);
  if (due.length === 0 || budget(deadline, clock) < 3000) {
    if (!changed) return null;
    await persist(job, targets, settle(targets, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 0 };
  }
  const probes = due.map((target) => ({ id: target.ticketId, token: target.token }));
  const reserved = await repository.reserveReceiptBatch(job,
    due.map((target) => target.installationId), requireTime(deadline, clock));
  if (!reserved) throw Object.assign(new Error('Delivery lease was lost.'), { code: 'DELIVERY_LEASE_LOST' });
  const current = reserved.targets.map((target) => ({ ...target }));
  const selected = probes.map((probe) => current.find((target) =>
    target.ticketId === probe.id && target.token === probe.token));
  if (selected.some((target) => !target || target.status !== 'waitingReceipt')) {
    throw Object.assign(new Error('Receipt reservation mismatch.'), { code: 'RECEIPT_MAPPING_INVALID' });
  }
  let results;
  try {
    results = await provider.getDeliveryReceipts(probes, {
      timeoutMS: Math.min(8000, Math.max(1, budget(deadline, clock) - 2500)),
    });
    if (!validateReceiptResults(results, probes)) {
      throw Object.assign(new Error('Malformed receipt result.'), { code: 'EXPO_PUSH_MALFORMED_RESPONSE' });
    }
  } catch (error) {
    for (const target of selected) target.code = error?.code === 'EXPO_PUSH_MALFORMED_RESPONSE'
      ? 'RECEIPT_MALFORMED' : 'RECEIPT_PROBE_FAILED';
    expireReceipts(current, clock());
    await persist(job, current, settle(current, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 1, code: 'RECEIPT_PROBE_FAILED' };
  }
  for (let index = 0; index < selected.length; index += 1) {
    const target = selected[index];
    const result = results[index];
    if (result.status === 'pending') {
      target.code = 'RECEIPT_PENDING';
    } else if (result.status === 'receiptOk') {
      target.status = 'providerAccepted'; target.code = null; target.nextReceiptAt = null;
    } else {
      target.status = 'providerRejected'; target.nextReceiptAt = null;
      target.code = result.status === 'deviceNotRegistered'
        ? 'DEVICE_NOT_REGISTERED' : 'RECEIPT_REJECTED';
      if (result.status === 'deviceNotRegistered') target.cleanupPending = true;
    }
  }
  expireReceipts(current, clock());
  if (!await repository.saveDuringLease(job, current, requireTime(deadline, clock))) {
    throw Object.assign(new Error('Delivery lease was lost after receipt.'), { code: 'DELIVERY_LEASE_LOST' });
  }
  await cleanupPending(job, current, { repository, installations, deadline, clock });
  await persist(job, current, settle(current, clock(), sendEndsAt, random),
    { repository, deadline, clock });
  return { providerCalls: 1 };
}

async function processClaimedJob(job, options = {}) {
  const repository = options.repository || deliveryRepository;
  const provider = options.provider || expo;
  const installations = options.installations || installationRepository;
  const users = options.users || User;
  const follows = options.follows || followRepository;
  const inboxes = options.inboxes || notificationRepository;
  const clock = options.clock || Date.now;
  const random = options.random || Math.random;
  const deadline = options.deadline || clock() + 20000;
  const now = clock();
  let sendEndsAt = new Date(job.createdAt).getTime() + SEND_WINDOW_MS;
  const targets = job.targets.map((target) => ({ ...target }));
  const duplicateTickets = quarantineDuplicateTickets(targets);
  if (targets.length > 500 || new Set(targets.map((target) => target.token)).size !== targets.length
    || new Set(targets.map((target) => target.installationId)).size !== targets.length
    || targets.some((target) => !target.installationId || !target.token)) {
    targets.forEach((target) => {
      target.status = 'unknown'; target.cleanupPending = false;
      if (target.code !== 'DUPLICATE_TICKET_ID') target.code = 'FANOUT_INTEGRITY_INVALID';
    });
    await persist(job, targets, { status: 'dead', code: 'FANOUT_INTEGRITY_INVALID' },
      { repository, deadline, clock });
    return { providerCalls: 0, code: 'FANOUT_INTEGRITY_INVALID' };
  }
  if (duplicateTickets) {
    for (const target of targets) if (target.status === 'sending') {
      target.status = 'pendingSend'; target.code = 'UNKNOWN_ACCEPTANCE';
      terminalize(target, now, sendEndsAt, 'SEND_ATTEMPTS_EXHAUSTED');
    }
    await persist(job, targets, settle(targets, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 0, code: 'DUPLICATE_TICKET_ID' };
  }
  let invalidTicketState = false;
  for (const target of targets) if (target.ticketId
    && (target.status === 'pendingSend' || target.status === 'sending')) {
    target.status = 'unknown'; target.code = 'TICKET_STATE_INVALID';
    invalidTicketState = true;
  }
  if (invalidTicketState) {
    await persist(job, targets, settle(targets, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 0, code: 'TICKET_STATE_INVALID' };
  }
  // A reclaimed "sending" ordinal may already have reached Expo. Only its
  // unresolved target is eligible for a capped retry on a later opportunity.
  if (targets.some((target) => target.status === 'sending')) {
    for (const target of targets) if (target.status === 'sending') {
      target.status = 'pendingSend'; target.code = 'UNKNOWN_ACCEPTANCE';
      terminalize(target, now, sendEndsAt, 'SEND_ATTEMPTS_EXHAUSTED');
    }
    await persist(job, targets, settle(targets, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 0, code: 'RECOVERED_UNCERTAIN_SEND' };
  }
  for (const target of targets) terminalize(target, now, sendEndsAt);
  const receiptOutcome = await processDueReceipts(job, targets, { repository, provider,
    installations, deadline, clock, random, sendEndsAt });
  if (receiptOutcome) return receiptOutcome;
  const pending = targets.filter((target) => target.status === 'pendingSend');
  if (pending.length === 0) {
    await cleanupPending(job, targets, { repository, installations, deadline, clock });
    await persist(job, targets, settle(targets, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 0 };
  }
  const batch = pending.slice(0, 100);
  const eligibility = await currentEligibility(job, batch, { deadline, clock,
    users, follows, inboxes, installations });
  if (eligibility.inbox) {
    const inboxDeadline = new Date(eligibility.inbox.createdAt).getTime() + SEND_WINDOW_MS;
    // The producer writes the same creation instant to both records. The
    // inbox is the contract clock; an inconsistent job cannot extend it.
    sendEndsAt = Number.isFinite(inboxDeadline) ? Math.min(sendEndsAt, inboxDeadline) : 0;
  }
  for (const target of batch) if (!eligibility.eligible.has(target.installationId)) {
    target.status = 'suppressed'; target.code = 'DELIVERY_INELIGIBLE';
  }
  const eligible = batch.filter((target) => target.status === 'pendingSend');
  if (eligible.length === 0 || clock() >= sendEndsAt || budget(deadline, clock) < 4000) {
    await persist(job, targets, settle(targets, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 0 };
  }
  const reserved = await repository.reserveBatch(job,
    eligible.map((target) => target.installationId), remaining(deadline, clock));
  if (!reserved) throw Object.assign(new Error('Delivery lease was lost.'), { code: 'DELIVERY_LEASE_LOST' });
  // The reservation is durable before provider I/O. A failure or process exit
  // after this point must retain the uncertain attempt ordinal.
  const reservedTargets = reserved.targets.map((target) => ({ ...target }));
  for (const target of reservedTargets) {
    const prior = targets.find((item) => item.installationId === target.installationId);
    if (prior?.status === 'suppressed') {
      target.status = 'suppressed'; target.code = prior.code;
    }
  }
  const sending = reservedTargets.filter((target) => eligible.some(
    (item) => item.installationId === target.installationId));
  // Reservation records an ordinal in case the process crashes. When this
  // holder can prove Expo was never called, restore that ordinal under its
  // fence before settling; a failed save leaves the ordinal uncertain.
  function restoreUnsentReservation() {
    for (const target of sending) {
      const prior = targets.find((item) => item.installationId === target.installationId);
      if (!prior) continue;
      target.status = 'pendingSend';
      target.sendAttempts = prior.sendAttempts;
      target.lastAttemptAt = prior.lastAttemptAt || null;
      target.code = 'RESERVED_NO_SEND';
    }
  }
  if (budget(deadline, clock) < 3000) {
    restoreUnsentReservation();
    await persist(job, reservedTargets, settle(reservedTargets, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 0 };
  }
  // This is the final send-window observation before initiating Expo I/O.
  if (clock() >= sendEndsAt) {
    restoreUnsentReservation();
    await persist(job, reservedTargets, settle(reservedTargets, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 0 };
  }
  let results;
  try {
    results = await provider.sendDeliveryBatch(eligibility.inbox,
      sending.map((target) => ({ token: target.token, platform: target.platform })),
      { timeoutMS: Math.min(8000, Math.max(1, budget(deadline, clock) - 2500)) });
  } catch (error) {
    for (const target of sending) {
      if (error?.retryable) {
        target.status = 'pendingSend'; target.code = 'PROVIDER_RETRY';
        terminalize(target, clock(), sendEndsAt);
      } else {
        target.status = error?.code === 'EXPO_PUSH_UNAVAILABLE' ? 'providerRejected' : 'unknown';
        target.code = error?.code === 'EXPO_PUSH_UNAVAILABLE' ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_AMBIGUOUS';
      }
    }
    await persist(job, reservedTargets, settle(reservedTargets, clock(), sendEndsAt, random),
      { repository, deadline, clock });
    return { providerCalls: 1, code: error?.code || 'PROVIDER_ERROR' };
  }
  if (!Array.isArray(results) || results.length !== sending.length
    || results.some((result, index) => result.token !== sending[index].token)) {
    for (const target of sending) { target.status = 'unknown'; target.code = 'PROVIDER_AMBIGUOUS'; }
  } else {
    const ticketCounts = new Map();
    for (const target of reservedTargets) if (target.ticketId) {
      ticketCounts.set(target.ticketId, (ticketCounts.get(target.ticketId) || 0) + 1);
    }
    for (const result of results) if (result.receiptId) {
      ticketCounts.set(result.receiptId, (ticketCounts.get(result.receiptId) || 0) + 1);
    }
    for (const target of reservedTargets) if (target.ticketId && ticketCounts.get(target.ticketId) > 1) {
      target.status = 'unknown'; target.code = 'DUPLICATE_TICKET_ID';
      target.nextReceiptAt = null; target.cleanupPending = false;
    }
    for (let index = 0; index < sending.length; index += 1) {
      const target = sending[index];
      const result = results[index];
      if (result.status === 'accepted' && result.receiptId) {
        target.ticketId = result.receiptId;
        if (ticketCounts.get(result.receiptId) > 1) {
          target.status = 'unknown'; target.code = 'DUPLICATE_TICKET_ID';
          target.nextReceiptAt = null; target.cleanupPending = false;
        } else {
          target.status = 'waitingReceipt'; target.acceptedAt = new Date(clock());
          target.nextReceiptAt = new Date(clock() + RECEIPT_DELAY_MS);
        }
      } else if (result.status === 'deviceNotRegistered') {
        target.status = 'providerRejected'; target.code = 'DEVICE_NOT_REGISTERED';
        target.cleanupPending = true;
      } else if (result.status === 'rejected' && TEMPORARY_TICKETS.has(result.code)) {
        target.status = 'pendingSend'; target.code = 'PROVIDER_RETRY';
        terminalize(target, clock(), sendEndsAt);
      } else if (result.status === 'rejected') {
        target.status = 'providerRejected'; target.code = 'PROVIDER_REJECTED';
      } else {
        target.status = 'unknown'; target.code = 'PROVIDER_AMBIGUOUS';
      }
    }
  }
  // Persist the complete positional result before any cleanup or next batch.
  if (!await repository.saveDuringLease(job, reservedTargets, remaining(deadline, clock))) {
    throw Object.assign(new Error('Delivery lease was lost after send.'), { code: 'DELIVERY_LEASE_LOST' });
  }
  await cleanupPending(job, reservedTargets, { repository, installations, deadline, clock });
  await persist(job, reservedTargets, settle(reservedTargets, clock(), sendEndsAt, random),
    { repository, deadline, clock });
  return { providerCalls: 1 };
}

function recipientGeneration(user) {
  return Number.isInteger(user.sessionGeneration) && user.sessionGeneration >= 0
    ? user.sessionGeneration : 0;
}

async function createForFollow({ sourceFollowId, followerId, recipientId, recipient, session, now, deadline, remaining }) {
  if (String(recipientId) !== String(recipient._id)) {
    throw new Error('Follow recipient lineage is inconsistent.');
  }
  const generation = recipientGeneration(recipient);
  const pushEligibleAtCreation = recipient.preferences?.notifications?.push === true;
  const targets = pushEligibleAtCreation
    ? await installationRepository.censusFollowTargets({ recipientId, generation, now, session, deadline })
    : [];
  const overflow = targets.length > 500;
  const notification = await notificationRepository.createEvent({
    recipientId,
    type: 'communityFollow',
    eventKey: `communityFollow:${String(sourceFollowId).toLowerCase()}`,
    content: { title: 'New follower', body: 'Someone started following you.' },
    action: { kind: 'none' },
    createdAt: now,
  }, session, remaining);
  await deliveryRepository.createDelivery({
    notificationId: notification._id,
    sourceFollowId,
    followerId,
    recipientId,
    recipientGeneration: generation,
    pushEligibleAtCreation,
    targets: overflow ? [] : targets.map((target) => ({ ...target, status: 'pendingSend' })),
    status: overflow ? 'dead' : targets.length === 0 ? 'done' : 'pending',
    nextAttemptAt: overflow || targets.length === 0 ? null : now,
    code: overflow ? 'FANOUT_LIMIT_EXCEEDED' : targets.length === 0 ? 'NO_TARGETS' : null,
    expiresAt: notification.expiresAt,
    createdAt: now,
  }, session, remaining);
  return notification;
}

module.exports = { createForFollow, recipientGeneration, processClaimedJob, retryDelay, settle };
