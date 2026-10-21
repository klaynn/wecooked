# WeCooked canonical milestone tracker

**Last verified:** 2026-10-19 (Asia/Singapore). **Maintain this file; do not create competing ledgers.** It approves nothing, releases nothing, merges nothing.

> **Update, same day (see §13):** `wecooked-v1`'s work was ported into the repository. Where §4–§7 and §9 say S3, spice-draft, the S5 compatibility viewer, cooking moderator authoring or the V1 mobile UI are "not integrated" / "V1 dirty only", §13 supersedes them. §13 is offline-test evidence only; the ACCEPTED count is still 0.

**Historical evidence kept unchanged (read, do not edit):**
- `MILESTONE_LEDGER_2026-10-19_VERIFICATION_PASS.md` — test runs on `main@450217c`/`ab825b4` (the only test results cited here).
- `MILESTONE_RECONCILIATION_2026-10-19.md` — earlier roster; status columns superseded where they disagree.
- `integration/master-ledger-2026-10-14:docs/project-tracking/MILESTONE_LEDGER.md` (unmerged branch `27ee4a6`) — row-level record with PR numbers and merge SHAs.

## 0. Labels (never merged)

Status words: `NOT STARTED` · `IN PROGRESS` · `IMPLEMENTED` (code exists, not integrated) · `INTEGRATED` (source on `main`) · `PARTIALLY VERIFIED` · `VERIFIED` · `ACCEPTED` (owner/formal gates all passed) · `BLOCKED` · `SUPERSEDED` · `UNCLEAR`.
Evidence: **VERIFIED-NOW** = checked live in this audit. **REPORTED** = from a contract/handoff/prior ledger, not re-run. **NOT RUN** = not executed, not claimed as pass. "Offline suite" = the 2026-10-19 ledger runs on `main` (API 2634 pass / 0 fail / 18 skip; admin 359/359; mobile 1939/1939). **This audit ran no tests.**

**`ACCEPTED` count is 0.** No milestone in the repository has a recorded pass of all formal gates (independent review + isolated Mongo + device/provider + owner acceptance). Several have independent-review PASS (REPORTED); none has device/Mongo acceptance recorded as run.

## 1. Git state at audit (VERIFIED-NOW)

| Item | Value |
|---|---|
| Primary checkout | `…/Projects/wecooked`, branch `main`, HEAD `44a28c2871e8030f3e44f9fc76a2d24bb0ed75be`, upstream `origin/main`, **2 commits unpushed** (`ab825b4`, `44a28c2`; `origin/main` has 0 not in `main`) |
| Working tree | only `?? docs/workflows/` (2 files: Local_Testing_and_Codex_Handoff, Token_Efficient_Development) — untouched |
| Registered worktrees | 73 (`git worktree list --porcelain`), including primary. Every path in this file marked "worktree" was in that list. |
| `wecooked-v1` | **registered worktree**, branch `integration/wecooked-v1`, HEAD `630f797`, merge-base with `main` = `4e283bc`; 22 commits not in `main`'s ancestry, `main` is 54 ahead of it; **232 dirty paths** (179 M, 2 D, 51 ??; 241 with `-uall`) |
| Not worktrees | `wecooked/api`, `wecooked/rank1-handoff`, `wecooked/verification` are tracked folders inside the main checkout; sibling prototype dirs (`WECOOKEDD`, `ingredient-hub`, `wecooked-api`) were not examined. |

## 2. Current milestone

**No single milestone can be named as actively mid-implementation from repository evidence.** What the evidence shows:

- All `main` commits on 2026-10-19 (04:02–08:57) belong to **STAFF-AUDIT1** (S1, S2, e2e/wire-fault proofs, §22 proposal, MFA-coverage brief) and **SEC2** integration (04:02–07:12). The last commit is the verification-pass ledger. No source change on `main` since 07:23 except the NOTIF3 provisioner (07:36) and test-only/doc commits.
- STAFF-AUDIT1 is the milestone with the live critical path. **Approved scope:** contract `STAFF-AUDIT1-system-activity-security-audit-logs.md` §7 and §20 (S2–S5 parallel source development). **Completed:** S0, S1, S2 on `main`. **Remaining:** S3 (catalog producers), S4 (community producers), S5 (Admin viewer + contract) plus open gates (below). **Blocker:** owner decisions on §22 and on how S3 reaches `main`. **Next safe action:** §9, item 1 (an owner decision, not code).
- Newest uncommitted work by mtime: `wecooked-mobile-sec2-crypto-primitives` (last file touched 2026-10-19 01:31, i.e. *before* SEC2 was committed to `main` at 04:02). Its 52 dirty paths: 42 byte-identical to `main`, 10 differ (EOL-insensitive 2–234 lines each; direction not determined here). It is a pre-integration copy, not active work (REPORTED by ledger as superseded; consistent with the 42/52 match).

## 3. Summary

| Bucket | Milestones |
|---|---|
| **In progress (critical path)** | STAFF-AUDIT1 (S0–S2 integrated; S3–S5 not) |
| **ACCEPTED** | none |
| **Integrated, incompletely verified** | everything marked INTEGRATED in §5–§7 (all rely on the offline suite; Mongo/device/provider gates NOT RUN). Includes SEC2 (enrollment impossible by design), NOTIF3 (pump disabled), AI2, SHOP4/SHOP5/RANK1, VIZ1, STAFF-FIREBASE1, REG-CONSENT1A (inert), PRED1R engine (evaluation-only), COOKING-BACKEND slices 1–2 |
| **Implemented, not integrated** | S3 (V1 + `s3-parallel`, two non-identical copies), spice-draft feature (V1 only), S5 viewer (V1 + `s5-parallel`), S4 producers (`s4-parallel`), cooking moderator authoring (2 variants), V1 mobile UI work |
| **Remaining (not started)** | COMM7, QA-RUNTIME1, PROD-DB-ALIGN1, RELEASE1, REG-CONSENT1B |
| **Blocked on owner decision** | STAFF-AUDIT1 §22 + S3 route; MFA audit coverage A/B; SEC2 key-custody provider; retain-or-cancel (COMM7, CO5/7/8, P7, R3, D1, D2); REG-CONSENT1B legal text; cooking-authoring contract path |
| **Critical dependencies** | S3 → S4 → S5 → (PRED1R baseline). SEC2 provider → any enrollment. QA-RUNTIME1 → PROD-DB-ALIGN1 → RELEASE1. |
| **Recommended next** | Owner decision on §22 / S3 route (§9.1). No audit-stream code change is dependency-safe before it. |

