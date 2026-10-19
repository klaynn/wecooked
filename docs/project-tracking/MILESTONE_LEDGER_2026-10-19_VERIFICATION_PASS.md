# Milestone ledger — verification pass, 2026-10-19

Base: `main` @ `450217c` (+ `ab825b4` e2e test). Supersedes the status columns of `MILESTONE_RECONCILIATION_2026-10-19.md` where they disagree (that file predates S1/S2/SEC2 landing on `main`). Approves nothing, releases nothing.

**Labels.** `VERIFIED` = executed or checked live in this pass. `REPORTED` = from a prior handoff, not re-run. `NOT RUN` = not executed. `ON MAIN` is source only.

## 0. Tests actually run this pass

| Command (cwd) | Result |
|---|---|
| `node --test` (apps/api), no opt-in env | 2652 tests: **2634 pass, 0 fail, 18 skipped** (live-Mongo suites without opt-in) |
| `node --test` (apps/api) with 27181 replica set + test AUDIT keys + wire-fault opt-in | 2655 tests: **2640 pass, 0 fail, 15 skipped** (the 3 STAFF-AUDIT1 live suites ran) |
| `node --test test/staff-audit1-*.test.js`, same env, fresh DB, run twice | 8/8 pass both times (incl. new HTTP e2e, S1 transaction, 2 wire-fault) |
| e2e under `.env` dev keys with foreign rows present | pass (after scoping pagination to own actor) |
| e2e without opt-in / with Atlas-style URI | skips / fails hard (guard works) |
| `node --test` (apps/admin) | **359/359 pass** |
| `npm run build` (apps/admin) | success (chunk-size warning only). A build is not browser proof. |
| `npx jest` (apps/mobile) | **106 suites, 1939/1939 pass** |

Remaining 15 skips (each is a live-Mongo suite with its own opt-in, none enabled): AI2 history and generation (2), community bookmark and follow (2), NOTIF3 physical acceptance (1), index/migration/ranking/backfill suites (7), SHOP4, SHOP5 and SHOP4-MIG1 (3). Grouping is by test name from the spec reporter. Skips are not passes.

## 1. STAFF-AUDIT1

| Slice | Scope | Impl | Integration | Verification | Blocker / next |
|---|---|---|---|---|---|
| S0 foundation | schema, signed insert/read, cursor, keys | IMPLEMENTED | INTEGRATED (`41a8cfb` ancestor) | VERIFIED offline + HTTP e2e | — |
| S1 atomic admin/moderator audit | transaction runner, user + moderator-application mutations | IMPLEMENTED | INTEGRATED (`e9e111b`, `90c3221`) | VERIFIED on loopback replica set (transaction, domain-abort, indeterminate, 2 wire-fault lost-ack, HTTP e2e). Lost-ack beyond driver retry limit, failover, majority timeout: NOT RUN | release-gate faults, browser, alert delivery open |
| S2 auth/account/session | 25 events (below) | IMPLEMENTED | INTEGRATED (`566c6bf`, `6b0ef15`) | offline VERIFIED (in 2634) | **MFA audit gap — owner decision (§4)** |
| S3 catalog | recipe/ingredient/substitution producers | event names defined in schema only; **no producer in `main`** | NOT INTEGRATED | S3 suite 15/15 reported run in `wecooked-v1` dirty tree (REPORTED, not re-run) | Section 22 **unapproved**; needs spice-draft feature (not on main) contracted first, or S3 re-scoped; port conflicts 17 hunks |
| S4 community | post/comment producers | event names only; **no producer** | NOT INTEGRATED | none | blocked on S3 |
| S5 viewer/API contract | `auditLogApi.js`, `AuditLogsTab.jsx`, css, test | NOT STARTED against current API | — | see Admin finding | blocked on S3→S4 order; owns Admin fix |

