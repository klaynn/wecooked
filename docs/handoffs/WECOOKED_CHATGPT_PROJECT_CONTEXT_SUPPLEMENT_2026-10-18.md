# WeCooked --- ChatGPT Project Context Supplement

**Prepared:** 2026-10-18\
**Purpose:** Transfer important decisions, priorities, and constraints
discussed in the WeCooked ChatGPT project into Claude Code.\
**Use with:**
`CLAUDE_CODE_WECOOKED_CROSS_MILESTONE_RECONCILIATION_2026-10-18.md` and
`wecooked_context_read_first_packet_2026-10-17.zip`.

> This document summarizes conversation context, not live repository
> evidence. Claude Code must verify current files, branches, contracts,
> approvals, and test results. Where this document conflicts with
> current authorized source documents or live state, report the conflict
> and do not guess.

## 1. How to use this context

Read these resources in order:

1.  `CLAUDE_CODE_WECOOKED_CROSS_MILESTONE_RECONCILIATION_2026-10-18.md`
    --- current task: reconcile milestones and dependencies, then
    continue authorized work.
2.  `wecooked_context_read_first_packet_2026-10-17.zip` --- inspect its
    contents and read relevant original handoffs/contracts. Do not
    assume every archived status is current.
3.  This supplement --- ChatGPT conversation decisions and constraints
    that Claude cannot see automatically.
4.  Live repository state, current frozen contracts, exact-path
    allowlists, and latest evidence --- these determine what is actually
    safe to do.

Do not replace the frozen contract with this summary. This is
orientation and handoff context.

## 2. User's working expectations

-   Act like a senior software engineer: challenge assumptions, point
    out risks, and do not simply agree.
-   The user wants real execution, not repeated planning-only audits.
    Perform a bounded audit, then proceed with safe, authorized work.
-   The user prefers efficient use of context and free workflows. Avoid
    unnecessary paid-service recommendations or redundant
    full-repository scans.
-   Preserve all existing work. Do not destroy, reset, stash, overwrite,
    or broadly stage untracked/dirty files.
-   The goal is to finish WeCooked milestones safely, coordinate
    parallel lanes, avoid duplicated work, and reach verified
    completion---not to claim completion from old handoff summaries.
-   Keep updates concise but evidence-based. Report exact commands,
    paths, branch/HEAD, test totals, skipped tests, and unresolved
    gates.
-   Do not address the user by name unless asked.

## 3. Project execution model

WeCooked has multiple milestones that may be developed in parallel, but
only when: - each has a clear owner and isolated worktree; - its
contract and exact source/test allowlist are understood; - shared files
have one owner at a time; - prerequisite milestones and integration
dependencies are satisfied; - current changes have targeted tests and
appropriate review; - runtime/provider/database/deployment gates have
separate authorization.

Parallel development does not mean parallel edits to the same file, nor
does it mean milestones can be accepted out of dependency order.

Use these evidence levels distinctly: 1. Implemented in a specific
worktree. 2. Tested against current changes. 3. Independently reviewed.
4. Runtime/physical acceptance completed. 5. Explicitly
integrated/released.

A historical test result or old clean/dirty inventory is not evidence of
current state.

## 4. Repository safety and authority boundaries

Historical context identifies the protected V1 integration checkout as:

`C:\Users\Clein\OneDrive\Documents\Projects\wecooked-v1`

A historical snapshot reported branch `integration/wecooked-v1`, HEAD
`630f797a733bef0d6766176e7e2305068bda7941`, and many dirty/untracked
paths. These are not guaranteed to be current. Recheck them directly.

The original `wecooked` checkout was also reported dirty. Never assume
either checkout is clean or suitable for integration.

Rules: - Never use `git clean`, `git reset --hard`, broad stash/restore,
`git add .`, `git add -A`, or destructive whole-file rewrites. - Do not
switch branches or create replacement worktrees in a dirty owner
worktree just to simplify the task. - Do not stage, commit, merge, push,
deploy, or modify protected V1 paths without exact-path reconciliation
and separate explicit authorization. - Do not disclose secrets or print
`.env` values. Do not copy an existing `.env` blindly into another
checkout. - Do not run tests against `wecooked-production`,
write/migrate a database, activate a notification delivery pump, call
live AI providers, spend provider credits, or provision production keys
without the applicable separate authorization. - `wecooked-dev` has been
described by the user as a test database and `wecooked-production` as
the deployed database. This is contextual information, not authorization
to connect, copy, overwrite, migrate, or alter either database. - User
has said database copying/replacement is a later production/redeployment
task, not an operation to perform now. - Bitwarden Free was approved for
isolated development key handling only; it is not an approved production
key-management solution. - Do not assume the user's concern about cost
authorizes a risky shortcut. Prefer safe free/local workflows when
appropriate.

