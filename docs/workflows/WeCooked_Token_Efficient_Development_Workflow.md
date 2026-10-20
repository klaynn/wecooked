# WeCooked — Token-Efficient Development and Review Workflow

**Type:** reusable project workflow; applies to current and future WeCooked milestones.  
**Updated:** 2026-10-13  
**Suggested local location:** `docs/workflows/WeCooked_Token_Efficient_Development_Workflow.md` in the worktree where it will be used.  
**Status:** operating guide, **not** an implementation milestone, approval, or replacement for `AGENTS.md`.

## 1. Purpose and authority

Use Codex for work that needs code reasoning, implementation, debugging, or independent review. Use your own VS Code PowerShell terminal for routine Jest/API tests, syntax checks, and Git inspection. This saves Codex tool/context usage; it **does not** eliminate test execution cost or replace independent review.

Read in this order: **live repository and Git state → applicable `AGENTS.md` → frozen milestone contract and exact-path allowlist → approved focused findings → pinned teammate design for visual intent → older chat context**. Existing WeCooked API, auth, ownership, and persistence behavior remain authoritative for backend functionality.

When a frozen milestone already exists, **reference it; do not paste it into each new prompt**. Stop if current source contradicts the contract or an unresolved product/security decision is needed.

## 2. Responsibilities

| Responsibility | Owner | What counts as evidence |
| --- | --- | --- |
| Inspect frozen scope, implement precise changes | Codex builder | Changed paths, implementation diff, blockers |
| Run focused tests and syntax checks | Developer in terminal | Command, exit code, suite/assertion totals, skipped/missing files |
| Independently assess behavior/security/test quality | Separate Codex review session | Findings with exact paths/lines; PASS or BLOCKED |
| Fix findings | Codex builder | Only cited changes, affected test proof |
| Re-review a fix | Reviewer | **Findings-only** confirmation, not another full audit |
| Physical mobile/accessibility/API/provider/Mongo verification | Developer/test environment | Actual device or isolated-system results |
| Git publication/merge/deployment | Explicitly authorized owner + safe workflow | Verified trigger/CI/approval evidence |

**Rule:** A passing Jest suite is necessary evidence but **not** proof of visual fidelity, native accessibility, a real Google flow, real MongoDB transactions, or production readiness.

## 3. Smallest safe milestone lifecycle

1. **Audit once**, only when there is no sufficient existing audit/contract. Inspect targeted current source, not the entire repository by default.
2. **Freeze an exact implementation + test allowlist** in the milestone document. Make unresolved requirements explicit.
3. **Implement once** within that allowlist. Do not silently expand scope, invent backend behavior, or rewrite screens already source-approved.
4. **Run affected tests locally** using the separate terminal runbook. Record missing and skipped tests. On failures, pass Codex the minimal useful error and precise command.
5. **One independent source review** against current diff, requirements, and test validity. Reviewers read source, not just the builder's summary.
6. If BLOCKED, **fix only cited findings**, amend allowlist *before* any new file edit, rerun affected tests, and request **findings-only re-review**.
7. Close **source review** only after an independent PASS. Track physical/runtime gates separately.
8. Before publication, verify exact staged paths, current `origin/main`, CI, and provider auto-deploy triggers. **Do not assume a merge is deployment-safe.**

Escalate to a broader review only when a fix touches shared architecture, cross-cutting auth/authorization, migrations, session invariants, or behavior outside previously accepted scope.

## 4. Codex prompt format (short by default)

A frozen milestone should make a **10–25 line** prompt possible. Do not impose a length limit if a new high-risk decision truly requires detail.

```text
WECOOKED <MILESTONE>/<PHASE> — <IMPLEMENT | REVIEW | FIX>
Effort: <LOW | MEDIUM | HIGH>
Worktree: <exact existing local path>
Read: AGENTS.md and docs/milestones/<exact-contract>.md.
Scope: only the frozen <phase> allowlist and these new findings: <if any>.
Preserve: previously approved behavior, other worktrees, security contracts.
Tests: I will run listed focused commands in my terminal; do not claim
      those tests passed until I share the result.
Boundaries: no unrelated files, reset/clean/stash, commit, push, merge,
            deploy, migrations, or production data without authorization.
Report: changed paths; actual tests run (or NOT RUN); actionable blockers;
        verdict READY FOR REVIEW / PASS / BLOCKED (as applicable).
```

