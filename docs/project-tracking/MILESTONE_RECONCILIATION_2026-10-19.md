# WeCooked milestone reconciliation — 2026-10-19

**Purpose:** one current roster of every planned milestone against live Git. It supersedes the status columns of the 2026-10-14 `MILESTONE_LEDGER.md` snapshot (still the row-level record on `integration/master-ledger-2026-10-14`, `27ee4a6`, unmerged) and appends to the 2026-10-16 master handoff. It approves nothing and releases nothing.

**Labels.** VERIFIED = checked against live Git or a test run in this session. REPORTED = taken from a prior handoff/review and not re-run. `NOT RUN` = not executed, not claimed as pass. "On main" is source only: it says nothing about review, runtime, production migration or release.

## 1. Contradictions resolved

1. **SEC2 "no work exists" was wrong.** Dedicated worktree `wecooked-mobile-sec2-crypto-primitives`, branch `feat/mobile-sec2-crypto-primitives-20261018`, HEAD `0e61954`, holds **52 uncommitted paths (26 modified, 26 untracked)**: API MFA primitives (TOTP, encryption, recovery codes, challenge/rate-limit/security-event models and repositories, index migration, auth/session/user/env/startup edits), 11 API test files, and mobile `MfaChallengeScreen`, `MfaRecoveryCodesScreen`, three MFA Jest suites plus login/register/security/navigation edits (VERIFIED, live status). Its base `0e61954` is V1's NOTIF3 checkpoint, **not `main`**. Reported evidence: policy contract owner-approved and frozen (2026-10-18); Slice E mobile tests 9/9 suites 305/305 and 2/2 suites 36/36; earlier slices independently PASS (crypto 20/20, persistence 27/27, rate-limit 7/7, management 66/66, MFA shared-model 43/43). **Unresolved:** the Slice E review's original wording for findings 1–4, 6, 7 was not recovered; the written implementation report is missing; the 2026-10-19 report said recovery-code screens and two tests "do not exist yet" but they now exist, so work continued after that report and is **not re-verified by me**. Login enforcement, route mounting, provider/key custody (Bitwarden Free lacks audit logs), isolated Mongo/crypto/rate tests, device QA: open. Not mergeable today.
2. **Predictive analytics.** The 2026-10-16 master handoff excluded it under frozen contracts. Later owner decisions (2026-10-18, `PRED1R-OWNER-DECISIONS.md` / `…POLICY-RECONCILIATION.md`) approved engineering policies, daily Cook counts with durable request idempotency, and 52 total weeks (26 training + 26 holdout). Authorized scope is only the **evaluation-only pure engine/evaluator** (five new paths in `wecooked-pred1r-sealed-evaluation`, 21/21 PASS, independent PASS, REPORTED). **Not authorized:** production event capture, privacy policy/retention, forecast API, UI. It depends on an accepted STAFF-AUDIT1 S1–S3 baseline. So predictive analytics is not "excluded" any more, but nothing user-visible is authorized.
3. **Old "complete" labels.** All recorded merge SHAs for M1–M3, M15A, M19–M24D, M27, P1–P3, DISC4–6, HOME2, MEAL2–4, SHOP3, COMM3–6, PROFILE2, ING2, SAVED2, ACCOUNT2, RECIPE4, COOK2(+HOTFIX1), NOTIF1/2, AI1A/B, ANALYTICS1, SHOP4-MIG1 and the MODERATOR-OPS/ING/SUB series are ancestors of `main` (VERIFIED, `git merge-base --is-ancestor`). Exceptions: NOTIF3 (not on main), one M25C SHA (ledger itself calls it patch-equivalent), old UI-FINAL1 ref (superseded by `a915c6e`). "On main" does not mean reviewed/tested/released; the 2026-10-14 `H`/`U`/`NR` evidence columns still apply.

## 2. Ledger

Main HEAD at time of writing is the push of 2026-10-19 (`3d7355b`) plus this document's commit.

