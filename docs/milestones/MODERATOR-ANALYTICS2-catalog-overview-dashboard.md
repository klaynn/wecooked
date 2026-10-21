# MODERATOR-ANALYTICS2 — moderator catalog overview (descriptive) (2026-10-21)

**Approved by owner 2026-10-21 (blocks, no moderator forecast, moderator Overview; admin keeps existing review-queue callout).** Follows `MODERATOR-ANALYTICS1-substitution-gap-list.md` (branch `feat/moderator-analytics1-gap-list`). Same worktree.

## Goal
Give moderators a read-only "Catalog health" overview for **recipes, ingredients and substitutions only**, so they can see what needs attention. Catalog-level numbers, never per-moderator rankings or activity.

## Data (all from existing collections; no new capture, no new personal data)
| Block | Numbers | Source |
|---|---|---|
| Recipes | published (active), draft, waiting for review (`review.status = pending`), sent back (`review.status = rejected`), archived (`isActive = false`) | `Recipe` |
| Review queue | count waiting, age of the oldest (`review.submittedAt`) | `Recipe.review` |
| Ingredients | active, inactive, active ingredients with no aliases | `Ingredient` |
| Substitutions | active, inactive, active ingredients covered vs uncovered (coverage %) | `Substitution`, `Ingredient` |
| Recent additions | recipes / ingredients / substitutions created in the last 7 and 30 days (Asia/Manila) | `createdAt` |

The existing gap list (ANALYTICS1) stays as the "what to fix first" section and links to the substitutions tab.

## API
`GET /api/v1/catalog-insights/overview` — `noStore`, `authenticate`, `requireCapability(catalog.read_all)` (moderator and admin), empty query only, fixed response allowlist, counts validated as non-negative integers, bounded `maxTimeMS`. Same module as the gap list.

## UI
- **Moderator Overview:** a "Catalog health" card row above the gap list. Honest states (loading / unavailable / zero). Counts are retained records. No charts in the first slice.
- **Admin:** no UI change. The admin overview already shows a "recipes waiting for your review" callout with a link to the review queue (count from the review-queue endpoint), so a second card would repeat it. Admins can still call the same endpoint (catalog.read_all) if a full view is wanted later.

## Not included
Per-moderator workload or rankings, review-time statistics (need STAFF-AUDIT1 paired events, still unaccepted), community moderation metrics, any forecast.

## Predictive for moderators — decision
Not in this slice. If wanted later, the only data-supported candidate is a simple 7/30-day estimate of **new recipe submissions** from `Recipe.createdAt` using the same rule as the Admin estimate (needs 8/12 weeks of history; withheld unless at least as good as "same as last week"). Expected volume is low, so it would mostly show "Not enough history yet". Recommendation: add it only after the dashboard has been used and volume justifies it.

## Acceptance
- Each count matches fixture data for: legacy recipe without `publicationStatus` (counts as published), draft with `review` absent, pending, rejected, archived; ingredient with and without aliases; inactive substitution not counted as coverage.
- Consumer 403, unauthenticated 401, query params 400, `no-store`, allowlisted shape.
- Moderator screen shows the numbers and the three failure/empty states; admin tests and full suites stay green.
- Aggregations verified once against a throwaway local mongod (not Atlas).

## Gates
None beyond owner approval of this draft. No database writes, indexes, migrations or new capability.

## Owner decisions (resolved)
1. Block list approved. 2. Moderator predictive stays out of this slice. 3. Moderator Overview gets the full card; admin keeps its existing review-queue callout (no repeat card). 