Use **Medium** effort for scoped UI and standard test fixes; **High** for security reviews, auth/session changes, Mongo transaction semantics, and cross-system API contracts. Effort is a guideline, not a guarantee of token consumption.

### Compact review / fix follow-ups

```text
REVIEW: Read current diff and frozen contract. Review only <phase>.
Check behavioral preservation, regression quality, allowlist, and security.
READ ONLY. Cite CRITICAL/HIGH/MEDIUM findings with exact paths/lines;
report tests actually run. Verdict SOURCE REVIEW PASS or BLOCKED.
```

```text
FIX: Read frozen contract and the review's exact findings. Fix ONLY
those findings. Amend allowlist BEFORE adding paths. I will rerun
focused terminal tests. Return changed paths and READY FOR FOCUSED RE-REVIEW
or STILL BLOCKED. No commit/push/deploy.
```

For routine success reports, aim for **~250 words or fewer**; do not omit critical evidence to meet a limit.

## 5. Parallel worktrees, branches, and deployment safety

- **Sequential task, same milestone:** reuse the existing worktree and branch; avoid worktree churn.
- **Parallel independent implementation:** use **one separate worktree + branch per milestone**; verify exact production/test path ownership before both sessions edit.
- **Read-only audits/plans:** a new worktree is normally unnecessary if they can safely inspect a stable checkout.
- **Overlapping implementation paths:** do **not** run in parallel; serialize or explicitly design a safe integration boundary.
- **Never switch branches in a dirty worktree** as a shortcut, or reset/stash/clean reviewed work without authorization.
- **Never `git add .` / `git add -A`** to finalize a frozen milestone. Stage exact reviewed paths only.
- Local commits do not publish to GitHub, but **feature-branch pushes/PRs can trigger CI or previews**, and `main` merges may trigger deployment. Verify Vercel/Render/Expo/GitHub automation before publishing if the deployment consequence is unresolved.

Current examples (verify live state; names are not a universal template):

| Worktree | Milestone | Boundary |
| --- | --- | --- |
| `wecooked-mobile-ui-final1-slice1` | UI-FINAL1 (4B3 then 4B4) | Mobile UI/auth presentation; protect approved slices |
| `wecooked-reg-consent1` | REG-CONSENT1 | Backend legal acceptance; **no active enforcement** |
| `wecooked` | Original checkout | Preserve as integration baseline; do not mix WIP |

## 6. Evidence rules: source, tests, runtime, release

Always label each distinctly:

- **SOURCE REVIEW PASS:** independent reviewer has approved current scoped source.
- **TESTS PASS:** actual commands ran; include totals and exit codes. Missing tests are **NOT RUN**, not successes.
- **RUNTIME / PHYSICAL:** device, API, email-provider, OAuth, Mongo replica-set, and native accessibility require their own execution.
- **RELEASE READY:** requires compatible clients/server, migrations/rollout, approved legal text and notices, deployment/CI validation, and applicable physical/runtime acceptance.

When a gate is deferred, write: **`NOT RUN — NOT CLAIMED AS PASS`**.

### WeCooked-specific stop gates

- UI-FINAL1's registration checkbox is currently a **client-side gate**. It does not prove server-enforced acceptance.
- REG-CONSENT1 must not enforce acceptance before approved immutable legal documents, compatible password **and** first-time Google signup clients, index/transaction verification, and coordinated rollout.
- Existing accounts' historical acceptance is **unknown** unless recorded; do not fabricate it.
- The teammate's mock/demo UI is design reference, **not** authentication or persistence authority.
- Physical Android QA and production deployment remain separate from source review.

## 7. How to use these guide files safely

- Put **one canonical copy** of this reusable workflow where the active Codex session can read it. You may keep local copies in separate worktrees when necessary, but avoid committing identical copies to multiple branches without a reason.
- The milestone-specific runbooks already supplied for `UI-FINAL1 4B3–4B4` and `REG-CONSENT1A` contain the exact current commands; **use them instead of asking Codex to rediscover test commands**.
- These new guides are **additional files**. If left local/untracked for personal use, do not stage them. If a frozen milestone will commit them, **amend its exact-path documentation allowlist first**; alternatively commit a separate approved docs-only change.
- If `AGENTS.md` already defines an equivalent workflow, link to this document rather than duplicating its content.
