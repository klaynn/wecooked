# PRED2 capture and serving — contract PROPOSAL (2026-10-19)

**PROPOSAL ONLY. No owner approval is recorded. Nothing here authorizes production capture, a database change, a deployment, or a route.** It builds on the frozen evaluation policy in `ANALYTICS-PRED1R-predictive-analytics.md`, which this document does not change.

## Why a new contract
PRED1R shipped the pure, dependency-free engine (`forecast-engine.js`, `forecast-evaluation.js`) and states that capture, privacy, client wire and operations are unresolved. Everything below is what those gaps need before any real forecast can be shown.

## Prerequisites (gates, not tasks)
1. STAFF-AUDIT1 S1–S3 accepted (the forecast event shares the winning transaction with the source write and its AuditLog row).
2. Privacy/legal: basis, notice, 24-month raw retention, backup expiry/restoration, erasure of linked events, <5-contributor suppression.
3. A separately approved database target. The Atlas dev user can only reach `wecooked-dev`.
4. A first seal needs day-end + 48 h and verified producer coverage, so no qualified forecast is possible until at least ~26 weeks of verified history exist after capture starts.

## Phases
- **P0 — Observation store (design only).** Daily-observation document: `{ output, recipeId?, reportDate (Asia/Manila), revision, availableAt, coverageVerified, count }`, append-only revisions, no deletes. Pseudonym keys versioned; no names, emails, credentials or payloads.
- **P1 — Producers.** Four events from the PRED1R decision: first recipe publication, favorite add, successful registration, Cook Mode Finish. Each carries a stable event id and timestamp that survive driver retries, written in the same transaction as the source mutation and its AuditLog row. Cook Finish needs durable request idempotency (a prerequisite, not yet built). Event failure fails the mutation; no outbox.
- **P2 — Sealing/coverage job.** Seals a day at day-end + 48 h only when producer coverage is verified from evidence, not from elapsed time. A later invalidating revision supersedes earlier ones.
- **P3 — Adapter.** Reads sealed as-of observations into `forecast()` and the evaluator. Cached forecasts are invalidated when a dependent revision changes; recomputation records the revision identities used.
- **P4 — API.** One read route: authenticated, `monitoring.read`, `no-store`, session/generation/capability revalidated, response allowlisted. Returns per-output status (`qualified`, `insufficient_history`, `insufficient_signal`), baseline disclosure and evaluation metrics. Account-derived cohorts under 5 contributors are suppressed.
- **P5 — Admin view.** Shows status honestly, never an unqualified number. Synthetic data is labeled and never shown as real predictive quality.

## Exact ownership (to be confirmed by the owner)
New: observation model/repository, sealing job, adapter, forecast routes/controller, tests. Touched (producers): `recipe.service.js`, favorites, auth registration, cook-history. Touching those is why S1–S3 acceptance comes first.

## Open owner decisions
1. Approve or amend P0–P5 and the ownership list.
2. Legal/privacy sign-off and retention.
3. Approved DB target for capture and sealing.
4. Whether Cook Finish idempotency is a PRED2 slice or its own milestone.
5. Whether P0 and P3 (no real data, no producers) may start now against synthetic fixtures.
