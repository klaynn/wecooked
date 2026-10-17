const NotificationDelivery = require('./notification-delivery.model');
const { randomUUID } = require('node:crypto');

// A later send can still introduce an accepted ticket ID. An unresolved send
// may also have reached Expo without a stored ID, so neither proves uniqueness.
function cleanupBarrier(targets, target) {
  if (targets.some((item) => item.status === 'pendingSend' || item.status === 'sending')) return 'defer';
  if (targets.some((item) => item.status === 'unknown' && !item.ticketId
    && item.sendAttempts > 0)) return 'unsafe';
  const current = targets.find((item) => item.installationId === target.installationId);
  if (!current || !current.cleanupPending || current.status !== 'providerRejected'
    || current.code !== 'DEVICE_NOT_REGISTERED' || current.token !== target.token
    || String(current.sessionId) !== String(target.sessionId)
    || current.bindingGeneration !== target.bindingGeneration
    || (current.ticketId || null) !== (target.ticketId || null)) return 'unsafe';
  if (current.ticketId && targets.filter((item) => item.ticketId === current.ticketId).length !== 1) {
    return 'unsafe';
  }
  return 'ready';
}

async function createDelivery(data, session, remaining) {
  if (!remaining) return NotificationDelivery.create([data], { session }).then(([row]) => row);
  const row = new NotificationDelivery({ ...data, updatedAt: data.createdAt || new Date() });
  await row.validate();
  await NotificationDelivery.collection.insertOne(row.toObject(), { session, timeoutMS: remaining() });
  return row;
}

function findByNotificationId(notificationId, timeoutMS) {
  const query = NotificationDelivery.findOne({ notificationId })
    .select('notificationId sourceFollowId +followerId recipientId');
  return timeoutMS ? query.setOptions({ maxTimeMS: timeoutMS, timeoutMS }) : query;
}

function leaseFilter(id, token) {
  return {
    _id: id, status: 'leased', leaseToken: token,
    $expr: { $gt: ['$leaseUntil', '$$NOW'] },
  };
}

// The delivery guard and exact installation update share one transaction.
// Renewing the delivery document makes a concurrent lease takeover conflict,
// including a takeover between the guard and installation update.
async function cleanupExactLeased(job, target, installations, now, timeoutMS = 2000) {
  const session = await NotificationDelivery.db.startSession();
  let committed = false;
  try {
    session.startTransaction({ maxCommitTimeMS: timeoutMS });
    const current = await NotificationDelivery.collection.findOneAndUpdate({
      ...leaseFilter(job._id, job.leaseToken),
      $expr: { $gt: ['$leaseUntil',
        { $dateAdd: { startDate: '$$NOW', unit: 'second', amount: 10 } }] },
    }, [{ $set: {
      leaseUntil: { $dateAdd: { startDate: '$$NOW', unit: 'second', amount: 60 } },
      updatedAt: '$$NOW',
    } }], { session, returnDocument: 'after', timeoutMS });
    if (!current) return false;
    if (cleanupBarrier(current.targets, target) !== 'ready') return false;
    await installations.unregisterExactSnapshot(target, job.recipientId, now, timeoutMS, session);
    await session.commitTransaction({ timeoutMS });
    committed = true;
    return true;
  } finally {
    if (!committed && session.inTransaction()) await session.abortTransaction();
    await session.endSession();
  }
}

async function claimDue({ timeoutMS = 2000 } = {}) {
  const token = randomUUID();
  return NotificationDelivery.collection.findOneAndUpdate({
    $and: [
      { $expr: { $gt: ['$expiresAt', '$$NOW'] } },
      { $or: [
        { status: 'pending', nextAttemptAt: { $type: 'date' },
          $expr: { $lte: ['$nextAttemptAt', '$$NOW'] },
          $or: [
            { 'targets.status': { $in: ['pendingSend', 'sending'] } },
            { 'targets.cleanupPending': true },
            { 'targets.status': 'waitingReceipt' },
          ] },
        { status: 'leased', $expr: { $lte: ['$leaseUntil', '$$NOW'] } },
      ] },
    ],
  }, [{ $set: {
    status: 'leased', leaseToken: token,
    leaseUntil: { $dateAdd: { startDate: '$$NOW', unit: 'second', amount: 60 } },
    updatedAt: '$$NOW',
  } }], {
    sort: { status: 1, nextAttemptAt: 1, leaseUntil: 1, _id: 1 },
    returnDocument: 'after', timeoutMS,
  });
}

