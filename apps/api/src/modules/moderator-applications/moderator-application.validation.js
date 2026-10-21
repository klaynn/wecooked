const { z } = require('zod');
const {
  normalizeModeratorStatement,
  validateModeratorStatement,
} = require('@wecooked/contracts');
const { objectIdSchema } = require('../../shared/validation/object-id');
const { freeTextRefinement } = require('../../shared/validation/free-text');
const { FREE_TEXT_MIN } = require('@wecooked/contracts');
const {
  APPLICATION_STATUSES,
  REJECTION_REASON_MAX_LENGTH,
} = require('./moderator-application.model');

const emptyBodySchema = z.object({}).strict();
const pageSchema = z.coerce.number().int().min(1).default(1);
const limitSchema = z.coerce.number().int().min(1).max(100).default(20);

const statementSchema = z
  .string('Tell us why you want to moderate.')
  .transform(normalizeModeratorStatement)
  .superRefine((value, context) => {
    for (const message of validateModeratorStatement(value)) {
      context.addIssue({ code: 'custom', message });
    }
  });

// .strict() so no role/status/review field can ride along on the request.
const applySchema = z.object({
  body: z
    .object({
      statement: statementSchema,
      guidelinesAccepted: z.literal(true, 'Accept the moderator guidelines to apply.'),
    })
    .strict(),
});

const listSchema = z.object({
  query: z
    .object({
      status: z.enum(APPLICATION_STATUSES, 'Invalid application status.').default('pending'),
      page: pageSchema,
      limit: limitSchema,
    })
    .strict(),
});

const decisionParamsSchema = z.object({
  params: z.object({ applicationId: objectIdSchema }).strict(),
  body: emptyBodySchema,
});

const rejectionSchema = z.object({
  params: z.object({ applicationId: objectIdSchema }).strict(),
  body: z
    .object({
      reason: z
        .string()
        .trim()
        .min(FREE_TEXT_MIN.rejectionReason, `Rejection reason must be at least ${FREE_TEXT_MIN.rejectionReason} characters.`)
        .max(
          REJECTION_REASON_MAX_LENGTH,
          `Rejection reason must be ${REJECTION_REASON_MAX_LENGTH} characters or fewer.`
        )
        .superRefine(freeTextRefinement({ requireLetter: true, allowNewlines: true, quality: true, maxWord: 45 })),
    })
    .strict(),
});

const demotionSchema = z.object({
  params: z.object({ userId: objectIdSchema }).strict(),
  body: emptyBodySchema,
});

module.exports = { applySchema, listSchema, decisionParamsSchema, rejectionSchema, demotionSchema };
