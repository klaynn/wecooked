# WeCooked --- Cross-Milestone Reconciliation Handoff for Claude Code

**Prepared:** 2026-10-18\
**Purpose:** Re-establish the current execution plan across WeCooked's
parallel milestones after Codex conversation compaction and the
MOBILE-SEC2 interruption.\
**Mode:** Read-only reconciliation first. Do not treat this file as
proof of live repository state or blanket authorization to implement all
milestones.

## Executive instruction

The task is **not merely to fix MOBILE-SEC2** and it is **not to restart
every milestone from scratch**. Reconcile the current state of the
parallel milestone program, identify actual
owners/dependencies/conflicts, and establish the safest next execution
sequence using current repository evidence.

After this bounded reconciliation, continue the approved MOBILE-SEC2
work in its existing isolated worktree if the live evidence confirms it
is safe. Do not hold unrelated, independently owned work hostage to the
MFA navigation fix---but do not permit conflicting work on shared files.

Act as a senior software engineer. Challenge assumptions, preserve
existing work, distinguish source/test/review/runtime/integration
evidence, and report facts rather than repeating old summaries.

## 1. Source-of-truth order

Read and apply sources in this order:

1.  Live Git/worktree state and current source/tests.
2.  Applicable repository instructions (`CLAUDE.md`, `AGENTS.md`,
    package scripts, ADRs).
3.  Current frozen milestone contracts and exact-path allowlists.
4.  Latest implementation handoffs, review reports, and test logs.
5.  The existing master reconciliation and workflow handoffs.
6.  Historical chat notes only to find leads that must be verified.

Important historical references, if accessible: -
`WeCooked_V1_Master_Reconciliation_Handoff_2026-10-16.md` -
`WeCooked_Chat_Handoff_Milestones_and_Plan_2026-10-09.md` -
`WeCooked_Token_Efficient_Development_Workflow.md` -
`WeCooked_Local_Testing_and_Codex_Handoff_Workflow.md` -
`CLAUDE_CODE_WECOOKED_MOBILE_SEC2_RESUME_HANDOFF_2026-10-18.md` - The
current MOBILE-SEC2 contract, implementation handoffs, and review/test
evidence.

These older files are snapshots and contain statuses that have since
changed. For example, the Oct 16 ledger described MOBILE-SEC2 as
unstarted/contract-blocked; later reports describe an approved contract
and isolated implementation. Do not copy old status into the new ledger
without verifying it.

If evidence conflicts, state the exact paths/claims that conflict. Do
not silently reconcile contradictions or declare the newest-looking
document authoritative without checking its approval and scope.

## 2. Safety rules

-   First confirm the actual repo root, branch, HEAD, and working-tree
    state for every worktree relevant to this reconciliation.
-   Preserve all dirty and untracked files. Never use `git clean`,
    `git reset --hard`, broad stash/restore, `git add .`, `git add -A`,
    destructive whole-file rewrites, or branch switching in a dirty
    worktree.
-   Do not repeat the previous all-worktree inventory just for
    completeness. A broader audit is justified by new evidence, but
    inspect the existing worktree list and then target current owners,
    relevant dependencies, and changed/overlapping paths. Expand the
    inventory only if needed to resolve a concrete ambiguity.
-   Do not run `git fetch/pull`, installs, migrations, database writes,
    provider calls, deployments, or destructive operations during the
    read-only reconciliation.
-   Do not expose secrets from `.env`, keys, tokens, or credentials.
-   Do not integrate into the protected `wecooked-v1` checkout or modify
    its existing tracked files without the required exact-path
    reconciliation and explicit authorization. Do not stage, commit,
    merge, push, or deploy.
-   Do not edit code during Phase A below. Produce the reconciliation
    first. Once the report identifies safe, already-authorized work,
    continue only that work within its approved scope.
-   If you cannot prove that a worktree is the intended owner, stop that
    lane and report the exact blocker.

## 3. Phase A --- Cross-milestone reconciliation (read-only)

### 3.1 Identify active owners and actual state

Use `git worktree list --porcelain` and targeted status commands to
identify current owners for these known lanes. Verify
names/paths/branches rather than assuming the names below still exist:

-   `MOBILE-SEC2` TOTP MFA --- interrupted client integration.
-   `STAFF-AUDIT1` S1--S5 --- sequential audit-log
    implementation/acceptance.
-   `NOTIF3` --- delivery/index contract and isolated source fix.
-   `AI2` --- private assistant history/generation/mobile and shared
    index-verifier work.
-   `PRED1R` --- predictive analytics/sealed evaluation.
-   `COMM7` --- personalized Community feeds/contract.
-   Cooking backend/UX and `COOKING-AUTO1`.
-   Staff Portal UI and `STAFF-FIREBASE1`.
-   `SHOP4`, `SHOP5`, `RANK1`, `MEAL4`, `NOTIF2`, `UI-FINAL1`.
-   Registration/legal consent, `ANALYTICS1`/`VIZ1`, `AUTO1`, and
    release/runtime gates where current work or dependencies are
    present.

