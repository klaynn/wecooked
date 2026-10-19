# MOBILE-COMM7 Community Ranked Feeds — Contract Proposal

**Status: OWNER-DECIDED SOURCE CONTRACT WITH TEST SCOPE AMENDMENT — 2026-10-19.** The owner selected the feed rules below and authorized focused test files and independent review in chat. No database write, live index migration, provider call, deployment, or change to the existing All/Following/Saved contracts is authorized here.

## 1. Goal and boundary

Add server-ranked **Trending** and **For You** feed modes to Community. The server owns candidate eligibility, ranking, ordering, and pagination. The Mobile app displays the returned order and preserves the current authenticated Community actions.

COMM7 does not change the recipe Trending/For You experience owned by RANK1, add a Community feed to Home, or change the existing All, Following, and Saved contracts. It does not add moderation tooling, reporting, or a user-block feature unless those are explicitly added to scope below.

## 2. Current source facts

- `GET /community/posts`, `/posts/following`, and `/posts/saved` are authenticated and accept `page` and `limit`.
- The global feed is chronological, ordered by `createdAt DESC, _id DESC`; Following and Saved use the same tie order.
- The Community screen currently exposes All, Following, and Saved only.
- Like and bookmark rows are unique per user/post. They have creation timestamps but are deleted on unlike/unbookmark. Comments also have creation timestamps and can be deleted. These collections do not provide immutable historical engagement events.
- The current Community post model has no ranking score, moderation state, visibility field, or block relation. The current feed queries do not define a COMM7 eligibility policy.
- Existing pagination is offset-based. Engagement-based ranking can change between requests, so a score plus ordinary cursor does not by itself guarantee a stable multi-page snapshot.

These facts come from current `main` source. They do not establish production index state or feed-query performance.

## 3. Owner-selected direction

The owner selected these directions in chat on 2026-10-19:

- Trending candidates are posts created during the previous seven days; count current likes and comments with equal weight. Do not use saves.
- For You orders posts by followed authors first, then by the global Trending order. If the viewer follows nobody, use the global Trending order. Do not use the viewer's likes, comments, or saved-post history.
- Keep ranked order in a short-lived per-viewer snapshot while paging.
- Honor existing visibility rules; do not add a block system in COMM7.

| Decision | Frozen selection |
|---|---|
| Trending | Posts created in UTC `[snapshotAt - 7 days, snapshotAt]`; current likes + current comments, equal weight; score descending, then `createdAt DESC`, `_id DESC` |
| Saves | Excluded from ranking |
| For You | Followed authors first, with global Trending order within both groups; if no follows, identical to Trending |
| Personalization | Follow graph and public post data only; no viewer interaction history |
| Eligibility | Author must be `status === 'active'` and have no `deactivatedAt` at snapshot creation and page serving |
| Moderation/blocking | Honor existing visibility; no new moderation, reporting, or block system |
| Pagination | Per-viewer/per-feed snapshot, 15-minute lifetime, top 500 posts; expired cursor returns an explicit error and requires refresh |
| Feed diversity | No per-author cap |

For v1, there is no per-author cap. Existing post order is fully determined by group, score, creation time, and post ID.

## 5. Frozen technical shape

- Trending candidate window is UTC `[snapshotAt - 7 days, snapshotAt]`. Score each eligible post by its current like count plus current comment count, equal weight. Sort by score descending, then `createdAt DESC`, then `_id DESC`. Saves and internal scores are not added to public response metadata. A post with zero interactions remains eligible and is ordered by the same deterministic tie-breaks.
- For You uses the same eligible candidate set and score order, partitioned into authors the viewer follows first and all other authors second. The zero-follow case is identical to Trending. Do not use the viewer's interaction history.
- Add separate authenticated server feed operations for Trending and For You. Keep All, Following, and Saved behavior and response meanings unchanged.
- Store the top 500 ranked post IDs in a per-viewer, per-feed Mongo snapshot, with a 15-minute lifetime. The opaque continuation cursor binds to that snapshot and the authenticated viewer. Return an explicit expired-snapshot response after expiration; the client starts a fresh feed request. Re-resolve posts and authors on every page so deleted or newly ineligible content is omitted; advance the snapshot cursor past omitted entries. Mobile must not sort or deduplicate pages to conceal backend instability.
- COMM7 feed eligibility is limited to existing posts whose authors have `status === 'active'` and no `deactivatedAt` timestamp, checked both when building the snapshot and when serving each page. Do not add a post moderation state, report flow, or block system in this milestone. The current Community author lookup does not enforce these account checks; they apply only to the new ranked feeds.
- Do not return private ranking inputs or internal rank scores in public post DTOs. New snapshot schema and indexes require an exact implementation allowlist and isolated database index verification. Do not add durable engagement events, ranking counters, preference profiles, or migrations.
- Reuse existing post cards and actions. Add Trending and For You controls only when their API modes are implemented; preserve loading, empty, error, refresh, account-switch, accessibility, and existing All/Following/Saved behavior.

