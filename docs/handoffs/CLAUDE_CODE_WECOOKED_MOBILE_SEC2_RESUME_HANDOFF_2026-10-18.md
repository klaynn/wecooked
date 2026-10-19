# WeCooked --- Claude Code Resume Handoff

**Prepared:** 2026-10-18\
**Purpose:** Give Claude Code durable project context after Codex
conversation compaction and usage-limit interruption.\
**Immediate priority:** Reconcile and finish the interrupted
`MOBILE-SEC2` mobile MFA integration in its existing isolated worktree.

> **Authority warning:** This is a context handoff, not proof of the
> live repository state and not blanket authorization to edit every
> milestone. Confirm current Git state, applicable instructions, the
> frozen contract, and exact allowed paths before making changes. If
> current evidence conflicts with this document, preserve the work and
> report the conflict rather than guessing.

## 1. Operating principles

Act as a senior software engineer. Challenge unsupported claims and
unsafe shortcuts. Do not simply agree with the user or call a milestone
complete because code exists.

Keep these evidence levels separate:

1.  **Implemented:** code exists in the current worktree.
2.  **Tested:** named commands ran against the current changes and
    passed.
3.  **Independently reviewed:** a separate reviewer examined the current
    diff and found no blocking issue.
4.  **Runtime accepted:** the relevant real service, database, device,
    or provider path was exercised.
5.  **Integrated/released:** integration or release was separately
    authorized and verified.

A pass at one level does not imply the next level. Historical test
totals do not prove that later edits pass.

## 2. Repository safety and authorization

### Expected locations --- verify, do not assume

-   Protected V1 integration checkout:\
    `C:\Users\Clein\OneDrive\Documents\Projects\wecooked-v1`
-   Historical V1 branch/HEAD snapshot:\
    `integration/wecooked-v1` at
    `630f797a733bef0d6766176e7e2305068bda7941`
-   Expected isolated MOBILE-SEC2 implementation worktree:\
    `wecooked-mobile-sec2-crypto-primitives`

The branch, HEAD, path, and dirty-file counts above are historical
reference points only. The current state must be checked directly.

### Mandatory safety rules

-   Resume in the **existing MOBILE-SEC2 worktree**. Do not create a new
    worktree or switch branches merely to get started.
-   If the expected worktree cannot be located or its scope cannot be
    established, stop and report the exact blocker. Do not silently fall
    back to editing the protected V1 checkout.
-   Treat all tracked edits and untracked files as protected work.
    Preserve unrelated changes.
-   Never run `git clean`, `git reset --hard`, broad stash/restore
    operations, `git add .`, `git add -A`, or destructive whole-file
    rewrites.
-   Do not stage, commit, push, merge, or deploy without separate
    explicit authorization.
-   Do not read out, paste, or include secrets from `.env`, tokens,
    credentials, or private keys in reports. Do not copy a teammate's
    `.env` into another checkout.
-   Do not run tests against `wecooked-production`. Do not perform
    database writes/migrations, enable a delivery pump, call a live AI
    provider, or spend provider credits without the applicable separate
    authorization.
-   Prefer installed dependencies and targeted test commands. Do not
    perform a blind dependency reinstall, upgrade, or broad suite rerun.
-   A frozen contract and an approved contract-document integration do
    not automatically authorize changes outside the implementation's
    exact allowed paths.

## 3. Why this handoff exists

The prior Codex session stopped after reaching its usage limit while
working on the MOBILE-SEC2 mobile client flow. That does **not** prove
the edits were lost, and it does **not** prove they are complete. The
live worktree and diff must settle that.

The most recent reported mobile edits covered these paths:

-   `apps/mobile/src/api/authService.js`
-   `apps/mobile/src/auth/googleAuthFlow.js`
-   `apps/mobile/src/context/AuthContext.js`
-   `apps/mobile/src/navigation/RootNavigator.js`
-   `apps/mobile/src/screens/MfaChallengeScreen.js`
-   `apps/mobile/__tests__/googleAuthFlow.test.js`
-   `apps/mobile/__tests__/mfaLoginInteraction.test.js`

Treat this list as a starting hypothesis, not a verified current diff.
The previous report did **not** provide test results or independent
review for these latest client edits.

## 4. MOBILE-SEC2 context and immediate task

### Existing backend implementation reports

Earlier handoffs reported these isolated backend slices as implemented
and independently reviewed:

-   **Enrollment / replacement / disable / recovery-code lifecycle:**
    66/66 MFA tests and 103/103 existing regression tests reported
    passing; independent review reported PASS.