async function reserveBatch(job, installationIds, timeoutMS = 2000) {
  const result = await NotificationDelivery.collection.findOneAndUpdate(
    leaseFilter(job._id, job.leaseToken),
    [{ $set: {
      targets: { $map: { input: '$targets', as: 'target', in: {
        $cond: [
          { $in: ['$$target.installationId', { $literal: installationIds }] },
          { $mergeObjects: ['$$target', {
            status: 'sending', sendAttempts: { $add: ['$$target.sendAttempts', 1] },
            lastAttemptAt: '$$NOW', code: null,
          }] },
          '$$target',
        ],
      } } },
      updatedAt: '$$NOW',
    } }],
    { returnDocument: 'after', timeoutMS }
  );
  return result;
}

async function reserveReceiptBatch(job, installationIds, timeoutMS = 2000) {
  const result = await NotificationDelivery.collection.findOneAndUpdate(
    leaseFilter(job._id, job.leaseToken),
    [{ $set: {
      targets: { $map: { input: '$targets', as: 'target', in: {
        $cond: [
          { $and: [
            { $in: ['$$target.installationId', { $literal: installationIds }] },
            { $eq: ['$$target.status', 'waitingReceipt'] },
          ] },
          { $mergeObjects: ['$$target', {
            receiptProbes: { $add: ['$$target.receiptProbes', 1] },
            nextReceiptAt: { $dateAdd: { startDate: '$$NOW', unit: 'hour', amount: 1 } },
          }] },
          '$$target',
        ],
      } } },
      updatedAt: '$$NOW',
    } }],
    { returnDocument: 'after', timeoutMS }
  );
  return result;
}

async function saveLeased(job, targets, { status, code = null, nextDelayMS = null }, timeoutMS = 2000) {
  const result = await NotificationDelivery.collection.updateOne(
    leaseFilter(job._id, job.leaseToken),
    [{ $set: {
      targets: { $literal: targets }, status, code,
      nextAttemptAt: nextDelayMS == null ? null
        : { $dateAdd: { startDate: '$$NOW', unit: 'millisecond', amount: nextDelayMS } },
      leaseToken: null, leaseUntil: null, updatedAt: '$$NOW',
    } }],
    { timeoutMS }
  );
  return result.matchedCount === 1;
}

async function saveDuringLease(job, targets, timeoutMS = 2000) {
  const result = await NotificationDelivery.collection.updateOne(
    leaseFilter(job._id, job.leaseToken),
    [{ $set: { targets: { $literal: targets }, updatedAt: '$$NOW' } }],
    { timeoutMS }
  );
  return result.matchedCount === 1;
}

async function backlogSummary(timeoutMS = 1000) {
  return NotificationDelivery.collection.aggregate([
    { $project: {
      status: 1, code: 1, nextAttemptAt: 1, leaseUntil: 1, createdAt: 1,
      firstReceiptDue: { $min: { $filter: { input: '$targets.nextReceiptAt',
        as: 'due', cond: { $ne: ['$$due', null] } } } },
      unsentCount: { $size: { $filter: { input: '$targets', as: 'target',
        cond: { $in: ['$$target.status', ['pendingSend', 'sending']] } } } },
      duplicateTicketTargets: { $size: { $filter: { input: '$targets', as: 'target',
        cond: { $eq: ['$$target.code', 'DUPLICATE_TICKET_ID'] } } } },
    } },
    { $group: {
      _id: { status: '$status', code: '$code' }, count: { $sum: 1 },
      duplicateTicketTargets: { $sum: '$duplicateTicketTargets' },
      beyondSendWindow: { $sum: { $cond: [{ $and: [
        { $gt: ['$unsentCount', 0] },
        { $lte: ['$createdAt', { $dateSubtract: { startDate: '$$NOW', unit: 'hour', amount: 24 } }] },
      ] }, 1, 0] } },
      oldestDue: { $min: '$nextAttemptAt' }, oldestLease: { $min: '$leaseUntil' },
      oldestReceiptDue: { $min: '$firstReceiptDue' },
    } },
    { $sort: { '_id.status': 1, '_id.code': 1 } },
    { $limit: 65 },
  ], { maxTimeMS: timeoutMS, timeoutMS }).toArray();
}

module.exports = { createDelivery, findByNotificationId, claimDue, reserveBatch, reserveReceiptBatch,
  saveLeased, saveDuringLease, backlogSummary, leaseFilter, cleanupBarrier, cleanupExactLeased };