## 6. Implementation sequence and exact source allowlist

1. Implement the API snapshot and feed endpoints.
2. Add Mobile Trending and For You modes that preserve server order and use the opaque continuation token.
3. Focused API/Mobile tests and independent source review are authorized. Index/query-plan verification remains a separate gate on an approved isolated Mongo target.
4. Complete browser/device, accessibility, and owner acceptance as separate gates.

Exact source allowlist:

- `apps/api/src/modules/community/community.routes.js`
- `apps/api/src/modules/community/community.validation.js`
- `apps/api/src/modules/community/community.controller.js`
- `apps/api/src/modules/community/community.service.js`
- `apps/api/src/modules/community/community.repository.js`
- `apps/api/src/modules/community/community-feed-snapshot.model.js` (new)
- `apps/api/src/modules/community/community-feed-snapshot.repository.js` (new)
- `apps/api/src/modules/users/user.repository.js`
- `apps/api/src/modules/users/user.service.js`
- `apps/api/src/config/required-indexes.js`
- `apps/mobile/src/api/communityService.js`
- `apps/mobile/src/screens/CommunityScreen.js`
- `apps/api/test/community-ranked-feeds.test.js` (authorized test amendment)
- `apps/api/test/required-indexes.test.js` (updated startup index coverage)
- `apps/api/test/mfa-indexes.test.js` (updated base index counts)
- `apps/mobile/__tests__/communityRankedFeeds.test.js` (authorized test amendment)
- `apps/mobile/__tests__/communityInteraction.test.js` (ranked-tab interaction coverage)
- `apps/mobile/__tests__/communityStaticAudit.test.js` (updated historical expectation)

Database migration scripts, existing feed behavior, other feature areas, and any additional model/index/path remain outside this source allowlist and need a separate amendment.

## 7. Acceptance evidence

- Authenticated access and existing capability/session checks remain authoritative.
- Feed eligibility and moderation rules are applied before ranking and are covered by tests for deleted/unavailable authors and posts.
- Ranking formula, time boundaries, tie order, continuation behavior, empty/low-signal behavior, and concurrent engagement behavior are deterministic and tested.
- No private bookmark count, score, personalization history, or other unapproved signal leaks through the response.
- Existing Community mutations and All/Following/Saved pagination remain compatible.
- API query plans and required indexes are verified on an approved isolated database; browser, accessibility, and device behavior receive separate review.

## 8. Source test and review record

- API COMM7, required-index, and MFA verifier suites: 110 passing tests total. Node's default isolated worker launch first hit Windows `spawn EPERM`; the same API suites passed with `node --test --test-isolation=none`.
- Mobile ranked API client, Community interaction, and Community static audit suites: 79 passing tests total. The static audit needed read-only process access because it shells out to `git`; after that, all 21 static audit tests passed.
- Independent source-review pass found stale historical Community tab assertions and required-index totals. Those expectations were updated to the COMM7 modes and two additional indexes.
- No database connection, index provisioning, query-plan check, device review, or release acceptance was performed.

## References

- `MOBILE-PARITY-AUDIT2-final-product-parity-audit.md` identifies COMM7 as server-ranked Trending and For You, dependent on COMM4, COMM5, and RANK1.
- `MOBILE-RANK1-recipe-ranking-foundation.md` assigns Community Trending and For You to COMM7 and requires a separate frozen Community score/window.
- `MOBILE-COMM4-authoritative-follow-graph.md`, `MOBILE-COMM5-authoritative-post-bookmarks-saved-feed.md`, and `MOBILE-COMM6-recipe-cta-final-community-cards.md` keep ranked modes out of the existing feed slices.