Row counts by primary status (from §5–§8 rows; generated by `grep` at write time, see §10): see §10.

## 4. Conflicting documents (recorded, not resolved by editing)

1. **Spice-draft approval.** 2026-10-19 ledger: spice-draft "not contracted; S3 needs it contracted first." But `wecooked-v1/docs/milestones/COOKING-AUTO1-slice5-spice-automation-proposal.md` (**untracked**, not on `main`) opens "Owner decision: Save Spice Draft → Approve → Publish Spice Changes. Source implementation and exact ownership approved" (2026-10-17) and has a 2026-10-18 "R4 Moderator integration scope amendment" with an exact six-path allowlist. Strongest evidence: the V1 documents (dated, owner-attributed) — but they are untracked, unreviewed by me, and absent from `main`. **Treat as REPORTED owner approval; confirm with owner before relying on it.**
2. **S5 "NOT STARTED".** Ledger says so against the current API. Live check: `s5-parallel` (52 dirty) and V1 both contain a cursor-aware `auditLogApi.js` (`nextCursor` ×6 / ×5; `main` ×0) and `AuditLogsTab.jsx`/`audit-logs.css`/`auditLogs.test.js`. So S5 is **IMPLEMENTED-uncommitted on a S0-era API base**, not "not started". Whether it matches the *current* `main` API (integrityStatus, 25+ event types) is NOT VERIFIED.
3. **S4 "no producer".** True on `main`. `s4-parallel` has uncommitted `community.service.js`/`community.controller.js` edits plus three community test files (REPORTED purpose: S4 producers). Not reviewed.
4. **S3 copies differ.** `staff-audit1-s3-routes-mongo.test.js` and `recipe.service.js` hash differently in V1 vs `s3-parallel`; `s3-parallel` `recipe.service.js` has 0 "spice" mentions, V1 has 46. V1's contract copy (§21–§22) describes the spice-based, caller-owned-transaction S3 (349 tests / 348 pass / 1 skip in a "focused" command; REPORTED, not re-run); `s3-parallel`'s contract copy is byte-identical to `main`'s (no §21/§22). So V1 is the later, spice-coupled S3; `s3-parallel` is the earlier catalog-only S3.
5. **V1 contract has two sections `main`'s lacks:** "Owner decision — 2026-10-18" (S1 compatibility exception for Admin viewer: `auditLogApi.js`, `AuditLogsTab.jsx`, `auditLogs.test.js` to consume `nextCursor`) and §21 (S3) / §22 (physical QA test-only allowlist). `main` instead has §22 only as a **separate proposal doc** (`STAFF-AUDIT1-S3-section22-proposed-amendment.md`, "PROPOSAL ONLY. No owner approval exists"). V1's §22 is titled and scoped differently ("owner requests… test allowlist amendment"). These cannot both be the approved §22; unresolved.
6. **Cooking backend contract copies.** `COOKING-BACKEND-frozen-contract-2026-10-14.md` (V1 untracked) says "exported copy… not committed to any worktree"; the file with a trailing-space name `WeCooked_Cooking_Backend_Frozen_Contract_2026-10-14 .md` is byte-identical to `main`'s. `main` contracts are `COOKING-BACKEND-recipe-api-slice1.md` / `…-shopping-import-slice2.md` (FROZEN).
7. **SEC2 "no work exists"** (10-14 ledger) is superseded: SEC2 is on `main`.

## 5. Milestone table — STAFF-AUDIT1, SEC2, security, notifications, AI, analytics, legal

Columns: Status | Integration (verified in `main`) | Verification | Blockers / owner decisions | Depends | Owner checkout | Next | Evidence.

