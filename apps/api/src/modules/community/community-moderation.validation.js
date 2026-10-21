const { z } = require('zod');
const { objectIdSchema } = require('../../shared/validation/object-id');
const { freeTextRefinement } = require('../../shared/validation/free-text');
const { FREE_TEXT_MIN } = require('@wecooked/contracts');

const REMOVAL_REASON_MAX_LENGTH = 500;

const pageSchema = z.coerce.number().int().min(1).default(1);
const limitSchema = z.coerce.number().int().min(1).max(100).default(20);

const listModerationPostsSchema = z.object({
  query: z.object({
    status: z.enum(['reported', 'all', 'removed'], 'Invalid status.').default('reported'),
    page: pageSchema,
    limit: limitSchema,
  }).strict(),
});

const postParamsSchema = z.object({
  params: z.object({ postId: objectIdSchema }).strict(),
  body: z.object({}).strict().default({}),
});

const commentParamsSchema = z.object({
  params: z.object({ commentId: objectIdSchema }).strict(),
  body: z.object({}).strict().default({}),
});

const removalReasonSchema = z
  .string('A reason is required.')
  .trim()
  .min(FREE_TEXT_MIN.rejectionReason, `Reason must be at least ${FREE_TEXT_MIN.rejectionReason} characters.`)
  .max(REMOVAL_REASON_MAX_LENGTH, `Keep the reason to ${REMOVAL_REASON_MAX_LENGTH} characters or fewer.`)
  .superRefine(freeTextRefinement({ requireLetter: true, allowNewlines: true, quality: true, maxWord: 45 }));

const removePostSchema = z.object({
  params: z.object({ postId: objectIdSchema }).strict(),
  body: z.object({ reason: removalReasonSchema }).strict(),
});

const removeCommentSchema = z.object({
  params: z.object({ commentId: objectIdSchema }).strict(),
  body: z.object({ reason: removalReasonSchema }).strict(),
});

module.exports = {
  REMOVAL_REASON_MAX_LENGTH,
  listModerationPostsSchema,
  postParamsSchema,
  commentParamsSchema,
  removePostSchema,
  removeCommentSchema,
};