**Events actually recorded on `main` (producer present):** `admin.user.status_changed`, `admin.staff.moderator_approved|application_rejected|moderator_demoted`; `auth.login.succeeded|failed`, `auth.social_login.succeeded|failed`; `account.registered|deactivated|reactivated|password_changed|password_reset_requested|password_reset|email_change_requested|completed|cancelled`; `session.created|rotated|revoked|all_revoked|refresh_rejected|cleanup_failed`; `security.audit_log.read`, `security.authorization.denied`. Not recorded: all `catalog.*`, `community.*`, and MFA-path logins.

**Admin Audit Logs tab — FINDING (VERIFIED by source, not browser).** `apps/admin/src/auditLogApi.js` validates the S0-era shape: exact record keys (no `integrityStatus`), only four `admin.*` event types, targetType `user|moderator_application`, and page-based pagination `{limit,page,total,totalPages}`. The API on `main` returns cursor pagination `{limit,hasMore,nextCursor}`, `integrityStatus`, and many more event types (the e2e test asserts this). Against the current API, `validateAuditLogResponse` throws "Invalid audit log response" on the first non-trivial page, so the tab will show an error, not records. Admin unit tests (359) pass because they test the old shape. This is S5 scope; I did not edit it. **Browser acceptance: NOT RUN** (no Playwright/Cypress in repo; no seeded admin credentials; and the predicted outcome is the failure above).

Overall: **STAFF-AUDIT1 is NOT accepted and NOT production-ready**: S3–S5 open, MFA decision open, Admin viewer incompatible, browser/failover/alert-delivery/key-custody gates open.

## 2. Other milestones

| Milestone | Status | Integration evidence | Verification | Blocker / next action |
|---|---|---|---|---|
| SEC2 (TOTP MFA) | IMPLEMENTED, INTEGRATED to `main` (`15b8238`, `d84cfab`, Admin `7fbe62e`, `88d6db4`; contract `953ac6f`) | the older worktree `…sec2-crypto-primitives` (52 dirty, base `0e61954`) is superseded/stale — do not merge | API mfa-* suites in the 2634 pass; mobile MFA suites in 1939 pass | `configureMfaKeyResolver` has no caller → enrollment impossible; provider/key custody undecided (brief `MOBILE-SEC2-key-custody-provider-decision.md`, unapproved); no isolated Mongo/rate QA, device QA. **MFA must stay off** |
| NOTIF3 | IMPLEMENTED, ON MAIN (`bd571ef`, `c7e2cd5`, `8699c5b`); delivery pump disabled | `notification-delivery.*` on main | offline in 2634; `notification-delivery-mongo` 3 skips NOT RUN | 14 physical indexes + Mongo scenarios, Atlas role, Expo/device; `wecooked-v1-index-completion` has 14 dirty paths (unreviewed here) |
| AI2 | IMPLEMENTED, ON MAIN (`b4ab3a8`, `4feb803` ancestors; `b33f59b`, `d2f411b`) | | offline pass; history/generation Mongo 2 skips | isolated Mongo/index/TTL, provider billing/privacy, device |
| PRED1R | evaluation-only engine ON MAIN (`199d340`) | worktree `…pred1r-sealed-evaluation` clean, not ancestor (equivalent content) | in 2634 | nothing user-visible authorized; needs accepted S1–S3 baseline |
| SHOP4 / SHOP5 / RANK1 | IMPLEMENTED, ON MAIN (merge `2100fb6`, `ddf6697`, `4b39838`) — the feature branches show "ahead" only by non-merged duplicates | | mobile 1939 pass; API offline pass; shopping/ranking Mongo suites NOT RUN | physical Mongo OCC/index, SHOP4-MIG1 prod backfill (gated), device |
| VIZ1 | IMPLEMENTED, ON MAIN (`57b548c` ancestor, `e1a3bdf`, `12420e5`, `714bd9a`) | | admin 359 pass | browser a11y, physical Mongo plan |
| STAFF-FIREBASE1 | IMPLEMENTED, ON MAIN (`4a05a70`) | | admin pass | worktree `…firebase1-extraction` (11 dirty) is stale duplicate; legacy Firebase data retire not verified |
| COMM7 | NOT STARTED | no worktree, no contract freeze | — | owner decision (ranking/moderation/blocking) |
| REG-CONSENT1A | IMPLEMENTED, INTEGRATED (`ce81f6e`), unmounted/inert | | in offline pass | 1B not frozen; counsel-approved legal text |
| Cooking backend slices 1–2 | ON MAIN (`62c1f26` ancestor) | | offline pass | live Mongo NR |
| Cooking moderator authoring | WIP, NOT INTEGRATED (`cb897f4`, 8 dirty, no frozen contract) | | none | contract freeze |
| Mobile UI-FINAL1 / COOK2 / MEAL4 etc. | ON MAIN | `afc89b8` ancestor | mobile 1939 pass | device/native QA NOT RUN |
| Mobile dev startup | **FIXED locally** (see §3) | no repo change | Metro up on :8080 | phone acceptance NOT RUN |
| Analytics1, registration/consent UI, M24/M25 protected WIP | per 10-19 reconciliation, unchanged | | | `wecooked-notif1-wip-preserved` remains protected |
| QA-RUNTIME1, PROD-DB-ALIGN1, RELEASE1 | NOT STARTED | no worktree | — | need devices, DB access, approvals. Order: QA-RUNTIME1 → PROD-DB-ALIGN1 → RELEASE1 |