## 5. Current immediate issue --- MOBILE-SEC2 TOTP MFA

### Latest Claude Code report supplied by the user

Claude reported the existing isolated worktree as:

-   Path:
    `C:\Users\Clein\OneDrive\Documents\Projects\wecooked-mobile-sec2-crypto-primitives`
-   Branch: `feat/mobile-sec2-crypto-primitives-20261018`
-   HEAD: `0e619541ba5494e644371999ac4b9b383c324a36`
-   21 modified and 23 untracked paths, nothing staged.
-   All 44 paths reportedly within the contract's Slice A--F allowlist.
-   No source edits by that Claude run. It performed `npm ci`, creating
    ignored `node_modules`; it reported tracked status unchanged.

These values are the report Claude supplied, not independently verified
by this document. Recheck live state before editing.

### Test state reported

-   Backend focused MFA tests: 101 passed, 0 failed.
-   Mobile auth suites: 267 tests, 263 passed, 4 failed.
-   Three failures are `RootNavigator` static/architecture guard tests.
    They reject adding a third root navigation branch and require the
    existing single `AuthContext`-gated stack swap and route list.
-   `registerLegalInteraction` timed out when run in parallel but passed
    10/10 when run alone with Jest in-band (`-i`), reportedly indicating
    load sensitivity. Confirm by exact command and current logs.
-   An older mobile log was invalid for this worktree because its stack
    traces pointed into `wecooked-v1/apps/mobile/node_modules`, not the
    isolated worktree.
-   No independent review has been performed for the current mobile
    diff.
-   Full mobile suite, non-MFA API suites, physical MongoDB, and device
    tests were not run in that report.

### Architecture recommendation

Prefer keeping `RootNavigator`'s existing single boolean authentication
gate and route list unchanged, rendering the MFA challenge within the
unauthenticated login flow (for example, through `LoginScreen`) rather
than introducing a third root navigator state.

Reason: MFA challenge is a transient pre-authentication flow; it should
not create an authenticated app navigation state. Do not relax
architecture guard tests merely to make the new implementation pass.

Before applying this recommendation, verify the frozen MOBILE-SEC2
contract and trace password login, Google login, challenge cancellation,
account switching, stale challenge cleanup, and session issuance. If the
contract explicitly requires another architecture, stop and report the
conflict.

### Coverage gaps reported

-   New `MfaChallengeScreen.js` and `mfaLoginInteraction.test.js` were
    added in the interrupted work.
-   `MfaRecoveryCodesScreen.js` reportedly does not exist.
-   Enrollment/recovery acknowledgment tests are missing.
-   Recovery-code success and one-time-consumption behavior are not
    covered in the mobile flow tests.
-   The contract's volatile-state-only display requirement for recovery
    codes is not tested.

These are leads to verify against the current contract and live diff,
not permission to exceed the allowlist.

### Earlier backend handoffs

Previous reports described the following isolated backend slices as
passing tests and independent review: - MFA
enrollment/replacement/disable/recovery-code lifecycle. - Login
enforcement for password and Google login, with challenge/proof/session
behavior. - Management API/reset lifecycle behavior.

Expected evidence filenames include: -
`MOBILE-SEC2-LIFECYCLE-HANDOFF.md` - `MOBILE-SEC2-LOGIN-HANDOFF.md` -
`MOBILE-SEC2-MANAGEMENT-API-HANDOFF.md`

Find and read the actual documents in the evidence directory. Do not
repeat the historic counts as proof that the current complete flow
passes.

Physical MongoDB acceptance, provider integration, physical Android/iOS
acceptance, production key ownership, and integration into protected V1
are separate gates. This chat context does not grant those
authorizations.

## 6. Other milestone context and known dependencies

The following is a high-level memory of recent discussions. The
cross-milestone reconciliation and current evidence must establish the
actual status.

### STAFF-AUDIT1

-   S1--S5 are sequential acceptance gates.
-   S2 source integration was previously reported as accepted with an
    exact authorized path set and API tests.
-   S3 had a physical Mongo run reported as 15 passed, 0 failed, 0
    skipped, but the later review still identified:
    -   retry response receipt not compared against the persisted
        receipt;
    -   post-commit acknowledgement-loss proof unresolved.