This is a targeted current-owner reconciliation, not a requirement to
inspect every file or rerun every test in every historical worktree.

For each active/relevant lane, record: - Actual worktree path, branch,
HEAD, dirty path count, staged count, and untracked count. - Current
contract and approved scope/allowlist. - Exact source/test paths changed
since the latest checkpoint. - Most recent real test commands and
evidence date; tests not run must be `NOT RUN`. - Independent review
status and unresolved findings. -
Runtime/physical-device/database/provider/release status. - Shared-path
overlaps, dependency gates, and whether another lane is editing those
paths. - The single next safe action and whether it is authorized now.

Do not print secret values or indiscriminately dump every dirty file.

### 3.2 Reconcile dependencies and file ownership

At minimum, verify these known collision risks against live source and
worktree diffs:

-   **NOTIF3 + AI2:** `apps/api/src/config/required-indexes.js` is
    shared. Assign one current owner or serialize changes; never let two
    agents edit it concurrently. Review all index creation paths and the
    current approved simple-collation/visibility policy.
-   **STAFF-AUDIT1:** S1 acceptance precedes S2, then S3, S4, S5.
    Parallel candidate worktrees are not evidence that these slices can
    be accepted in parallel. Verify the newest S3 findings; do not
    assume its prior physical test pass closes the
    acknowledgement-loss/retry-review gate.
-   **NOTIF3 + COMM7:** community-follow behavior, delivery producer
    paths, and related tests may overlap. COMM7 must not edit a shared
    path while NOTIF3 owns it.
-   **SHOP4 → SHOP5 / RANK1 / Cooking / UI-FINAL1:** verify migration,
    version-concurrency, index, recipe authoring, navigation, and
    mobile-screen dependencies before integration. Do not remerge
    commits already present in V1.
-   **Staff Portal + STAFF-FIREBASE1 + STAFF-AUDIT1:** verify overlap in
    staff auth/Firebase, `App.jsx`, account actions, mutation safety,
    audit routes, shell, and tests. Keep distinct contracts and owners
    separate.
-   **Mobile surfaces:** UI-FINAL1, AI2, MEAL4/NOTIF2/NOTIF3, Cooking,
    and MOBILE-SEC2 may overlap in screens, navigation, API clients, and
    package lock state. Establish exact path ownership before concurrent
    edits.
-   **Protected V1 checkout:** its previously reported dirty state is a
    historical snapshot. Verify current state; do not treat it as a
    clean integration staging area.

Add other overlaps discovered in current diffs. Do not infer a
dependency solely because two milestones sound related.

### 3.3 Use evidence levels consistently

For every milestone, distinguish:

1.  **Implemented** --- source is present in the identified owner.
2.  **Tests passed** --- exact command ran against current source and
    passed.
3.  **Independently reviewed** --- a separate reviewer assessed the
    current diff.
4.  **Runtime accepted** --- the relevant real
    database/provider/device/system behavior was exercised.
5.  **Integrated/released** --- the separately authorized
    integration/release actually occurred.

Never promote a milestone from one level to the next by implication.
Historical totals, skipped tests, mocked providers, offline tests, or a
clean Git status do not prove runtime or release acceptance.

## 4. Current leads to verify --- not authoritative live status

These are important leads from recent project context. Verify the newest
contract and handoff before acting.

### MOBILE-SEC2 --- TOTP MFA

-   An isolated worktree was reported at
    `C:\Users\Clein\OneDrive\Documents\Projects\wecooked-mobile-sec2-crypto-primitives`,
    branch `feat/mobile-sec2-crypto-primitives-20261018`, HEAD
    `0e619541ba5494e644371999ac4b9b383c324a36`.
-   Latest Claude report says 21 modified and 23 untracked paths, none
    staged; all 44 were reportedly inside the contract's Slice A--F
    allowlist. `npm ci` added ignored `node_modules` only and did not
    change tracked-file status.
-   Backend focused suite: 101 pass / 0 fail. Mobile auth suites: 267
    tests, 263 pass / 4 fail. Three failures are RootNavigator
    architecture guards; the `registerLegalInteraction` timeout passes
    when run alone and appears load-related.
-   Do not treat the old mobile log as valid evidence: its stack traces
    pointed to protected V1 `node_modules`. Use current-worktree
    commands and logs only.
-   Missing coverage reported: `MfaRecoveryCodesScreen.js`,
    enrollment/recovery acknowledgement interaction tests, recovery-code
    success/one-time consumption, and proof that recovery codes are
    displayed from volatile state only.
-   No independent review of the current mobile diff has occurred.

**Recommended navigation decision to apply after Phase A:** Keep
`RootNavigator`'s existing single boolean authentication gate and route
list unchanged. An MFA challenge is a transient pre-authentication step,
not an authenticated app-level state. Render the challenge within the
existing unauthenticated login flow (for example, embed
`MfaChallengeScreen` from `LoginScreen`) rather than adding a third root
navigator branch. Do not weaken static guard tests just to accommodate
the third branch. Before implementation, verify that the frozen contract
does not mandate a different placement and trace both password and
Google login, challenge state, account switching, cancellation, and
session issuance. This recommendation authorizes only the described
narrow navigation choice; it does not authorize out-of-allowlist edits
or protected V1 integration.