Worktree facts: dedicated worktrees do **not** exist for COMM7, QA-RUNTIME1, PROD-DB-ALIGN1, RELEASE1. `wecooked-v1` holds 232 dirty paths, including the only copy of the S3 suite and the spice-draft feature; it is the single point of loss for S3 and must be preserved.

## 3. Mobile startup (root cause)

`apps/mobile/package.json` declares `expo-system-ui ~57.0.4`, the root `package-lock.json` pins `57.0.4`, and `app.json` lists the plugin. The package was simply **absent from `apps/mobile/node_modules`** (incomplete install; only it and three nested deps were missing, plus platform-optional binaries). `npm install` (workspace root, npm 11.6.2) added it; the lockfile gained one cosmetic `"peer": true` line, which was reverted. No repo file changed. `expo install --check` lists patch-level drift (e.g. expo-font 57.0.3 vs 57.0.4); left alone as unrelated. The API was reachable at `http://192.168.100.134:5000/api/v1/health` (200); the mobile `.env` points at the hosted Render API, so a LAN run needs `EXPO_PUBLIC_API_BASE_URL=http://192.168.100.134:5000` set at launch (done in-shell; `.env` untouched). `npx expo start --go --lan --port 8080 --max-workers 2` then ran and Metro answered on the LAN address. Device acceptance: NOT RUN.

## 4. Owner decisions outstanding

1. **MFA audit coverage — A or B** (`STAFF-AUDIT1-S2-mfa-audit-coverage-decision.md`). A: audit MFA-verified logins in the v2 stream (two allowlisted edits). B: accept split streams, S5 viewer will omit MFA logins. Not urgent while enrollment is impossible; blocks any claim of complete login audit.
2. **Section 22** (S3 integration vs release fault gates) approve/amend/reject, and **how S3 reaches `main`** (contract spice-draft first, or re-scope to catalog producers without it).
3. **SEC2 key-custody provider** (needed before any enrollment or production use).
4. Retain-or-cancel for COMM7, CO5/7/8, P7, R3, D1, D2; REG-CONSENT1B legal text.

## 5. Next dependency-safe action

Resolve decision 2: S3→S4→S5 is the critical path, S5 owns the Admin viewer that currently cannot read the live API, and PRED1R waits on it. Until then, no code change is dependency-safe in the audit stream. Meanwhile preserve `wecooked-v1` (S3 suite + spice-draft are uncommitted there).
