# Moderator applications

How a verified user applies for Moderator and how an admin reviews the application.
Status: apply form, review panel, recipe-image upload hardening, staff two-factor,
probation with admin recipe review, and the 90-day answer erase are implemented.

## Apply

`POST /api/v1/staff/moderator-applications` (authenticated).

```json
{ "statement": "plain text, 30-500 characters, at most 3 paragraphs", "guidelinesAccepted": true }
```

- The body is strict: no other field is accepted, so a client cannot send a role, status
  or review field.
- `statement` is validated by `@wecooked/contracts` (`validateModeratorStatement`), the same
  rules the admin form uses: 30-500 characters counted after normalisation, at most 3
  paragraphs, no `<` or `>`, no links (`http`, `https`, `www.`, `scheme://`), no control or
  invisible characters. Letters from any language are allowed. The service re-validates
  before persisting.
- `guidelinesAccepted` must be `true`. The application stores `guidelinesAcceptedAt` and
  `guidelinesVersion` (`MODERATOR_GUIDELINES_VERSION`). Change the version whenever the
  guidelines wording in the admin app (`MODERATOR_GUIDELINES`) changes.
- There is **no waiting period** before applying. Existing rules still apply: an active
  user with a local password and a verified login, one pending application at a time, and a
  24-hour cooldown after a rejection.
- Rate limits: 5 requests per hour per user and 10 per hour per IP, both returning the
  standard `429 RATE_LIMIT_EXCEEDED`.
- The applicant's own response never echoes the statement.

Applications made before this change have no `statement`; the admin panel shows them as
"No details were submitted".

## Review

`GET /api/v1/staff/moderator-applications` (admin, `staff.manage`) returns, per application:
the `statement`, the guidelines record, the applicant (`name`, `email`, `emailVerified`,
`role`, `status`, `createdAt`) and `history`, which lists the applicant's earlier decided
applications (status, dates, rejection reason). Account age is informational only; it never
blocks an application.

In the admin portal the Staff tab has a **Details** button on every application. The dialog
shows the answer, account age, guidelines record and history, with Approve / Reject for
pending applications.

## Recipe image upload

`POST /api/v1/admin/uploads/recipe-image` (moderator, `recipe_image.upload`):

- rate limited to 20 uploads per 15 minutes per moderator, applied before the multipart body
  is parsed;
- a successful upload writes a `catalog.recipe_image.uploaded` audit row with the actor,
  session, provider `assetId` and `sizeBytes`, so an image can be traced to its uploader;
  a failed audit write is logged and never turns a stored upload into an error;
- type, extension and magic bytes must agree and the file is capped at 5 MiB (unchanged).

## Staff two-factor sign-in

Moderators and admins can use the existing authenticator-app (TOTP) factor, and an
operator can make it mandatory for them.

- **Enrollment screen (admin portal):** Settings has a "Two-factor sign-in" section for
  voluntary setup. Setup shows the setup key, asks for the first 6-digit code, then shows
  ten one-time recovery codes once. Turning a factor on ends the session, so the user
  signs in again and answers the code challenge. Enrollment needs a sign-in within the
  last five minutes (`MFA_RECENT_AUTH_REQUIRED` otherwise). No QR code is shown; the user
  types the key.
- **Requirement (`STAFF_MFA_REQUIRED`, default `false`):** when `true`, every staff
  capability (`catalog.*`, `recipe_image.upload`, `users.manage`, `staff.manage`,
  `monitoring.read`) returns `403 MFA_ENROLLMENT_REQUIRED` for a moderator or admin
  without an active factor. Enrollment, `/staff/me`, `/users/me` and sign-out stay
  reachable, and the portal replaces itself with a "Set up two-factor sign-in" screen
  until the account enrolls. The setting is refused at startup unless
  `MFA_ENROLLMENT_ENABLED=true`. If MFA state cannot be read the capability is denied.
- **`GET /staff/me`** adds `mfa: { enabled, required, enrollmentAvailable }` for admin and
  moderator accounts only. Factor material is never read for this check.

### Rollout order (the single admin must not be locked out)

1. Set `MFA_KEYS`, `MFA_ROLLOUT_ENABLED=true` and `MFA_ENROLLMENT_ENABLED=true`, as in
   `docs/runbooks/MOBILE-SEC2-operations.md`, and deploy.