| ID | Status | Integration | Verification | Blockers / decisions | Depends | Owner checkout | Next | Evidence |
|---|---|---|---|---|---|---|---|---|
| **STAFF-AUDIT1 S0** schema, signed insert/read, cursor | INTEGRATED | `41a8cfb` ancestor of `main` (VERIFIED-NOW) | PARTIALLY VERIFIED: offline + HTTP e2e (REPORTED in ledger) | key custody for audit signing keys | — | `…-s0-implementation` (37 dirty, base `41a8cfb`) stale | none | contract §1–§12; `audit-log.model.js` |
| **S1** atomic admin/moderator audit (Option A) | INTEGRATED | `e9e111b`, `90c3221`, `7b1e54b` ancestors (VERIFIED-NOW: e9e111b, 90c3221) | PARTIALLY VERIFIED: loopback replica set + 2 wire-fault proofs (REPORTED); lost-ack beyond retry, failover, majority timeout NOT RUN | release fault gates, browser, alert delivery | S0 | `…-s1-combined-candidate` (detached `4e283bc`, 51 dirty) stale | release-gate faults later | contract §19; `staff-audit1-s1-*.test.js` |
| **S2** auth/account/session events | INTEGRATED | `566c6bf`, `6b0ef15` (VERIFIED-NOW) | PARTIALLY VERIFIED offline (in the 2634) | **MFA audit coverage A/B** (`STAFF-AUDIT1-S2-mfa-audit-coverage-decision.md`) | S1 | `…-s2-parallel` (54 dirty) stale | decide A/B | decision brief; contract §20 |
| **S3** catalog producers | **IMPLEMENTED, not integrated** (`main` has event names only in `audit-log.model.js:16-19`, `audit.service.js:30-31`; 0 `audit` refs in ingredient/substitution/recipe services) | **NOT INTEGRATED** | REPORTED: V1 §21 349 tests/348 pass/1 skip (spice-coupled); S3 physical suite exists (15 tests incl. lost-commit and transient-retry) NOT RUN-verified here; Mongo QA target `27181` / `wc_staff_audit1_s3_test` | **§22 unapproved on `main`**; S3 route decision; two divergent copies; conflicts (see §6) | S2, spice-draft decision | V1 (dirty) and `…-s3-parallel` (67 dirty) | owner decision §9.1 | V1 contract §21–22; `staff-audit1-s3-*.test.js`; `recipe-spice-draft.service.js` |
| **S4** community producers | IMPLEMENTED (uncommitted) in `…-s4-parallel` only; none on `main` | NOT INTEGRATED | none | blocked behind S3 order | S3 | `…-s4-parallel` (55 dirty) | wait for S3 | `community.service.js` edits there |
| **S5** viewer / API contract / Admin tab | IMPLEMENTED (uncommitted) in V1 + `…-s5-parallel`; `main` viewer still S0-era (`auditLogApi.js` `nextCursor` count 0) | NOT INTEGRATED | NOT RUN. Source-only finding (ledger): `main` Admin tab throws "Invalid audit log response" against current API | owner-approved S1-only compat exception exists only in V1 contract | S4 (order) | V1; `…-s5-parallel` (52 dirty) | see §9.2 | `auditLogApi.js`, `AuditLogsTab.jsx` |
| **STAFF-AUDIT1 overall** | **IN PROGRESS — NOT ACCEPTED** | S0–S2 | PARTIALLY VERIFIED | production-readiness: S3–S5, MFA decision, viewer, browser, failover, alerts, key custody | — | see slices | §9.1 | ledger §1 |
| **SEC2 / MOBILE-SEC2 (TOTP MFA)** | INTEGRATED, **feature off** | `15b8238`, `d84cfab`, `7fbe62e`, `88d6db4`, contract `953ac6f` (all VERIFIED-NOW ancestors) | PARTIALLY VERIFIED: mfa API suites in offline pass (REPORTED); isolated Mongo/rate/device NOT RUN | **`configureMfaKeyResolver` defined (`auth.service.js:1460`) but has no caller anywhere in `apps/`** (VERIFIED-NOW grep on `main`) → enrollment impossible; startup refuses `MFA_ENROLLMENT_ENABLED` without resolver (`d84cfab`). Flags default false (`env.js:153-154`). **Provider/key custody undecided** (`MOBILE-SEC2-key-custody-provider-decision.md`, "decision brief… authorizes no provider request") | ACCOUNT2, auth | `…-mobile-sec2-crypto-primitives` (52 dirty) superseded copy | owner decides provider; then key-resolver slice | contracts `MOBILE-SEC2-totp-mfa-contract.md`; V1 holds SEC2 handoffs + `docs/runbooks/MOBILE-SEC2-local-qa.md`/`-operations.md` (untracked, ABSENT on `main`) |
| **NOTIF3** | INTEGRATED, delivery pump disabled | `bd571ef`, `c7e2cd5`, `8699c5b` (VERIFIED-NOW) | PARTIALLY VERIFIED offline; `notification-delivery-mongo` skipped, 14 physical indexes, Atlas role, Expo/device NOT RUN | NOTIF3 index-policy amendment proposed only (`NOTIF3-index-policy-proposed-amendment-2026-10-18.md`) | NOTIF2 | `…-notif3-source-checkpoint` / `…-slice1` (`738c613`, not ancestor, 1 dirty) | provision indexes (gated) | contract `MOBILE-NOTIF3-product-event-delivery-audit.md` |
| Index completion | INTEGRATED except one file | `…-v1-index-completion` 14 dirty: 13 byte-identical to `main`; only `apps/api/src/config/required-indexes.js` differs (VERIFIED-NOW) | NOT RUN | confirm that one file | NOTIF3 | `…-v1-index-completion` | diff that file only | — |
| **AI2** private assistant history + generation | INTEGRATED | `b4ab3a8`, `a9711f4`, `4feb803` ancestors; `d2f411b` (draft kept on resume) newer than V1's `8c5b509` | offline pass; history/generation Mongo suites skipped | provider billing/privacy, Mongo/TTL, device | AI1A/B | V1 copy older → superseded by main | none | V1 `8c5b509` differs from main only in later `d2f411b` fixes |
| AI1A / AI1B | INTEGRATED | PRs #80/#81 (10-14 ledger); ancestry verified in 10-19 reconciliation | provider/device NOT RUN | — | — | — | QA-RUNTIME1 | contracts present |
| **PRED1R** (evaluation-only engine) | INTEGRATED (`199d340`) | | 21/21 + independent PASS (REPORTED) | no capture/privacy/API/UI authorized; needs accepted S1–S3 baseline | STAFF-AUDIT1 S1–S3 | `…-pred1r-sealed-evaluation` (clean, not ancestor; equivalent content) | none | `ANALYTICS-PRED1R-predictive-analytics.md` |
| ANALYTICS1 | INTEGRATED (#115) | | admin pass; physical index/data NOT RUN | release held | — | `…-analytics1-implementation` | — | contract |
| **ANALYTICS-VIZ1** | INTEGRATED | `57b548c`, `e1a3bdf`, `12420e5`, `714bd9a` (VERIFIED-NOW) | admin 359 pass; browser a11y, Mongo plan NOT RUN | — | ANALYTICS1 | V1 `630f797` patch-id = `57b548c` (same) | accessibility run | contract |
| STAFF-UI-OVERVIEW1 | NOT STARTED (design + contract only) | | none | freeze after VIZ1 (merged); overlaps Firebase paths | VIZ1 | `…-admin-overview-redesign` (13 dirty) | owner freeze | untracked contract there |
| **STAFF-FIREBASE1** | INTEGRATED | `4a05a70` (VERIFIED-NOW) | admin pass; V1 deletions of `auth.js`/`firebase.js` and `staffFirebaseRetirement.test.js` are byte-identical to `main` (VERIFIED-NOW) | legacy Firebase data retirement not verified | — | `…-firebase1-extraction-2026-10-15` (11 dirty) stale duplicate; V1 contract copy differs from `main`'s | none | contract |
| **REG-CONSENT1A** | INTEGRATED, inert/unmounted (`ce81f6e`) | | 14/14 (REPORTED) | policy text counsel-approved; 1B | — | `…-reg-consent1` (1 untracked doc) | — | contract |
| REG-CONSENT1B | NOT STARTED (no freeze) | | | legal text; owner | 1A | none | — | contract §31 |
| M25A legacy audit | INTEGRATED | merges `2d4735c`,`53d8384` (10-14 ledger) | UNCLEAR | distinguish from STAFF-AUDIT1 | — | — | — | |
| M25B/C/D, M25 email verification, M24A/B/F | UNCLEAR (whole-milestone closure not reverified) | constituents ancestors per 10-14/10-19 | not verified | protected WIP `…-notif1-wip-preserved` (33 dirty, last touch 2026-10-07) | — | — | SEC2 triage | |

## 6. Milestone table — product, mobile, cooking, moderator ops

All rows INTEGRATED unless stated; verification = offline suite only (mobile 1939/1939; API 2634/0/18-skip) and device/Mongo/provider **NOT RUN** unless stated. Merge SHAs are from the 10-14/10-19 ledgers (ancestry for those marked ✓ re-checked now).

| ID | Status | Integration | Open gates / next |
|---|---|---|---|
| M1, M2, M3, M15A, M19, M20, M21, M22, M23, M24C, M24D, MOBILE-M27, M27 (moderator) | INTEGRATED, PARTIALLY VERIFIED | PRs #34–#69 per 10-14 ledger | M19 RBAC proof; M22/M23 → PROD-DB-ALIGN1 |
| P1, P2, P3, DISC4, DISC5, DISC6, HOME2, MEAL2, MEAL3, SHOP3, SAVED2, PROFILE2, ING2, ACCOUNT2, RECIPE4, COOK2, COOK2-HOTFIX1, COMM3, COMM4, COMM5, COMM6, NOTIF1, NOTIF2 (+EAS hotfix) | INTEGRATED, PARTIALLY VERIFIED | per ledgers | device/native QA → QA-RUNTIME1 |
| MEAL4 reminders | INTEGRATED, release held | #111 `41a8cfb` ✓ | OCC/Clear Week, native schedule |
| **SHOP4** completed-delete | INTEGRATED | `da6ed2a`, merge `2100fb6` ✓ (V1 `b2dd9c0`/`18c79c3` patch-id = `da6ed2a`) | live Mongo OCC NOT RUN; review minors (ambiguous check/uncheck reconcile; swipe contrast — later commit `d1f50c5` fixed AA contrast on error text, other minor status unverified) |
| SHOP4-MIG1 | INTEGRATED (tooling) | #101 | **production backfill NOT RUN, gated** |
| **SHOP5** custom items/provenance | INTEGRATED | `ddf6697`, `4b39838` ✓ (V1 `8cef3de` patch-id = `5701b7a` on main) | Mongo/device NOT RUN |
| **RANK1** | INTEGRATED, release held | amended contract `c26d989`/`528366d`, impl `fa71b42`, QA `3762252`,`31958c9`,`aa5ca96`,`5bc8d4d` all ✓ | production nutrition/index migration; physical Mongo suites skipped |
| UI-FINAL1 (4 contracts) + cooking selection / cook mode + AI2 mobile | INTEGRATED | `a915c6e`, `afc89b8` ✓ | device/native, owner visual acceptance, legal notices |
| COOKING-BACKEND slices 1–2 | INTEGRATED | `2b8ec55`,`62c1f26` ✓ | live Mongo NOT RUN |
| **Cooking moderator authoring (Admin)** | **IMPLEMENTED, not integrated; no frozen admin-authoring contract on `main`** | `main` `apps/admin/src/recipeAuthoring/*` has no spice/timer/cooking authoring (V1 commit `425d513` adds `SPICE_LEVELS`, `cookingMode`, step timers; no patch-id match on `main`) | contract path: COOKING-AUTO1 5B.2 doc is untracked in V1 (see §4.1); two variants — `…-cooking-moderator-authoring` (`cb897f4`, 8 dirty incl. `recipeSpiceDraft.test.js`, last touch 2026-10-18 01:21) and V1 (committed `425d513` + dirty) — neither matches the other; reviewer must choose |
| **Spice-draft feature** (API model/repo/service/automation + admin preview) | **IMPLEMENTED, V1 dirty only** | absent on `main`: 4 API src files, 3 API tests, 3 admin tests (§7) | needs S3 decision (it is the S3 recipe path) |
| MOBILE-COOKING-INTEGRATION | INTEGRATED | doc on main | — |
| MODERATOR-OPS-URL1, ING1, ING2, DUP1, YIELD1, META1, META2, READY1, REVIEW1; RECIPE-UNIT1; ING-ALIAS-AUDIT1/UX1; ING-CATALOG-UX1; SUB-DUPLICATE-UX1 | INTEGRATED, PARTIALLY VERIFIED | PRs #70–#85 | catalog QA, CO mapping |
| CO1, CO2, CO3, CO4, CO6, CO8 | PARTIAL umbrellas (constituents above) | | freeze disposition or cancel |
| CO5, CO7 | NOT STARTED / deferred | | retain-or-cancel (owner) |
| P4, P5, P6, R1–R6, D1–D3, AI, M0–M5 (academic), PARITY-AUDIT, PRE-P1 | aliases/umbrellas — **not counted as separate milestones** | | map to rows above |
| P7 | NOT STARTED | | retain-or-cancel |
| R3, D1, D2 | NOT STARTED | | retain-or-cancel |
| COMM7 | NOT STARTED (no worktree, no freeze) — BLOCKED on owner | | freeze ranking/moderation/blocking contract |
| REG, STAFF — see §5 | | | |

## 7. `wecooked-v1` versus `main` — itemized (VERIFIED-NOW, read-only)

Method: per-path blob hash (EOL-normalized by git), then a 3-way text merge simulation per modified file with EOL stripped (base = V1 HEAD, ours = `main`, theirs = V1 working file) in the scratchpad only; patch-ids (`git diff-tree -p | git patch-id --stable`) for committed V1 history. No file in any worktree was modified.

### 7.1 Committed V1 history (22 commits not ancestors of `main`)

| V1 commit | Content | On `main`? |
|---|---|---|
| `630f797` admin analytics visualizations | VIZ1 | **Yes** — patch-id equals `57b548c` (ancestor) |
| `e093620`, `1090df2` | AI2 API generation/history | Yes — patch-id = `b4ab3a8`, `a9711f4` |
| `8c5b509` mobile assistant history | AI2 mobile | Yes in substance (`3720ed3`, later `d2f411b`); V1 copy of `assistantHistoryState.js`/interaction test is the older version → **superseded** |
| `b9d7bf3` | AI2 review checkpoint doc | Yes — patch-id = `334a66a` |
| `d108384`, `8281895`, `676972f` | AI2 integration note; static-audit reconciliations (`shoppingListStaticAudit.test.js` differs from `main`) | **Doc/test-only; main already reconciled via `4feb803`**; V1 versions of the two touched audit/doc files differ — low value, verify before discarding |
| `9d30822`, `d26d6ce`, `ccf6fa8`, `9732d28`, `cd4ac85` | cook mode, ingredients route, home/discover, registration UX, UI-FINAL1 on SHOP/RANK | Yes — patch-ids = `afc89b8`, `ac44d19`, `101f833`, `c36dded`, `ddf6697` |
| `d353e1f`, `2db916e` | Cooking API slices 1–2 | Yes — `2b8ec55`, `62c1f26` |
| `425d513` | **Admin moderator cooking authoring checkpoint** | **No** (no patch-id match; files differ) |
| `b2dd9c0`, `18c79c3`, `60e691e`(merge), `8cef3de`, `7d66ce8`, `1ca5621`(merge), RANK1/QA commits | SHOP4/SHOP5/RANK1 | Yes (RANK1 chain are ancestors; SHOP chain patch-ids match `da6ed2a`, `5701b7a`, `680261d`) |

**Net: of 22 commits, only `425d513` is genuinely unintegrated feature work; three small commits are doc/test deltas to review.**

### 7.2 V1 uncommitted work (241 paths with `-uall`)

| Class | Count | Meaning |
|---|---|---|
| **Byte-identical to `main`** (already integrated) | 2 deleted + 20 M + 20 ?? = **42** | e.g. `staffFirebaseRetirement.test.js`, deleted `auth.js`/`firebase.js`, NOTIF3 delivery model/pump/repo/service + tests + migrations, `mongoose-safety.js`, `staff-audit1-s1-mongo-target.*`, SEC2/NOTIF3 contracts, NOTIF3 runbook |
| Modified, V1 delta already contained in `main` | 5 | `api/package.json`, `auth.service.js`, `server.js`, `auth-service.test.js`, `user-repository.test.js` |
| **Modified, V1 delta NOT in `main`, applies cleanly to `main`** | **120** | below |
| **Modified, V1 delta NOT in `main`, text conflicts with `main`** | **34** | below |
| **Untracked and absent on `main`** | **36** | spice, S3 suite, prototypes, handoffs, contracts |
| Untracked, present on `main` but different | 4 | `notif3-startup-index-migration.test.js`, `staff-audit1-s1-transaction-mongo.test.js`, STAFF-AUDIT1 contract, STAFF-FIREBASE1 contract (V1 versions differ; the contract adds §21/§22 and the 2026-10-18 owner decision) |

Clean-apply (120) by area: Admin Recipes/Ingredients/Substitutions tabs & tests, `AuditLogsTab`/`auditLogApi` (S5), recipe/ingredient/substitution API sources (S3 + spice) and their tests (18 `api/src/modules` + 17 `api/test`), `rate-limiter`, mobile screens (16), components (8), `__tests__` (31, includes `recipeDetail*`, `cookMode*`), `recipeService.js`, `package-lock.json`, `MOBILE-RECIPE4` doc. Conflicts (34) cluster in: `apps/api/src/modules/audit/*` + 5 audit tests (V1 holds the S0-era/partial audit layer; `main` has S1/S2), `users/user.service.js`/`user.repository.js`/`auth.controller.js`/`env.js`/`require-capability`/moderator-application repo+tests (S1/S2/SEC2 overlap), `required-indexes.js`, admin recipe-authoring files (7, overlap with META/READY/review work on `main`), `App.jsx`, `AnalyticsOverview.jsx`, `dashboard.css`, `staffShell.test.js`, `community-routes.test.js`, `SecurityScreen.js`/`securityStaticAudit.test.js`.

> EOL caution: V1 working files are CRLF; a plain `git diff` there is noisy. A first merge simulation without EOL normalization over-reported conflicts (66); the EOL-stripped figures above (34) supersede it.

### 7.3 Untracked, absent on `main` — the real V1-only inventory (36)

- **Spice-draft (API):** `recipe-spice-automation.service.js`, `recipe-spice-draft.model.js`, `…repository.js`, `…service.js`; tests `recipe-spice-automation-persistence.test.js`, `recipe-spice-automation.test.js`, `recipe-spice-draft.test.js`.
- **Spice (Admin tests):** `recipeSpiceDraft.test.js`, `recipeSpicePreview.test.js`, `recipeTimeEstimatePreview.test.js`.
- **S3 test infra:** `test/helpers/staff-audit1-s3-mongo-target.js`, `staff-audit1-s3-mongo-target.test.js`, `staff-audit1-s3-routes-mongo.test.js`.
- **Mobile UI:** `HomeFeaturedCarousel.js`, `homeFeaturedCarousel.test.js`, `cookModeSubstitutionInteraction.test.js`, 4 category images (`breakfast/dinner/lunch/snack.jpg`) — Home image provenance/assets are an open UI-FINAL1 owner gate (10-14 ledger).
- **Admin prototype:** `staff-shell-prototype.{html,jsx,css}`, `components/ui/{button,card}.jsx`, `lib/utils.js`, `public/brand/wecooked-pan-icon.png` (prototype; new UI-kit dependency possible — not examined).
- **Docs:** 3 handoffs (`docs/handoffs/…SEC2_RESUME…`, `…CROSS_MILESTONE_RECONCILIATION…`, `…CHATGPT_PROJECT_CONTEXT_SUPPLEMENT…`), 4 COOKING contracts (`COOKING-AUTO1-automation-and-sessions-amendment`, `COOKING-AUTO1-slice5-spice-automation-proposal`, `COOKING-BACKEND-frozen-contract-2026-10-14`, `COOKING-UX1A-persistence-amendment-2026-10-17`), 2 SEC2 runbooks.

### 7.4 Milestone-by-milestone conclusion (V1 vs `main`)

| Milestone / feature | V1 vs `main` | Action class |
|---|---|---|
| STAFF-AUDIT1 S0, S1, S2 | Integrated on `main` (newer than V1's partial copies). V1 audit layer is older/conflicting → **do not port** | discard-after-verify |
| **S3** | **Absent from `main`; exists only as V1 dirty (spice-coupled, newest) and `s3-parallel` dirty (catalog-only, older).** Source: 10 ingredient/substitution/recipe files + `user.service.js` caller-session audit op + spice-draft service; tests and physical suite untracked. 17 hunk conflicts with `main` (ledger) | needs integration plan (§9) |
| **S4** | Absent from `main`; only `s4-parallel` (V1 has none: `community.service.js` has 0 audit refs in V1) | wait |
| **S5** | Absent from `main`; V1 and `s5-parallel` have cursor-aware viewer; `main` has the S0-era viewer | needs integration plan |
| **Spice-draft** | Absent from `main`; V1 only; S3's recipe path audits through it | owner/contract decision first |
| **Cooking moderator authoring** | Absent from `main`; `425d513` + V1 dirty + `…-cooking-moderator-authoring` dirty; admin files conflict with `main` | contract + review needed |
| **SEC2** | Integrated on `main`; V1 SEC2 *code* either identical or already in (`auth.service.js`, `server.js` deltas already in `main`); V1-only: 2 runbooks + handoffs | docs only; key-resolver/provider still missing |
| NOTIF3 | Integrated; V1 untracked NOTIF3 files identical to `main` | nothing |
| AI2 | Integrated; V1 older | nothing |
| VIZ1, FIREBASE1, SHOP4/5, RANK1, UI-FINAL1, COOKING API | Integrated; V1 commits patch-equivalent | nothing |
| V1 mobile UI work (cook-mode substitution, RecipeDetail, Dashboard, Home carousel, SwapDetail, Register) | 59 files with real (EOL-insensitive) diffs, e.g. `CookModeScreen.js` +409/−71, `RecipeDetailScreen.js` +276/−122; not in `main` | unreviewed; likely cooking-UX1A follow-up; owner to say if wanted |
| Admin staff-shell prototype | V1 only | owner to say if wanted |

## 8. Release and runtime gates (all NOT STARTED)

| ID | Status | Needs | Order |
|---|---|---|---|
| QA-RUNTIME1 | NOT STARTED | physical devices, isolated Mongo, provider access, approval | 1 |
| PROD-DB-ALIGN1 | NOT STARTED | approved DB runbook; SHOP4-MIG1 backfill, RANK1/NOTIF3/AI2/MFA indexes, Atlas role | 2 |
| RELEASE1 | NOT STARTED (packet only in `…-notif1-wip-preserved`, untracked) | CI, deploy triggers, secrets, rollback | 3 |
| Mobile dev startup | local fix only (no repo change); phone acceptance NOT RUN | | |

## 9. Dependency-safe sequence

1. **Owner decisions (no code):** (a) S3 route — land V1's spice-coupled S3 (needs spice-draft approval confirmed + a reviewed extraction) *or* re-scope S3 to catalog-only producers using `s3-parallel`; (b) approve/amend/reject §22 (and reconcile the two "§22" texts, §4.5); (c) MFA audit coverage A/B. *Recommend:* confirm the spice-draft approval in the untracked V1 docs is real, then take the V1 S3 route; it avoids rewriting work and keeps one copy of the physical suite.
2. **Preservation (needs owner OK to write outside source):** copy V1's 241 paths to a dated backup directory *or* commit them on a new branch from `integration/wecooked-v1` with explicit per-file `git add` after review — neither done here. Until then V1 is the only copy of the spice-draft, the V1 S3 suite and several handoffs.
3. **Extraction order (each its own branch from `main`, own review, no broad staging):** spice-draft + S3 (+ `user.service.js` caller-session op) → S4 (from `s4-parallel`) → S5 (reconcile viewer against the *current* API shape, owns the Admin fix) → cooking moderator authoring (after contract) → optional V1 mobile UI.
4. **Already integrated — verify/accept only, don't reimplement:** S0, S1, S2, SEC2 code, NOTIF3, AI2, PRED1R engine, VIZ1, FIREBASE1, REG-CONSENT1A, SHOP4/5, RANK1, UI-FINAL1, COOKING API slices, all MODERATOR-OPS.
5. **Blocked/decision:** SEC2 provider + key-resolver slice (then enrollment gates), COMM7, retain-or-cancel set, REG-CONSENT1B.
6. **Gates:** QA-RUNTIME1 → PROD-DB-ALIGN1 → RELEASE1; PRED1R waits on accepted S1–S3.

## 10. Counts (by primary status, rows in §5–§6 and §8)

Counted at write time over the milestone rows (aliases/umbrellas excluded, groups counted per row in the tables):

- IN PROGRESS: 1 (STAFF-AUDIT1)
- INTEGRATED (all PARTIALLY VERIFIED, none VERIFIED/ACCEPTED): S0, S1, S2, SEC2, NOTIF3, index-completion (13/14 files), AI2, AI1A/B, PRED1R, ANALYTICS1, VIZ1, FIREBASE1, REG-CONSENT1A, M25A, plus the grouped legacy/product rows in §6 (≈85 contract-level milestones in ~9 grouped rows)
- IMPLEMENTED, not integrated: S3, S4, S5, spice-draft, cooking moderator authoring
- NOT STARTED: STAFF-UI-OVERVIEW1, REG-CONSENT1B, COMM7, CO5, CO7, P7, R3, D1, D2, QA-RUNTIME1, PROD-DB-ALIGN1, RELEASE1
- UNCLEAR: M25B/C/D, M25 email verification, M24A/B/F, CO1–4/6/8 umbrellas
- BLOCKED (with an open owner decision): S3 route/§22, MFA audit coverage, SEC2 provider, COMM7
- VERIFIED: 0 · ACCEPTED: 0 · SUPERSEDED: STAFF-AUDIT1 S0/S1/S2 *worktrees*, SEC2 crypto-primitives worktree, FIREBASE1 extraction worktree (worktrees, not milestones)

## 11. Open owner decisions

1. S3 route and §22 (§9.1).
2. MFA audit coverage A or B.
3. SEC2 key-custody provider.
4. Confirm the spice-draft/COOKING-AUTO1 owner approvals recorded only in untracked V1 files.
5. Retain-or-cancel: COMM7, CO5, CO7, CO8, P7, R3, D1, D2; REG-CONSENT1B legal text.
6. Whether V1's mobile UI work and admin staff-shell prototype are wanted.

## 12. Not examined / limits

Test results above are from the 10-19 ledger (REPORTED); none re-run. Not inspected: sibling prototype dirs, remote GitHub PR state, `integration/master-ledger` rows beyond reading, the 60+ other worktrees beyond the list, contents of V1 mobile diffs beyond line counts, and the 10 diverging SEC2-worktree files' direction.

## 13. 2026-10-19 — `wecooked-v1` ported into the repository (VERIFIED-NOW unless marked)

**What happened.** V1's uncommitted tree (backed up first to `Projects/wecooked-v1-BACKUP-20261019`, 886 files) was merged file-by-file onto `main@44a28c2` with a 3-way merge (base chosen per file: V1 `HEAD` or `4e283bc`, whichever merged cleaner). Branch `integration/v1-into-main-20261019`, commits `5296c21` (api), `e530cb2` (admin), `c4deecd` (mobile), `0a216aa`/`9eed253` (docs), `8788059` (test). Nothing pushed. `wecooked-v1` itself was not modified.

**Offline test evidence on the branch (commands run this session; exit 0):**

| Suite | Command (cwd) | Result |
|---|---|---|
| API | `node --test` (`apps/api`) | 2751 tests, 2730 pass, 0 fail, 21 skipped |
| Admin | `node --test` (`apps/admin`) | 412 tests, 412 pass, 0 fail |
| Mobile | `npx jest --silent` (`apps/mobile`) | 108 suites, 2096 tests, 0 fail |
| Admin build | `npx vite build` (outDir in scratch) | succeeded |

Skips are the opt-in Mongo suites (`STAFF_AUDIT1_S3_MONGO_QA=1` for the S3 route suite, same pattern as S1). **NOT RUN, NOT CLAIMED AS PASS:** every physical Mongo suite including the S3 15-test suite on this branch, devices/native, browser accessibility, provider calls, independent review of the ported code.

**Now in the repository (status `INTEGRATED`, offline-verified only):** STAFF-AUDIT1 S3 producers (Ingredient/Substitution/Recipe) and the caller-session audit helper in `user.service.js`; private spice-draft (model, repository, service, automation preview, admin preview/review); cooking moderator authoring (`425d513` and the R4 work); the S5 **compatibility** viewer only (`limit`/`hasMore`/`nextCursor`, the 2026-10-18 owner exception — not the full S5 catalog/filters); staff-shell and analytics-overview redesign; V1 mobile screens, Home carousel, cook-mode substitution; SEC2 runbooks and handoffs; V1's STAFF-AUDIT1 contract copy (owner decision 2026-10-18, sections 21–22) and COOKING-AUTO1/UX1A amendments.

**Judgment calls made in the merge (review these):**
- Kept `main` over V1 for the audit layer, `env.js`, `auth.controller.js`, `required-indexes.js`, `user.repository.js`, moderator-application repository and their tests (V1 copies were older or identical; `main` has S1/S2/SEC2 MFA).
- `SecurityScreen`: `main`'s real authenticator enrollment kept; V1's "2FA unavailable" stub and its test were dropped. `App.jsx`: `main`'s MFA-challenge login kept.
- Analytics overview: V1 redesign taken, `main`'s VIZ1 partial-day marker, legends and series labels re-added.
- V1 tests that already failed inside V1 were updated to the shipped components (Dashboard hero assertions, SwapDetail/IngredientStudio honesty audit, management layout, URL-import tree walk); the SwapDetail audit now forbids the removed placeholder science metrics instead of requiring them.
- Offline route tests mock the audit transaction; V1's route tests that required a live replica set now skip unless the guarded target is enabled.
- Dependencies: `tailwindcss` and `@tailwindcss/vite` added to `apps/admin` (V1 manifest and lockfile). Their `node_modules` were copied from V1's install, not downloaded.
- Left out: the `…Frozen_Contract_2026-10-14 .md` file (trailing space in its name; invalid on Windows); the `docs/workflows` folder and this tracker were not part of the port.

**Other worktrees evaluated, not merged:** `…-s4-parallel` and `…-s5-parallel` (the contract gates S4 and full S5 behind S3 independent PASS, section 22 and a separate owner GO — see below); `…-cooking-moderator-authoring` (older variant of what V1 carries); `…-v1-index-completion`, `…-notif3-index-verification-fix`, `…-mobile-sec2-crypto-primitives`, `…-staff-audit1-s3-parallel` (older than `main` for the files they differ on); `…-mobile-ui-v1-integration-2026-10-19` (same mobile port; 59 of 64 files byte-identical, the rest were the test fixes above; its draft-on-resume assistant test was adopted).

**Still open (owner):** (1) approve or reject the STAFF-AUDIT1 section 22 acceptance split — V1's contract copy and `main`'s proposal doc still disagree and no approval is recorded by this update; S3 stays *not accepted* until §22, the physical suite and independent review; (2) GO for S4 and for the full S5 viewer after S3; (3) SEC2 key custody — intended provider Bitwarden Secrets Manager, **not finalized**: verified from Bitwarden docs (2026-10-19) that Free has no event logs (production needs Teams) and that secret reads are logged as event 2100 per machine account; still unverified: actor attribution for a token-based read (needs a Teams trial) and a real end-to-end read; the Node SDK is beta. Resolver adapter needs the exact-path amendment drafted in `MOBILE-SEC2-key-custody-provider-decision.md`; until then enrollment stays impossible and off; (4) predictive analytics beyond the evaluation-only PRED1R engine needs a new contract; (5) release gates QA-RUNTIME1, PROD-DB-ALIGN1, RELEASE1.

## 14. 2026-10-19 (later) — owner direction: "just make SEC2 and audit logs work; no over-engineering"

Recorded as the owner's direction in chat. It is treated as the owner's GO for S4 and for keeping the audit viewer simple, and as authorization for the minimal SEC2 resolver below. It is **not** treated as approval of the STAFF-AUDIT1 section 22 acceptance split or as S3 acceptance — those are still unrecorded (§13 open item 1).

| Item | State | Evidence (offline, run this session) |
|---|---|---|
| SEC2 key resolver | **Code complete, provider not configured.** `MFA_KEYS` env secret → `mfa-key-resolver.js` → `configureMfaKeyResolver` at startup. No new dependency. | 8 resolver tests + a full enrollment/confirmation test using the real resolver; API suite below |
| SEC2 acceptance | **Not accepted.** No Bitwarden org tested; actor attribution of a machine-account read unverified; isolated-Mongo rate-limit QA and device flow NOT RUN. Enrollment flag stays false. | — |
| STAFF-AUDIT1 S4 (community producers) | **INTEGRATED** (post/comment created/deleted via `insertV2`, actor and session passed from the controller), taken from `…-s4-parallel` by 3-way merge. | `community-routes.test.js` 44 pass. Mongo/physical NOT RUN |
| S5 viewer | **Simple viewer kept** (compat viewer from V1); filters now cover all 44 event types, 8 target types and 4 outcomes, guarded by `auditFilterCatalog.test.js`. The larger `…-s5-parallel` viewer was **not** ported (not needed to make the logs work). | admin 414 pass |
| Suites | API 2761 tests, 2740 pass, 0 fail, 21 skipped · Admin 414 pass, 0 fail | `node --test` in `apps/api`, `apps/admin` |

**Not possible from code, still open:** QA-RUNTIME1, PROD-DB-ALIGN1, RELEASE1 (devices, real database, deploy access); COMM7 and REG-CONSENT1B (no contract, legal text); retain-or-cancel set; predictive analytics beyond the evaluation-only engine (needs a contract); §22 approval and S3 acceptance (physical Mongo suite + independent review).

## Reconcile note — 2026-10-21 — MODERATOR-ANALYTICS1 (predictive analytics re-scoped)

Recorded from owner direction in chat (REPORTED) and checks run this session (VERIFIED, branch `feat/moderator-analytics1-gap-list`, commits `3e2e536`, `0d62372`, base `main` `03c6d7b`; not yet on `main`).

- **Re-scope (owner):** predictive analytics = a simple 7/30-day estimate of new accounts and community posts for Admin; moderators (recipes/ingredients/substitutions only) get a substitution gap list. `ANALYTICS-PRED2-capture-and-serving-contract-proposal.md` (never approved) is **superseded**: no observation store, producers, sealing job, per-recipe forecasts or Cook Finish idempotency work. The PRED1R 52-week sealed-evaluation policy is not applied to the new estimate. PRED1R engine files, `forecast.service.js`, `forecast.repository.js`, the observation model and `GET /admin/analytics/forecast` remain on `main` unused; removing them is a pending owner decision. Those service/route/repository files were never in PRED1R's five authorized paths (they arrived in checkpoint `03452ed`).
- **Built:** A1 gap list (`GET /api/v1/catalog-insights/substitution-gaps`, `catalog.read_all`, moderator Overview section); A2 anonymous lookup-miss tally (ingredient/day/count only; hidden below 5 lookups; 90-day TTL index declared, not created, not in required-indexes); B client-side estimate card (8/12 weeks minimum history; withheld unless at least as good as "same as last week").
- **Evidence:** API full suite 2938 tests, 2917 pass, 0 fail, 21 skipped (`node --test test/*.test.js`, apps/api); admin full suite 466 pass, 0 fail; `vite build` exit 0; throwaway local mongod checks of the gap and miss aggregations PASS. Two independent read-only reviews: no high/medium defects (reviewers did not run tests).
- **NOT RUN - NOT CLAIMED AS PASS:** browser/visual check of either screen; creating the counter indexes on any database; privacy-policy wording confirmation (A2 must not ship to production before it); merge into `main` (blocked only by uncommitted work in the `main` checkout touching `apps/admin/src/App.jsx` and `apps/api/src/routes/v1.routes.js`; a test-apply of that work onto the branch was clean).
- Contract: `docs/milestones/MODERATOR-ANALYTICS1-substitution-gap-list.md`.