-   **Login enforcement:** password and Google login should return an
    MFA challenge before issuing a session; proof verification,
    challenge consumption, session creation, and reactivation are
    coordinated transactionally, with the JWT signed only after commit.
    Earlier handoff reported 92 MFA tests plus 292 regression tests
    passing; independent review reported PASS.
-   **Management API / reset lifecycle:** earlier handoff reported 101
    MFA tests plus 271 regression tests passing; independent review
    reported PASS. Active MFA was reported to survive password
    reset/deactivation while pending enrollment material is cleaned up.

These are historical handoff claims. Locate and read the actual evidence
files, expected under `wecooked-v1-execution-evidence-20261018`,
including:

-   `MOBILE-SEC2-LIFECYCLE-HANDOFF.md`
-   `MOBILE-SEC2-LOGIN-HANDOFF.md`
-   `MOBILE-SEC2-MANAGEMENT-API-HANDOFF.md`

Find and read the actual frozen MOBILE-SEC2 contract, current exact-path
allowlist, and corrected contract decisions. Do not invent a contract
filename if it is not found. The approved contract and implementation
work are distinct from integration into the protected V1 checkout.

### Required mobile-flow verification

After the read-only reconciliation confirms the correct worktree and
permitted scope, finish the interrupted client flow and verify at least:

-   Password login for accounts without MFA and with MFA enabled.
-   Google login for accounts without MFA and with MFA enabled.
-   MFA challenge display and proof submission.
-   Invalid, expired, replayed, or otherwise rejected challenges.
-   Recovery-code success and one-time consumption/failure behavior.
-   Account switching and stale challenge/session cleanup.
-   No authenticated session or access token is issued before successful
    MFA proof.
-   Session issuance only after successful proof/challenge consumption,
    consistent with the backend contract.
-   Network/API failures, retry behavior, and navigation behavior
    without bypassing MFA.
-   Regression coverage for the exact modified paths.

Use the repository's actual scripts and test framework. Do not invent
command names. Report exact commands, exit codes, pass/fail/skipped
totals, and any test files not run. If a security requirement cannot be
tested in the mobile suite, identify the correct backend or runtime gate
rather than pretending it passed.

### Implementation constraints

-   Keep changes narrowly within the approved MOBILE-SEC2 source/test
    allowlist.
-   If a necessary fix requires a new path or changes frozen behavior,
    stop and request exact-scope/contract approval.
-   Inspect the final diff for token/session leakage, stale state across
    account switches, challenge reuse, recovery-code handling, and paths
    that accidentally create a session early.
-   Request a **separate independent review** of the final current diff.
    Self-review is useful but is not independent review.
-   Do not claim physical MongoDB acceptance, real Google-provider
    acceptance, physical Android/iOS acceptance, production key
    management, or release acceptance from unit tests alone.

### Known separate gates

-   Physical/isolated MongoDB acceptance is a separate runtime gate;
    confirm its current authorization and evidence before running it.
-   Provider and managed production key/secret ownership are separate
    gates.
-   Bitwarden Free was approved for **isolated development only**, not
    as a production key-management decision.
-   No production key provisioning, provider spend, database migration,
    protected-checkout integration, or deployment is authorized by this
    handoff.

## 5. Mandatory first actions for Claude Code

Perform these steps before editing:

1.  Confirm the working directory and repository root.
2.  Confirm the current branch and HEAD.
3.  Capture staged and unstaged path inventories and the untracked-file
    list.
4.  Inspect the current diff for the seven reported mobile paths and any
    related changes.
5.  Read repository instructions such as `AGENTS.md` / `CLAUDE.md` if
    present.
6.  Read the actual frozen MOBILE-SEC2 contract, exact-path allowlist,
    and three implementation handoffs listed above.
7.  Determine whether tests were run **after** the latest mobile edits.
    Do not infer that they were.
8.  Check for conflicts between the live source, frozen contract,
    current diff, and handoff evidence.

Do not dump secret values or indiscriminately print every dirty file's
contents. Report path/status evidence and inspect relevant diffs only.

If the correct worktree, authorization, or allowed paths cannot be
established, **stop before editing** and provide the precise missing
fact or conflicting evidence.

## 6. Broader milestone map --- context only, not permission to start everything

