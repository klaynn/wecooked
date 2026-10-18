# STAFF-AUDIT1 S3 — proposed Section 22 amendment (PROPOSED — NOT APPROVED)

Status: **PROPOSAL ONLY. No owner approval exists.** Nothing here changes the frozen STAFF-AUDIT1 contract, waives a gate, or accepts S3. The frozen contract text on `main` ends at section 20.3; the "Section 22" referred to in the mission handoff (FINAL S3 STATUS OVERRIDE, 2026-10-18) is not present in any file in the repository, so this document supplies the exact wording being proposed.

## Why it is needed

The 2026-10-18 handoff records S3 as BLOCKED for two reasons: (1) the identical-publication retry test must assert that the returned publication receipt equals the persisted receipt; (2) a true post-commit lost-acknowledgement scenario is "NOT VERIFIED", and the existing contract does not allow an unverified scenario to count as passed. The same handoff says the owner must explicitly approve separating S3 *integration* acceptance from the remaining *release* fault-injection gate before the acceptance policy changes.

## Evidence gathered since (2026-10-19, newly executed)

- A loopback-only TCP proxy (`apps/api/test/helpers/tcp-fault-proxy.js`) swallows the server's reply to `commitTransaction` after the server has committed, then destroys the client socket. `apps/api/test/staff-audit1-s1-wire-fault-mongo.test.js` drives the shared `runPrivilegedAuditTransaction` runner through it on an isolated single-node replica set.
  - One lost reply: the driver retries the commit, the mutation and the signed audit row each exist exactly once, the business callback ran once.
  - Six consecutive lost replies: same result (seven commit attempts, one callback call, one mutation, one audit row).
- NOT demonstrated: a loss that outlasts the driver's 120 s `withTransaction` retry limit (the `AUDIT_TXN_INDETERMINATE` branch is exercised only by wrapper injection), failover, and majority-commit timeout.
- **Correction (2026-10-19, later): the S3 suite and receipt logic were located.** They live in the dirty `wecooked-v1` tree, not in the `wecooked-staff-audit1-s3-parallel` worktree (which holds an earlier 5-test version) and not in any Git commit:
  - `apps/api/test/staff-audit1-s3-routes-mongo.test.js` in `wecooked-v1` (SHA-256 `e37fe65a654f2dc56b40564def43f35cb5924f66c253659180863759345aa4d1`, identical to the 2026-10-18 closeout record) contains the 15 physical tests. Its receipt assertion is already in place: the identical-publication retry asserts `retry.body.data.spiceDraft.publication` deep-equals the persisted receipt, plus actor id, timestamp, inputVersion, reviewDigest, recipeVersion and recipeUpdatedAt.
  - Receipt logic is part of the **spice-draft publication feature** (`recipe-spice-draft.service.js`, `recipe-spice-draft.model.js`, `recipe-spice-automation.service.js`), which is untracked/modified only in `wecooked-v1` and is **not on `main`**.
  - Closeout record (kept outside the repo): `%TEMP%wecooked-staff-audit1-s3-qa-20261018s3-closeout-evidence.txt` and `s3-physical-result.txt`.
  - Re-executed 2026-10-19 on a fresh loopback replica set (MongoDB 8.0.34, `enableTestCommands=1`): `node --test --test-isolation=none test/staff-audit1-s3-routes-mongo.test.js` from `wecooked-v1/apps/api` → **15 pass, 0 fail, 0 skipped**. (Without `enableTestCommands` the four failpoint tests skip, which is not a pass.)
  - Consequence: item (1) of the handoff blockers (receipt comparison) is already implemented and passing; only item (2) (true post-commit lost acknowledgement) and the owner's acceptance-policy decision remain. Integrating S3 into `main` additionally requires the spice-draft feature to be separately contracted, reviewed and integrated, or S3 to be re-scoped to exclude it. Porting the 5-test S3 worktree diff onto current `main` conflicts in 17 recipe-module hunks.

## Proposed wording (insert as section 22)

> **22. S3 acceptance split (proposed).**
> 22.1 S3 *integration acceptance* requires: (a) the S3 physical replica-set suite passes, including an identical-publication retry assertion that the returned publication receipt equals the persisted receipt; (b) the shared transaction runner is shown, with a wire-level post-commit lost-acknowledgement fault on an isolated replica set, to leave exactly one committed mutation and one signed audit row and never to replay the business callback when the driver absorbs the loss; (c) an independent source and test review passes.
> 22.2 The scenario in which acknowledgement loss outlasts the driver retry limit and surfaces `AUDIT_TXN_INDETERMINATE`, together with primary failover and majority-commit timeout, remains a **release** gate. It must be exercised on a capable multi-node target before any production activation of audit logging. It does not block integration of S3, S4 or S5 source.
> 22.3 Nothing in this section accepts S3 on the basis of unit tests, relaxes section 10, or authorizes any database, Atlas, or deployment operation.

## Behavioral consequences if approved

- S3 may be integrated once 22.1 (a)–(c) pass; S4 and S5 unblock for source development in the existing order.
- Production activation of STAFF-AUDIT1 stays blocked by section 10 and 22.2.
- If rejected, S3, S4 and S5 remain blocked and the wire-fault evidence above stands as supplementary evidence only.

## Decisions required from the owner

1. Approve, amend or reject the wording above.
2. Decide how S3 reaches `main`: (a) contract, review and integrate the spice-draft publication feature first, then S3 on top; or (b) re-scope S3 to the catalog producers (ingredients, substitutions, recipe create/update/publish/archive) without spice-draft publication. Either way the recipe-module port must be redone semantically against the post-`4e283bc` recipe code.
