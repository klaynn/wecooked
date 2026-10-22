# MOBILE-NOTIF4 — Inbox producers (comments, likes, meal-plan reminders)

**Status: IMPLEMENTED on the owner's direct instruction (2026-10-22); contract never formally frozen and not independently reviewed.** Decisions D1–D3 are recorded in section 3a. Treat this document as the record of what was built, not as a frozen contract.
**Date:** 2026-10-22. **Base:** `main` @ `dbc3c38` (dirty tree: uncommitted notification fixes are separate work and must be committed/branched first).

## 1. Scope (owner, 2026-10-22: "only this")
Inbox rows are written for exactly four event types and nothing else:

| Type | Trigger | Producer | Today |
|---|---|---|---|
| `communityFollow` | someone follows you | `community.service.followUser` | Working (NOTIF3), unchanged |
| `communityComment` | someone comments on your post | `community.service.createComment` | Type exists, no producer |
| `communityLike` | someone likes your post | `community.service.likePost` | Type exists, no producer |
| `cookReminder` | your meal-plan reminder came due | server, on inbox list | Type exists, no producer |

Explicit non-goals: cook-timer alerts (phone-only), `savedRecipe`, `cookCompleted`, `collectionCreated`, any self-action, push delivery (the delivery pump stays disabled; NOTIF3 owns it).

## 2. Supersedes (owner approval required)
- NOTIF3 §"only NOTIF3 producer … Likes/comments remain excluded" — extended to comment/like.
- MEAL4 decision 1 "not … NOTIF3 inbox producer" — extended for the inbox row only; the local OS reminder is unchanged and still phone-local.

## 3. Design
Common: reuse `notification.repository.createEvent`, the existing unique `(recipientId, eventKey)` index, 90-day expiry, and the `notification.model` content/action discriminators. Never notify yourself. Respect `preferences.notifications` for the recipient (comment/like/follow: skip when recipient is inactive; reminders: skip when `reminders !== true`). Content is server-derived only; no client-supplied text.

- **Comment:** after the comment row commits, write `communityComment`, `eventKey = communityComment:<commentId>`, `{ title: 'New comment', body: 'Someone commented on your post.' }`, recipient = post author. Skip when author is the commenter.
- **Like:** `communityLike`, `eventKey = communityLike:<postId>:<likerId>` (unlike then re-like does not re-notify). Recipient = post author. Grouping ("5 people liked…") is a display concern: DECISION D2.
- **Reminder:** on `GET /notifications`, before paging, upsert one `cookReminder` per owned meal-plan entry whose `reminder.fireAt <= now` and `> max(now - 24h, notificationsEnabledSince)`; `eventKey = cookReminder:<entryId>:<reminderRevision>`, `createdAt = fireAt`, `action = { kind: 'mealPlan', entryId }`, generic text "Meal plan reminder" / "You have a planned meal." Idempotent via the unique index; bounded batch size.
- **Navigation:** reminder rows use the existing `mealPlan` action. Comment/like rows use `action: { kind: 'none' }` (informational) because there is **no single-post API route and the Community screen does not consume `params.postId`** (verified 2026-10-22). Tap-to-post is a later slice (DECISION D1).

## 3a. Owner decisions and implementation status (2026-10-22)
- **D1 resolved by owner:** build the missing single-post route and make Community open a linked post, so comment/like rows are tappable (`action: communityPost`), instead of shipping informational rows. Implemented as `GET /community/posts/:postId` plus `CommunityScreen` consuming `route.params.postId` (existing `actionDestination` target and navigation-shell audit unchanged).
- **D2:** one row per like, idempotent per (post, liker). No grouping/cap yet (open).
- **D3:** no backfill; reminders materialize only when due within the last 24 hours.
- **Status:** IMPLEMENTED, TESTS PASS (see section 6). NOT reviewed by a separate reviewer; NOT run on a device; NOT deployed; no migration run.

## 4. Allowlist (proposed; amend BEFORE adding a path)
*Actual paths touched (amended 2026-10-22):* API production — `community.service.js`, `community.controller.js`, `community.routes.js`, `community.validation.js`, `notification.service.js`, `meal-plan.repository.js`, new `notification-producer.service.js`. API tests (new) — `community-single-post.test.js`, `notif4-inbox-producers.test.js`. Mobile — `src/api/communityService.js`, `src/screens/CommunityScreen.js`; tests `communityService.test.js` (extended), new `communityLinkedPost.test.js`. `notification.repository.js` was not needed.

*Original proposal:*
Production: `apps/api/src/modules/community/community.service.js`, `apps/api/src/modules/notifications/notification.service.js`, `apps/api/src/modules/notifications/notification.repository.js`, `apps/api/src/modules/meal-plan/meal-plan.repository.js`.
Tests (existing files extended unless noted): `apps/api/test/community-routes.test.js`, `notification-repository.test.js`, `notification-routes.test.js`, `meal-plan-repository.test.js`, plus new `apps/api/test/notif4-inbox-producers.test.js`.
Mobile: none expected (rows render through the existing inbox and `actionDestination`). Any mobile path requires an amendment.
No migration is expected (unique `eventKey` index already present: `required-indexes.js`); any index change is a separate owner-approved action.

## 5. Decisions needed
- **D1 — Comment/like tap target.** Recommended: ship informational rows now (`action: none`); add a single-post API + screen later as its own slice. Alternative: block comment/like until that exists.
- **D2 — Like volume.** Recommended: one row per like (idempotent key) in this slice, with a per-post-per-recipient cap or rolling collapse decided at freeze. Alternative: defer likes.
- **D3 — Backfill.** Recommended: no backfill of reminders that came due before the preference was on or before deploy.

## 6. Acceptance (testable)
1. Comment/like by another user creates exactly one row for the post author; self-action creates none; duplicate request creates none.
2. Due reminder produces exactly one row per entry+revision across repeated list calls; edited/cleared/future/disabled reminders produce none.
3. Rows respect recipient state, expiry (exactly 90 days), read/archive behavior, and cross-user isolation.
4. Producer failure never fails the originating like/comment/list response (bounded, logged, no PII).
5. `node --test` on the allowlisted API tests passes; mobile suite unchanged.

Evidence (2026-10-22, branch `fix/mobile-notifications-device-bugs`, uncommitted):
- TESTS PASS — API `npm test` (cwd `apps/api`): 3071 tests, 3050 pass, 0 fail, 21 skipped. Mobile `npx jest` (cwd `apps/mobile`): 2543 pass; 1 fail in `appConfig.test.js`, caused by the owner's uncommitted `local-lan` edit to `app.config.js`, not by this work.
- `node --check` on all changed API files: ok. `git diff --check`: clean.
- SOURCE REVIEW: NOT RUN. RUNTIME/PHYSICAL (device, real Mongo, push): NOT RUN - NOT CLAIMED AS PASS. Delivery pump remains disabled (NOTIF3).