This project has several concurrent milestones. The next priority is the
interrupted MOBILE-SEC2 slice; do not abandon it to launch a
repository-wide implementation sweep.

  --------------------------------------------------------------------------------------------
  Milestone               Last known position     Important boundary
                          from project handoffs   
  ----------------------- ----------------------- --------------------------------------------
  **STAFF-AUDIT1 S3 → S4  S3 physical tests       Do not claim S3 accepted or start S4 before
  → S5**                  reportedly passed, but  the gate is resolved.
                          acceptance remains      
                          blocked by              
                          independent-review      
                          issues: retry receipt   
                          comparison and          
                          unresolved post-commit  
                          acknowledgement-loss    
                          proof. S4/S5 are        
                          downstream and blocked. 

  **NOTIF3**              A narrow index-policy   Coordinate ownership of the shared
                          amendment was approved  `apps/api/src/config/required-indexes.js`.
                          for source work: all 14 Physical verification of 14 indexes and 10
                          required indexes must   scenarios is a separate gate. Delivery pump
                          be visible and          must remain disabled.
                          effectively use simple  
                          collation; all          
                          applicable              
                          startup/v1/v2/v3        
                          creation paths must     
                          explicitly request      
                          simple collation, and   
                          drift must fail before  
                          writes.                 

  **AI2 private           Source work and earlier Do not edit the shared verifier concurrently
  assistant**             focused test reports    or integrate candidate changes into
                          exist; AI2              protected V1 without exact authorization.
                          index-verifier work     `store:false` is not proof of zero provider
                          overlaps NOTIF3 in the  retention.
                          shared index verifier.  

  **PRED1R predictive     An isolated             Do not manufacture history or claim
  analytics**             sealed-baseline         production readiness.
                          evaluation              
                          implementation was      
                          reported as passing     
                          21/21 tests with        
                          independent review.     
                          Production capture      
                          remains gated by        
                          privacy/legal decisions 
                          and prerequisite audit  
                          milestones.             

  **COMM7**               Product/contract        Source overlaps community and notification
                          refinement is in        work; do not begin implementation until the
                          progress;               exact contract, owner, and dependencies are
                          implementation          cleared.
                          ownership and           
                          dependencies are not    
                          fully cleared.          

  **Other V1 milestones** Cooking, UI-FINAL1,     Do not infer they are complete or authorized
                          Staff Portal,           from this summary. Reconcile the latest
                          STAFF-FIREBASE1,        board when the immediate task is stable.
                          SHOP/RANK, MEAL/NOTIF,  
                          ANALYTICS/VIZ,          
                          registration/legal      
                          consent, AUTO1, final   
                          QA, database alignment, 
                          and deployment remain   
                          subject to current      
                          evidence and gates.     
  --------------------------------------------------------------------------------------------

The milestone map is intentionally a brief orientation, not a
replacement for the latest contracts, test evidence, or owner approvals.

## 7. Useful project workflow documents

If these files are available in the workspace, read the applicable
sections after checking live repository state and the frozen milestone
contract:

-   `WeCooked_V1_Master_Reconciliation_Handoff_2026-10-16.md` --- broad
    V1 context; dated snapshot, not live truth.
-   `WeCooked_Token_Efficient_Development_Workflow.md` --- minimal
    scope, focused tests, independent review, evidence levels.
-   `WeCooked_Local_Testing_and_Codex_Handoff_Workflow.md` ---
    correct-worktree checks and compact test evidence.
-   `WeCooked_Chat_Handoff_Milestones_and_Plan_2026-10-09.md` --- older
    project context; use only where still applicable.
-   `WeCooked_Cooking_Backend_Frozen_Contract_2026-10-14.md` --- only if
    later work actually touches Cooking; unrelated to the immediate MFA
    task.

These documents may exist outside the current checkout. If a named
document is unavailable, do not claim to have read it.

## 8. Required final report for this session

Provide a concise but evidence-based report with:

1.  **Location:** repository root, branch, HEAD, and confirmation that
    this is the existing isolated MOBILE-SEC2 worktree.
2.  **Before-state:** staged/unstaged/untracked paths relevant to the
    task; confirm unrelated work was preserved.
3.  **Changes:** exact paths changed by this session, distinguishing
    pre-existing Codex edits from new Claude edits.
4.  **Tests:** exact commands, exit codes, pass/fail/skipped totals, and
    tests not run.
5.  **Review:** whether a separate reviewer reviewed the final current
    diff; list unresolved findings.
6.  **Gates:** what remains for physical MongoDB, provider, device,
    production keys, and protected integration.
7.  **Verdict:** `READY FOR INDEPENDENT REVIEW`, `BLOCKED`, or another
    precisely justified status.
8.  **Single next action:** the safest next step, not a generic list of
    future projects.

Do not return only a plan. Once the mandatory read-only reconciliation
confirms that the existing changes, contract, and authorization are
consistent, execute the safe, authorized MOBILE-SEC2 work in that same
worktree. If not, stop and explain exactly why.