-   Therefore do not declare S3 accepted or begin S4/S5 acceptance until
    the latest independent review and owner gate are resolved.
-   S1 runtime acceptance was previously still open in the master board.
    Reconcile latest evidence.

### NOTIF3

-   A policy amendment was reported approved for source work: all 14
    required indexes must be visible and effectively use simple
    collation; applicable startup/v1/v2/v3 creation paths must
    explicitly request simple collation; drift must fail before writes.
-   A prior four-file source candidate passed most offline tests but an
    independent review found that index creation options could inherit a
    non-simple collection default collation.
-   Changes may need to touch multiple creation paths and tests, subject
    to the approved amendment and exact scope.
-   NOTIF3 shares `apps/api/src/config/required-indexes.js` with AI2.
    One owner must edit that shared file at a time.
-   Physical 14-index verification and 10 runtime scenarios are separate
    gates. Keep the delivery pump disabled unless separately authorized.

### AI2 private assistant

-   Source work exists for authenticated history/create/open/delete/send
    and a mobile assistant screen.
-   AI2 index-verifier work overlaps NOTIF3 in the shared required-index
    verifier.
-   Do not integrate a candidate patch into protected V1 without exact
    integration authorization.
-   Mocked provider tests do not prove live provider behavior or
    retention. `store:false` alone is not proof of zero provider
    retention.
-   Physical database, privacy, provider, device, and release gates
    remain separate unless newer evidence proves otherwise.

### PRED1R predictive analytics

-   A pure deterministic forecast candidate and sealed-baseline
    evaluation work were previously reported in isolated worktrees; the
    latter was reported as 21/21 tests passed and independently
    reviewed.
-   User-approved policy choices included an honest minimum-history gate
    (26 training weeks plus 26 holdout weeks, with 52 weeks of complete
    history before qualification), no fabricated history, and explicit
    availability/seal delays for baselines.
-   Production capture remains gated by privacy/legal approval and
    prerequisite audit milestones.
-   Consult the latest owner-policy reconciliation before reopening
    decisions already settled.

### COMM7

-   Proposed Community feed behavior includes rolling seven-day Trending
    and a For You feed, with stable pagination/cursor semantics,
    visibility rechecks, moderation/block handling, and appropriate
    indexes.
-   Do not confuse Community ranking with recipe ranking (`RANK1`).
-   Implementation ownership and contract gates must be confirmed before
    source edits, especially where community-follow or notification
    paths overlap NOTIF3.

### Other project areas

The project also includes Cooking backend/UX, `COOKING-AUTO1`, Staff
Portal, `STAFF-FIREBASE1`, `SHOP4`, `SHOP5`, `RANK1`, `MEAL4`, `NOTIF2`,
`UI-FINAL1`, `ANALYTICS1`/`VIZ1`, registration/legal consent, `AUTO1`,
final QA, database alignment, and deployment.

Do not infer their completion or exact blocker from this summary. Locate
current contracts, implementation owners, and newest evidence. Reuse
already integrated work; do not duplicate or remerge it.

## 7. User's immediate goal

The user wants to get back on track across the whole WeCooked milestone
program after Codex compacted and stopped. They do not want the team to
fixate on MOBILE-SEC2 while neglecting other parallel lanes, but they
also do not want a broad audit to become an excuse for more planning
instead of implementation.

The correct workflow is:

1.  Read the cross-milestone reconciliation and this context supplement.
2.  Inspect the Oct 17 context ZIP and relevant original
    contracts/evidence.
3.  Perform a targeted read-only reconciliation of live worktrees,
    current owners, dependencies, shared paths, current tests, reviews,
    and gates.
4.  Produce an updated milestone ledger without overwriting historical
    reports.
5.  Continue the narrow, authorized MOBILE-SEC2 work after confirming
    its contract and scope.
6.  Allow genuinely independent lanes to continue in their own existing
    worktrees, while serializing shared-file and dependency conflicts.
7.  Do not begin unrelated work merely because it is listed; each lane
    needs an established owner, contract, and authorization.

## 8. What Claude should report

Claude should tell the user: - What files and contracts it actually
read. - Which worktrees and branches it actually inspected. - Which
historical claims were confirmed, stale, or contradicted. - Which
milestones are safe to continue in parallel and which are blocked by
dependencies or shared-file ownership. - Exact current MOBILE-SEC2 test
status and the navigation decision, based on the frozen contract. -
Exact tests run and not run. - The next safe action and why it is the
critical next step.

Do not claim repository access, file reads, test runs, independent
reviews, or runtime acceptance unless actually performed.