### A. On `main` (source) — carried forward, gates unchanged
| Milestone | Contract | Evidence this session | Open gates |
|---|---|---|---|
| M1–M3, M15A, M19, M20, M21–M24D, M27 | per 10-14 ledger (history/PRs) | SHAs on main VERIFIED | M19 RBAC proof→SEC2; M20 DB gate; M22/M23 → PROD-DB-ALIGN1; physical NR |
| P1, P2, P3, DISC4–6, HOME2, MEAL2–4, SHOP3, SAVED2, PROFILE2, ING2, ACCOUNT2, RECIPE4, COOK2(+HOTFIX1), NOTIF1/2(+HOTFIX1), COMM3–6, AI1A/B | `docs/milestones/*` on main | SHAs on main VERIFIED; full mobile suite 1836/1836 and API 2230/2244 pass on `main` | device/native, runtime QA → QA-RUNTIME1; MEAL4 release held |
| MODERATOR-OPS-* , RECIPE-UNIT1, ING-ALIAS-*, ING-CATALOG-UX1, SUB-DUPLICATE-UX1, M27 mod | on main | SHAs VERIFIED | catalog QA; CO mapping |
| ANALYTICS1 | on main | SHA VERIFIED; admin tests 278/278 | release held; physical index/data-quality NR |
| SHOP4-MIG1 | on main | SHA VERIFIED | **production backfill NR** (write quiescence, postcheck) |
| SHOP4 completed-delete | `MOBILE-SHOP4-shopping-completed-delete.md` | on main `da6ed2a`; API 103/0/1skip, mobile 91/91 run; independent PASS | live-Mongo OCC NR; swipe contrast + ambiguous check/uncheck reconcile (review minors #1/#2); device NR |
| SHOP5, RANK1 | on main | merged by another actor 01:09–01:11; covered by the full-suite run only | production nutrition/index migration; device NR; not independently re-reviewed by me |
| Cooking API slices 1–2 | `COOKING-BACKEND-*` | on main `2b8ec55`,`62c1f26`; checkpoint commits | live Mongo/runtime NR |
| ANALYTICS-VIZ1 | frozen in `ANALYTICS-VIZ1-…md` | on main `57b548c` via `41fea05`; API 21/21, admin 22/22; independent PASS | physical Mongo plan/index, browser a11y, partial-day marker + pie legend minors |
| AI2 API (history + generation) | `MOBILE-AI2-private-assistant-history.md` FROZEN | on main via `71c4c5c`; 97 pass/2 live-Mongo skip; independent PASS | isolated Mongo/index/TTL, provider billing/privacy, deploy |
| UI-FINAL1 (4 contracts), cooking selection + cook mode, AI2 mobile | frozen docs on main | on main via `a915c6e`; two independent PASS; full mobile 1836/1836 | device/native, owner visual acceptance, legal notices, `expo-system-ui` install (`npm ci`) |

### B. In dedicated worktrees / V1, not on `main`
| Milestone | Owner worktree · live Git | Status | Evidence | Remaining | Needed for completion? |
|---|---|---|---|---|---|
| REG-CONSENT1A | `wecooked-reg-consent1` · `feat/reg-consent1` @`62a47fb`; **merged to `main` as `ce81f6e` (2026-10-19)**; 1 extra non-allowlisted doc left untracked | inert, unmounted backend foundation | frozen 9-path allowlist; 14/14 tests + syntax OK (run this session); fresh independent review PASS. Minors for 1B: `isValidObjectId` too loose for `accountUserId`; malformed `approvedDocuments` entry throws raw TypeError; reader accepts any `session`; majority write concern unasserted; most append-only hooks untested | policy bytes/publication, migration, transactional wiring (1B), replica-set test | yes (legal consent), but only 1A is inert-safe |
| REG-CONSENT1B | same contract §31; no freeze | pending | — | freeze contract; counsel-approved Terms/Privacy | yes |
| STAFF-FIREBASE1 | `wecooked-staff-firebase1-extraction-2026-10-15` detached @`4e283bc`, 11 dirty; same change is in V1 dirty tree | implemented, uncommitted | contract untracked; `staffFirebaseRetirement.test.js` untracked; no review recorded | review, tests, allowlist check, commit, merge | yes (retire legacy auth) |
| STAFF-UI-OVERVIEW1 | `wecooked-admin-overview-redesign` @`4e283bc`, 13 dirty | design + contract only (blocked) | none | freeze after VIZ1 (VIZ1 now merged); overlaps FIREBASE1 paths | optional |
| STAFF-AUDIT1 | `…-s0-implementation` (37 dirty), `…-s1…-s5-parallel` (51–67 dirty each, detached @`4e283bc`) | S0 WIP; S1 Option B subset contract frozen; **S3 blocked** by owner override; S4/S5 blocked on S3 | S1–S5 partial; reported 12/12 style focused tests per slice | S3 receipt-assertion correction, §22 policy approval, physical retest, accepted review; then S4, S5 | yes (staff audit) |
| NOTIF3 | `wecooked-notif3-source-checkpoint` `0e61954` clean; `…-mobile-notif3-slice1` `738c613` | source implemented, reviewed PASS (reported); pump disabled | 140 offline index/migration PASS (reported) | Gate B reviewers, Atlas role, 14 physical indexes + 10 Mongo scenarios, Expo/device | yes (notifications) — DB gated |
| Index completion | `wecooked-v1-index-completion` `0e61954`, 14 dirty | approved 14-path change, independent PASS (reported) | 140 PASS | integrate with NOTIF3 | yes, with NOTIF3 |
| MOBILE-SEC2 / R6 | see §1.1 | partially implemented, uncommitted, V1-based | see §1.1 | login enforcement, routes, key custody, Mongo QA, device | yes (2FA) |
| ANALYTICS-PRED1R | `wecooked-pred1r-sealed-evaluation` `0e61954`, 5 untracked | pure evaluator only | 21/21 + independent PASS (reported) | S1–S3 baseline, capture, privacy, API | **no** — optional, nothing user-visible authorized |
| Cooking moderator authoring | `wecooked-cooking-moderator-authoring` `cb897f4`, 8 dirty (~1000 uncommitted lines) | checkpoint + continuation, **no frozen admin-authoring contract** | commit patch-equals V1 `425d513`; no review | freeze contract, review, tests | yes if moderator authoring is in scope |
| COMM7 | none | contract blocked, unstarted | — | freeze ranking/moderation/blocking contract | owner decision |
| CO5, CO7, CO8, P7, R3, D1, D2 | none | deferred / unstarted / partial umbrellas | — | retain-or-cancel decision, contract | owner decision |
| M24A/B/F, M25B/C/D, M25 email verification | protected WIP `wecooked-notif1-wip-preserved` (33 dirty) | closure unproven | — | SEC2 triage | maybe |
| V1 dirty tree | `wecooked-v1` @`630f797`, 232 dirty (179 M, 2 D, 51 ??) | mixed STAFF-AUDIT1/NOTIF3/spice/Firebase/SEC2 work | — | preserve; extract per milestone | n/a |

### C. Separate release gates (none started)
QA-RUNTIME1 (controlled QA run), PROD-DB-ALIGN1 (approved DB runbook; SHOP4-MIG1 backfill, RANK1/NOTIF3/AI2 indexes), RELEASE1 (packet in `wecooked-notif1-wip-preserved`), Dev API/Atlas startup and mobile preview APK (unverified). Each needs physical devices, database access, provider access and explicit approval; none is closeable by code.

## 3. Ranked remaining work

**Can be completed and integrated today (no device/DB/provider/new approval):**
1. REG-CONSENT1A — inert foundation (in progress this run).
2. Fix the two recommended SHOP4 defects (ambiguous check/uncheck reconcile; swipe row contrast) inside the frozen allowlist, plus VIZ1 partial-day marker/pie legend and AI2 draft-wipe — small, testable, on files already allowlisted.
3. STAFF-FIREBASE1 — needs review + focused admin tests + allowlist check, then isolate from the V1 dirty copy. Feasible if review is clean.
4. Commit this ledger.

**Needs an unresolved product/owner decision:** COMM7, CO5/CO7/CO8/P7/R3/D1/D2 retain-or-cancel, REG-CONSENT1B (legal text), STAFF-AUDIT1 §22 policy, cooking moderator authoring contract, PRED1R scope.

**Needs devices, databases, providers or extra approval:** SEC2 completion and activation, NOTIF3 Gate B, SHOP4-MIG1 production backfill, all live-Mongo OCC/index/TTL proofs, AI2 provider/privacy, QA-RUNTIME1, PROD-DB-ALIGN1, RELEASE1.

**Dependency order:** STAFF-AUDIT1 S3→S4→S5 → PRED1R baseline; index completion + NOTIF3; SEC2 after NOTIF3/AI2 index prerequisites; QA-RUNTIME1 → PROD-DB-ALIGN1 → RELEASE1.
