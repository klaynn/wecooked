# PRED1R amended evaluation contract — 2026-10-18

**Evaluation policy FROZEN by the owner's October 18 decisions and explicit sealed-baseline approval.** This document supersedes the evaluation/history/baseline clauses of the unchanged `ANALYTICS-PRED1R-contract-proposal-2026-10-18.md` (SHA256 `4E31006A7921A97BE2B650F76CA51D3167C15B96096EDC9041C91B023DD1AE25`). It does not freeze unresolved capture, privacy, client wire, or operational protocols. No production capture, database change, deployment, or protected V1 integration is authorized.

## Binding temporal and evaluation rules

- UTC instants, Asia/Manila reporting dates, half-open daily intervals, midnight origins and the next seven complete calendar days. The API may schedule another request for the next midnight; this pure slice rejects non-midnight origins.
- A first seal cannot be available before day-end plus 48 hours, and requires verified producer coverage. Elapsed time alone is insufficient evidence. Each daily observation has a positive revision, explicit `availableAt` instant and `coverageVerified` boolean. Later versions may invalidate coverage. Never fall back to an earlier valid revision after a newer invalidation available at the origin.
- At each historical origin, use only the latest revision actually available by that origin. Later-finalized and revised values must never enter historical model training or baselines. Missing observations are never zero. A verified, sealed zero is a real observation.
- The seasonal baseline uses the latest sealed matching weekday for each forecast day and discloses that actual reference date and its age. The trailing baseline uses the seven latest sealed **consecutive** daily observations, disclosing every date, interval, and age. A gap in the required interval returns `insufficient_history`; do not skip across it or manufacture values. Older observations are disclosed rather than mislabeled as the immediately preceding week. No new unapproved maximum-age threshold is imposed.
- Model training also uses only sealed as-of observations, in an expanding window from a fixed start. Require at least 26 continuous complete training weeks at the first origin; then 26 weekly, time-ordered, nonoverlapping seven-day holdouts. This is 52 weeks of training/holdout observations, with explicit additional calendar availability delays. Neither 78 weeks nor exactly-on-the-52-week-anniversary qualification is required. A missing fold is reported, not replaced by a later convenient fold.
- Every actual evaluation day must have verified sealed coverage at evaluation time. Final qualification waits for the last holdout's seal. Subsequent revisions invalidate dependent cached forecasts/evaluations; recomputation must retain historical as-of inputs and disclose actual revision identities. Serving/caching/invalidation enforcement is a later phase.
- Compute pooled daily-point MAE across the fixed 26 folds. The stronger baseline is the lower pooled MAE of the two precomputed comparators, selected once across those same folds; a tie deterministically selects seasonal. Compare each model fold against that same comparator. Ties are non-wins. A zero-MAE comparator cannot support a strict improvement claim.
- Independently per output and per recipe: at least 200 pooled actual counts and 10 nonzero folds; model pooled MAE at least 10% lower than the stronger baseline; at least 70% of 26 folds must beat it; absolute pooled signed bias no greater than 10% of pooled actual counts. Signed bias is `sum(predicted - actual)`. WAPE is `sum(abs(predicted - actual))/sum(actual)` and is null at zero pooled actuals.
- Before scoring/displaying a recipe forecast require at least 20 favorite adds in verified pre-origin history and historical eligibility at that origin. A recipe must be currently active/published for presentation, preserving legacy publicationStatus compatibility; no additional ingredient completeness policy. Qualified seven-day expected totals may be sorted as ranks without claiming separately established ranking superiority.
- Low/missing history is `insufficient_history`; complete but low activity or failed accuracy/bias qualification is `insufficient_signal`. Never relax thresholds, fabricate history, or call synthetic test success evidence of real predictive quality.

## Other owner decisions retained

Five outputs use four events: first recipe publication, favorite adds, per-recipe eligible favorite forecasts/ranks, successful new-account registrations, and seven daily distinct recorded Cook Mode Finish-account counts. The Cook sum is account-days, not seven-day unique accounts or proof of cooking. Durable Finish request idempotency is required. Stable source/event identities and timestamps must survive driver retries; source, required AuditLog and forecast event share the winning transaction. Event failure prevents successful uncaptured mutation; no asynchronous outbox amendment is approved.

Purpose remains restricted internal operational analytics. Versioned keyed pseudonyms remain personal data; minimize fields, forbid raw names/emails/credentials/payloads, erase linked identifiable events and invalidate/recompute derived data. Suppress account-derived cohorts with fewer than five distinct contributors. Raw retention maximum 24 months remains conditional on privacy/legal approval. Legal basis, notice, retention compliance, backup expiry/deletion/restoration and suppression safeguards are unresolved gates before identifiable production capture or real account-derived presentation. Future API requires authentication, monitoring.read, no-store, current session/generation/capability revalidation and response allowlisting.

## Exact isolated pure implementation scope

Owned worktree: `wecooked-pred1r-sealed-evaluation`, branch `feat/pred1r-sealed-evaluation-20261018`, clean source reference `0e619541ba5494e644371999ac4b9b383c324a36`. This clean reference supports dependency-free synthetic pure evaluation only; it is **not** an accepted S1–S3 capture baseline. No existing file, producer, User/Recipe/Favorite/CookHistory, shared index, API route, Admin or descriptive Analytics1 path is owned by this slice.

Exact new paths from the original Phase 0/2 proposal:

- `docs/milestones/ANALYTICS-PRED1R-predictive-analytics.md`
- `apps/api/src/modules/analytics/forecast-engine.js`
- `apps/api/src/modules/analytics/forecast-evaluation.js`
- `apps/api/test/forecast-engine.test.js`
- `apps/api/test/forecast-evaluation.test.js`

No imports/copies/changes to the preserved three untracked `packages/pred1-pure` files. The pure engine implements a distinct sealed-input weekday-mean candidate; no deployment adapter or real-event read exists. Structured coverage/eligibility inputs are test fixtures, not authenticated production proof. Production adapters must establish trustworthy coverage, eligibility, transaction and revision evidence; an input boolean does not satisfy that gate.

Require independent temporal/evaluation review and focused synthetic adversarial regressions before source acceptance. Exact accepted S1–S3 integration, ownership reconciliation, privacy/legal clearance and a separately approved database target remain prerequisites for capture. Protected V1 integration needs its own exact reviewed handoff and permission.
