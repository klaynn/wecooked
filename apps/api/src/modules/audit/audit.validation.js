const { z } = require('zod');
const { objectIdSchema } = require('../../shared/validation/object-id');
const { EVENT_TYPES, TARGET_TYPES, OUTCOMES } = require('./audit-log.model');

function scalar(schema) {
  return z.preprocess((value) => value === undefined || typeof value === 'string' ? value : null,
    schema.optional());
}
const timestamp = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const querySchema = z.object({
  eventType: scalar(z.enum(EVENT_TYPES)),
  actorUserId: scalar(objectIdSchema),
  targetType: scalar(z.enum(TARGET_TYPES)),
  targetId: scalar(objectIdSchema),
  outcome: scalar(z.enum(OUTCOMES)),
  from: scalar(timestamp),
  to: scalar(timestamp),
  limit: scalar(z.coerce.number().int().min(1).max(100).default(20)),
  cursor: scalar(z.string().min(1).max(2048).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)),
}).strict().superRefine((query, ctx) => {
  if (query.targetId && !query.targetType) ctx.addIssue({ code: 'custom', path: ['targetId'], message: 'targetType is required.' });
  if (query.from && query.to && (query.from >= query.to ||
    query.to.getTime() - query.from.getTime() > 90 * 86400000)) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'Invalid audit time span.' });
  }
});

const listAuditLogsSchema = z.object({ query: querySchema });
module.exports = { listAuditLogsSchema };