After Phase A, if the live contract/worktree confirms this remains safe,
finish the mobile flow, add the missing recovery-code
tests/implementation within approved scope, run targeted tests, and
request independent review. Do not claim ready for review until all
current failures are resolved or explicitly justified.

### STAFF-AUDIT1

-   S1--S5 acceptance is sequential.
-   Latest known S3 physical run reported 15 passed / 0 failed / 0
    skipped, but review remains blocked by missing comparison between
    retry response receipt and persisted receipt, and unresolved
    post-commit acknowledgement-loss proof. Verify the latest evidence;
    do not start S4/S5 acceptance until S3 is formally
    resolved/accepted.

### NOTIF3

-   A source-policy amendment was reportedly approved: all 14 required
    indexes must be visible and effectively use simple collation;
    applicable startup/v1/v2/v3 creation paths must explicitly request
    simple collation, and drift must fail before writes.
-   Shared verifier ownership conflicts with AI2. Verify the exact
    approved amendment and all affected creation paths.
-   Physical 14-index and 10-scenario verification remains a separate
    gate unless newer evidence proves otherwise. Keep the delivery pump
    disabled.

### AI2

-   History/generation/mobile source and focused test reports exist, but
    index-verifier changes overlap NOTIF3. Assign one owner for shared
    paths.
-   Physical Mongo uniqueness/transaction/TTL, live provider, privacy,
    and device/release gates are separate. `store:false` alone does not
    prove zero provider retention.

### PRED1R

-   A sealed-baseline evaluation implementation was reported in an
    isolated worktree with 21/21 tests and independent review.
-   Production capture remains gated by privacy/legal approval and
    prerequisites. Verify the current owner policy reconciliation and
    evidence before reopening settled decisions or proposing production
    capture.

### COMM7

-   Personalized Trending/For You requires its own frozen ranking,
    time-window, moderation visibility, stable cursor, privacy, and
    index contract.
-   Do not equate it with RANK1 recipe ranking or begin implementation
    while required contract/ownership decisions remain unresolved.

### Other milestones

Use the latest frozen contracts and current evidence for Cooking/AUTO1,
Staff Portal/STAFF-FIREBASE1, SHOP4/SHOP5/RANK1, MEAL4/NOTIF2,
ANALYTICS/VIZ1, registration/legal consent, UI-FINAL1, final runtime QA,
DB alignment, security, and release. Do not claim these are complete or
blocked solely from this summary.

## 5. Phase B --- Produce a durable reconciliation report

After the read-only audit, create a **new** dated report in the existing
project evidence/handoff location if that location exists and writing
there will not overwrite anything. Otherwise, return the report in the
terminal response and ask before writing to a protected checkout.

Do not overwrite the Oct 16 master handoff or historical evidence.

The report must include: 1. Date/time and exact repositories/worktrees
inspected. 2. Evidence freshness and limitations. 3. A milestone matrix
with owner/worktree, status by evidence level, blockers, overlap,
dependency, and next safe action. 4. Confirmed shared-file ownership and
serialized lanes. 5. Contracts/approvals that are verified versus
unresolved. 6. Items that are already integrated and must not be
remerged. 7. Tests that are current, stale, skipped, or not run. 8. The
critical path and which genuinely independent milestones may continue in
parallel. 9. The top three next actions, with one primary action. 10.
Any contradictions that require owner decisions.

Do not make source edits, run broad tests, or integrate code during
Phase A/B.

## 6. Phase C --- Resume approved execution

Once the report is complete, proceed with the highest-priority safe,
already-authorized implementation task. Start with the interrupted
MOBILE-SEC2 work in its existing worktree unless the audit discovers a
concrete higher-priority safety blocker.

For MOBILE-SEC2: - Apply the inline-login challenge placement
recommendation if the frozen contract confirms it. - Preserve
`RootNavigator`'s single boolean gate and route list. - Implement/test
recovery-code display and one-time-use behavior within the existing
allowlist. - Rerun the focused auth suites; separate load-related
timeouts from real regressions. - Inspect the final diff and request an
independent review. - Do not start physical
Mongo/provider/device/prod-key/integration gates without their specific
authorization.

Do not start unrelated source edits simply because other milestones are
listed. For each lane, use its own existing worktree, contract,
exact-path scope, and owner. Shared-path changes must be serialized.

## 7. Required final response

Be concise but specific. Include: - The current milestone ledger and
what changed relative to historical handoffs. - Which parallel lanes are
safe to continue and which must wait. - The MOBILE-SEC2 navigation
decision and exact test state. - The exact worktrees/branches/HEADs and
dirty-path status relevant to conclusions. - Exact commands and results
for any tests actually run; otherwise say `NOT RUN`. - Any owner
decision required. - The single safest next action.

Do not return only a generic plan. Complete the read-only reconciliation
first, then execute the already-authorized narrow task if safe. Never
claim to have inspected a repository or run a command unless you
actually did so.