2. Sign in as the admin, open Settings, and enroll. Store the ten recovery codes safely;
   the admin has no other recovery path (a database change by an operator).
3. Sign out and back in to confirm the code challenge works.
4. Only then set `STAFF_MFA_REQUIRED=true` and redeploy. Moderators will be asked to
   enroll at their next sign-in.

A moderator who loses both device and recovery codes is demoted by the admin and
applies again.

## Probation and recipe review

A newly approved moderator is on probation until **10 of their recipes have been approved**
by an admin. Promotion records `moderatorProbation: { startedAt, approvedRecipes: 0 }` on
the user; demotion removes it, so a later re-approval starts again. Moderators promoted
before this existed have no record and are never on probation.

**What a probation moderator can do**

| Area | During probation |
| --- | --- |
| Create drafts, import, upload images | allowed |
| Publish | not allowed: `POST /recipes/:id/publish` returns `403 PROBATION_REVIEW_REQUIRED`; they use `POST /recipes/:id/submit-review` |
| Create a recipe already published (`POST /recipes`) | not allowed (`403 PROBATION_RESTRICTED`) |
| Edit | only their own drafts that are not awaiting review (so approved/published recipes are locked) |
| Archive / restore | only recipes they created |
| Spice drafts and spice automation writes | same as editing: own drafts only |
| Ingredients | read; create new ones; **no edit, archive or delete** of existing ones |
| Substitutions | read only |

**Nobody else can get around the review.** The probation limits above bind the moderator on
probation, but a graduated moderator has full catalog rights, so the review is also protected
from the other side:

- A recipe **waiting for review is frozen for everyone**: it cannot be edited (including spice
  automation and spice-draft writes) or published by any moderator, only approved or sent back by
  the admin (`409 RECIPE_REVIEW_PENDING`).
- A graduated moderator **cannot publish a draft whose author is still on probation**, whether or
  not it was submitted (`403 RECIPE_AUTHOR_ON_PROBATION`). The check reads the author's probation
  inside the publish transaction. The author submits it for review instead.
- Drafts by authors who have graduated, were demoted, or are unknown publish as before, and a
  recipe the admin sent back is editable by its author again.

**Flow.** The moderator submits a complete draft (same readiness and duplicate checks as
publishing). It stays a `draft` with `review: { status: 'pending', submittedAt, submittedBy }`,
so no consumer query can show it, and is locked against edits. An admin with the new
`catalog.review` capability (approve/reject only; no create, edit or archive) works from
`GET /recipes/review-queue`:

- `POST /recipes/review-queue/:id/approve` `{ expectedUpdatedAt }` publishes the recipe and counts
  it toward the author's 10, in one transaction. It is refused if the author is no longer an
  active moderator, or if the recipe changed since the admin read it.
- `POST /recipes/review-queue/:id/reject` `{ expectedUpdatedAt, reason }` (reason up to 500
  characters) returns it to the author as `review.status: 'rejected'` with the reason; they edit
  and submit again.

Audit events: `catalog.recipe.submitted_for_review` (moderator), `catalog.recipe.review_approved`
and `catalog.recipe.review_rejected` (admin).

**In the admin portal.** The admin's Recipes tab shows "Recipes awaiting review" above the
catalog (with a count badge on the nav item and a callout on Overview); the Staff tab shows
"On probation: 3 of 10 recipes approved" beside each moderator. A probation moderator's
Publish button reads "Submit for review", their recipes show "Pending review" or "Changes
requested" with the admin's reason, and their Overview shows their progress. `GET /staff/me`
returns `probation: { active, approvedRecipes, required }` for moderators.

## Answer retention

The applicant's free-text answer is erased 90 days after the decision. The status, reviewer,
dates, rejection reason, guidelines record and audit log remain; `statementErasedAt` records
when. Pending applications are never touched. The API runs the erase daily on its own
(first run one minute after start; idempotent; failures are logged and retried). To see what
is due or erase on demand: `node scripts/purge-moderator-statements.js [--apply]` (dry run by
default).

## Not built yet

- An admin control to end a moderator's probation early.
- An index for the review queue query (it scans drafts today, which is fine at current volume;
  adding one needs the release-managed index process).
