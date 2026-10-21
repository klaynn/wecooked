# MODERATOR-ANALYTICS1 — substitution gap list, and simple Admin forecast (2026-10-21)

**DRAFT for owner approval.** Implementation status 2026-10-21 (uncommitted, in this worktree): A1 API + moderator screen built; B built client-side; A2 not started. Base: `main` `03c6d7b`, worktree `wecooked-moderator-analytics1`, branch `feat/moderator-analytics1-gap-list`.

## Owner direction (2026-10-21)
- Predictive analytics is reduced to: forecast **total registrations** and **community posts** for the next 7 and 30 days, Admin only, on top of the existing descriptive overview.
- Moderators (recipes, ingredients, substitutions only) get a **gap list**: ingredients users look up substitutes for that have no substitution entry.
- Keep it simple and privacy-light. No per-account events, no typed text.

## Supersedes
`ANALYTICS-PRED2-capture-and-serving-contract-proposal.md` (never approved) is superseded: no observation store, no producers, no sealing job, no per-recipe forecasts, no Cook Finish idempotency work. The 52-week sealed-evaluation policy in `ANALYTICS-PRED1R-predictive-analytics.md` is **not** applied to Slice B; PRED1R engine files stay on `main`, unused by this work. Owner must confirm this amendment.

## Slice A1 — gap list without capture (build first)
- Ingredients (`isActive: true`) with **zero active** substitution rows as `sourceIngredientId`. Show name, category, and number of published recipes using it.
- Read-only API route in the analytics module, gated by `catalog.read_all` (moderator and admin already hold it; **no new capability**), `no-store`, strict empty query, response allowlist, paginated.
- Moderator workspace screen: table sorted by recipe usage, link to the existing substitution authoring flow.

## Slice A2 — anonymous lookup-miss counter
- On `GET /api/v1/substitutions?sourceIngredientId=X` returning **zero active** results, increment a daily counter for X.
- Document shape: `{ ingredientId, date (Asia/Manila), missCount }`. **No user id, session, IP, or query text.** Upsert with `$inc`; failure to count must never fail or slow the lookup (best-effort, fire-and-forget with caught errors).
- Unique index `(ingredientId, date)`; TTL 90 days. Index created on `wecooked-dev` only until separately approved.
- Gap list gains a "misses (30 days)" column and sorts by it. An ingredient is shown with a count only when misses >= 5; below that it appears unranked.
- Staff lookups (moderator/admin) are not counted; only consumer-role requests.
- Privacy-policy sentence (legal owner to confirm wording): aggregate, anonymous counts of ingredient lookups are used to improve the ingredient catalog. Until confirmed, A2 stays off in production.

## Slice B — simple Admin forecast
- Inputs: the existing daily `accountsRegistered` and `postsCreated` buckets. Retained rows only; deleted accounts/posts are absent and the UI says so.
- Method: trailing same-weekday mean, with a plain min/max range from the last 4 matching weekdays. Output: expected total for next 7 and next 30 days per series.
- Minimum history: 8 weeks for the 7-day view, 12 weeks for the 30-day view; otherwise the card says "Not enough data yet" and shows no number.
- Backtest guard: show the estimate only if its error over the last 4 weeks is no worse than "same as last week" (ties pass so a perfectly repeating pattern is not withheld); otherwise show "No reliable estimate".
- Delivered client-side from the already-validated daily buckets (`apps/admin/src/simpleForecast.js`) as an "Estimate" card on the existing analytics screen. No API or response-contract change; the unused `/analytics/forecast` route is left as-is (decision for later: remove).
- Labeled "Estimate"; synthetic data is never shown as real.

## Non-goals
Moderator-application forecast, ingredient-search logging, per-user data, moderator rankings, mobile changes, production DB changes, deployment.

## Acceptance
- A1: ingredient with no active substitution appears; one with an active substitution does not; inactive substitution does not count; consumer gets 403; unauthenticated 401; query params rejected.
- A2: a miss increments exactly one row; a hit does not; counter failure leaves the lookup response unchanged; stored document has no user-identifying field; staff lookups not counted.
- B: below minimum history shows no number; fixtures with known weekday pattern give the expected total; failing backtest hides the estimate; admin-only.

## Phases and gates
1. A1 (no gates). 2. B (needs the amendment confirmation above). 3. A2 (needs counter approval, dev index, policy sentence for production).
Release gates QA-RUNTIME1, PROD-DB-ALIGN1, RELEASE1 are unchanged and not run.

## Open owner confirmations
1. Supersede PRED2 and the 52-week rule for Slice B. 2. Anonymous counter with 90-day TTL and 5-miss threshold. 3. Use `catalog.read_all` for the gap list. 4. History minimums 8/12 weeks.

## Known limits (review 2026-10-21)
- Miss counts are a demand signal, not distinct users: one signed-in consumer can repeat lookups; protection is the app-wide rate limit only (to be confirmed for this route). No identity is stored by design.
- Without the unique index, concurrent first-of-day upserts can create duplicate (ingredient, day) rows; the gap list sums them, so only storage is affected. Indexes are not in required-indexes; creating them (dev first) needs separate approval.
- Each counted miss costs two DB operations (ingredient exists + upsert).
- The 30-day forecast reuses the 7-day backtest verdict; the card says so.
- Not run: vite build, browser check, real-index creation. Independent review covered A1, then A2+B (code read, tests not run by reviewers).
