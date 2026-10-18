# STAFF-FIREBASE1 - Staff Portal legacy Firebase Auth retirement

Status: **READY FOR REVIEW - Firebase-only extraction on verified main; see the extraction report at the end.**

The assessment and implementation reports below describe the original combined Phase A worktree. The final extraction report is the current candidate's scope and verification evidence; historical Phase A results are not candidate results.

Recorded 2026-10-15 (Asia/Singapore) against `feat/staff-admin-overview-redesign`, HEAD `4e283bc1b88077e3f467b92f2533652dbeccc643`, including the existing uncommitted Phase A implementation. This is a separate cleanup contract; it does not enlarge STAFF-UI-OVERVIEW1 Phase A. The owner's explicit Option A approval authorizes retirement of the two legacy-only operations and supersedes their preservation conditions solely within this cleanup. All other Phase A behavior remains protected.

## Owner approval and freeze - 2026-10-15

The owner explicitly selected **Option A: retire legacy Firebase-only Admin deletion and email change**, preserving backend-supported account operations, authentication, sessions, authorization and mobile FCM. No backend email-change migration, account deletion/deactivation replacement, new backend API or security change is approved.

Freeze preflight confirms the same HEAD, empty index and exact entry hashes recorded below. Existing Firebase consumers match the completed review: `App.jsx`, `auth.js`, `firebase.js`, and the password-success mirror callback in `staffAccountActions.js`; no additional Staff consumer or production path is required. The 11-path proposal below is accepted unchanged as the separate frozen cleanup allowlist. `shell.css` and the original Phase A milestone remain byte-for-byte protected. App and shell-test edits apply on top of the existing uncommitted Phase A implementation, limited to the explicitly retired account behavior. All other tracked files were hashed at entry for preservation checking.

## Focused assessment and reused audit - pre-retirement evidence

Reuse the completed SP1/SP2 account-authority audit and the Phase A account-action boundary review recorded in `STAFF-UI-OVERVIEW1-admin-overview-redesign.md`. Recheck only current Firebase imports, initialization, callbacks, and relevant backend account routes/services. Historical audit claims that no backend email-change/deactivation API exists are superseded by the current ACCOUNT2 source; those old claims must not justify removing functionality.

| Current surface | Current source evidence | Retirement implication |
| --- | --- | --- |
| Startup | `apps/admin/src/App.jsx:9-12` imports `firebase.js` and `auth.js`; `firebase.js:13-15` calls `initializeApp` and `getAuth` during module evaluation. | Missing Firebase config throws before the backend login UI renders. A best-effort login catch cannot catch this import failure. |
| Firebase observation and login/logout mirror | `App.jsx:272-279`, `349-381`; `auth.js:11-17`. Observer only determines legacy account availability. | Backend login/session/identity/role authority already lives elsewhere. Remove these only after resolving the live account consumers. |
| Admin deletion | `App.jsx:402-406`, `1206-1210`, `1481-1485`; `auth.js:29-33`. Available only to Admin with a matching Firebase/backend email; password reauthentication precedes Firebase `deleteUser`. | Deletes the Firebase identity only. It does not delete the Mongo account or revoke backend sessions. Removing this is still removal of an existing supported callback/conditional control. |
| Legacy email change | `App.jsx:425-427`, `1493-1509`, `1543-1561`, `1626-1657`; `auth.js:22-26`. Uses `verifyBeforeUpdateEmail`; form explains that backend sign-in email stays unchanged. | Existing functionality changes Firebase email only; backend email change would change the authoritative sign-in identity and needs explicit UX/behavior acceptance. |
| Name/password/reset | `staffApi.js`, `staffAccountActions.js`, `staffContracts.js`, `backendAuth.js`. Name and password/reset requests are REST; password success clears local credentials before best-effort Firebase sign-out. | Preserve request bodies, validation, identity refresh, session invalidation and fresh-login requirements. No account security downgrade. |

No Firestore data migration is proposed. Firebase hosting/rules/CLI configuration and mobile messaging are outside this cleanup.

## Existing backend capabilities and original decision gates

- `apps/api/src/modules/auth/auth.routes.js:145-164` already exposes request/cancel/verify email-change APIs. Request is `{ newEmail, currentPassword }`, cancel is `{}`, verify is `{ token }` (`auth.validation.js:117-127`). Current backend service checks password, address uniqueness and pending credentials; successful verification invalidates earlier sessions (`user.service.js:641-710`, `auth.service.js:732-778`).
- Staff `staffApi.js` has no email-change adapter and `App.jsx` has no email-change completion flow. `apps/api/src/config/env.js:168` defaults the verification destination to `wecooked://verify-email-change`. Do not silently repurpose the password-reset fragment or alter shared email-link configuration. The actual deployed verification URL/provider behavior was not inspected.
- `POST /auth/deactivate` exists (`auth.routes.js:165-170`) and requires `{ confirmation: "DEACTIVATE" }`. ACCOUNT2 defines reversible deactivation with later reactivation; it is not account deletion.
- Current user routes provide self read/profile/avatar and capability-gated user listing/status changes (`user.routes.js:33-73`). The only DELETE route there resets an avatar. Staff routes provide bootstrap/application/approval/rejection/demotion, not account deletion (`modules/moderator-applications/moderator-application.routes.js`). No backend Admin self-deletion replacement was found in these account routes. Administrative status updates also reject self-suspension (`user.service.js:291-293`).

The original assessment required these decisions before source retirement; both are now resolved by Option A:

1. **Admin deletion: RETIRE the Firebase-only control/callback.** Retain the backend Admin account. No deactivation or user-suspension substitution.
2. **Email change: RETIRE the Firebase-only operation.** Do not implement a Staff Portal cutover to backend email-change APIs or change email-link routing.

Retirement of these operations is explicitly approved, not inferred from the general direction to remove Firebase. Any new backend lifecycle or email-change flow remains a separate future contract.

## Separate exact-path contract

**FROZEN authorized write allowlist: exactly the following 11 paths.**

| Exact path | Permitted change |
| --- | --- |
| `apps/admin/src/App.jsx` | Remove legacy Firebase imports/observer/mirroring and the explicitly retired email/delete surfaces; update the directly affected help text. Preserve backend callbacks and Phase A shell behavior. |
| `apps/admin/src/auth.js` | Delete the now-unused Firebase account wrapper after all consumers are removed. |
| `apps/admin/src/firebase.js` | Delete the eager Firebase Auth initialization after all consumers are removed. |
| `apps/admin/src/staffAccountActions.js` | Remove best-effort Firebase cleanup after successful REST password change; preserve synchronous local credential clearing and failed-request behavior. |
| `apps/admin/.env.example` | Remove only Staff Firebase Auth configuration entries and their stale explanatory comments. |
| `apps/admin/package.json` | Remove the direct runtime `firebase` dependency if unused. Keep Firebase CLI/hosting integrations out of scope. |
| `package-lock.json` | Corresponding workspace/runtime dependency bookkeeping only; do not upgrade unrelated packages or remove Firebase CLI transitive dependencies indiscriminately. |
| `apps/admin/test/staffAccountActions.test.js` | Keep REST ordering/failure regressions; remove only retired mirror expectations. |
| `apps/admin/test/staffShell.test.js` | Amend only the separately approved retired deletion assertions; preserve all other Phase A assertions. |
| `apps/admin/test/staffFirebaseRetirement.test.js` | New focused no-config import/startup and retired-consumer regressions. |
| `docs/milestones/STAFF-FIREBASE1-legacy-auth-retirement.md` | Approved decisions, frozen scope and actual verification evidence. |

This contract is **FROZEN AND APPROVED FOR OPTION A IMPLEMENTATION**. Backend email migration or preserving deletion would require a revised exact-path contract; this cleanup does not authorize that extra work. No backend, mobile, shared contract, role policy, shell CSS, VIZ1, hosting/rules, notification or provider configuration changes are authorized. The original Phase A milestone remains unchanged. Stop on any new consumer, extra production path, security change or alteration to supported backend account behavior. No commits, pushes, merges, deployments, production database changes, reset, stash or clean.

## Required implementation verification scope

The chosen behavior and exact paths above are frozen. Required checks:

1. With process `VITE_FIREBASE_*` entries removed and Vite env-file loading disabled, evaluate the real App module and render/mount the real anonymous entry without a Firebase mock or synthetic key. Assert no Firebase initialization, auth observer, mirror sign-in/out or legacy account callback remains. Check the built module graph for the retired Auth imports; Firebase CLI transitives alone are not a runtime failure.
2. Run `staffFirebaseRetirement.test.js`, `staffAccountActions.test.js`, `staffContracts.test.js`, `staffOnboarding.test.js`, `staffErrorMessage.test.js`, `staffPortalAuthScreen.test.js`, `portalPolicy.test.js`, and `staffShell.test.js`. Preserve backend login payloads/identity, failed credential changes, success credential clearing, reset token handling, Moderator application/retry, role destinations and fail-closed permissions.
3. Run unchanged Phase A regressions `dashboard.test.js`, `analyticsOverview.test.js`, `managementLayout.test.js`, and `auditLogs.test.js`. Preserve all Phase A disclosure/focus/keyboard behavior and remaining account callbacks. Add operation-specific security tests only to a separately approved migration/API scope if that is chosen.
4. Build Admin with its actual Vite configuration and no Firebase variables. Review exact paths, `git diff --check`, unchanged protected file hashes, HEAD and empty index. A passing build alone does not prove startup.
5. Report browser acceptance separately: no-key startup, backend login/session restoration/logout/expiry, password/name/reset flows, both roles and Moderator operations, Phase A disclosure keyboard/focus, themes/responsiveness/zoom, and the approved account-operation behavior. Provider email delivery/verification and actual backend runtime checks are separate gates; do not claim them from mocks or bundling.

## Historical assessment verification - before retirement

| Check | Actual result |
| --- | --- |
| Four focused unchanged suites | **PASS, 24 tests:** direct Node execution of `staffAccountActions.test.js` (3), `staffContracts.test.js` (14), `staffOnboarding.test.js` (3), `portalPolicy.test.js` (4). These are local unit/contract tests, not live login/session evidence. |
| Test runner environment | Initial `node --test` attempt could not spawn the four file workers (`spawn EPERM`); direct per-file execution passed without editing tests. |
| Startup without Firebase variables | **FAIL reproduced:** Vite `ssrLoadModule('/src/App.jsx')` throws `auth/invalid-api-key`, with process Firebase variables removed and `envFile: false`. This is module evaluation evidence, not a browser mount. No dummy key used. |
| Admin production build | **PASS compilation only:** Vite 6.4.3 production build using the actual config via `configLoader: 'runner'`, `envFile: false`, and `build.write: false`; four Rollup outputs held in memory, no dist output written. Existing mixed static/dynamic `recipeApi.js` import warning. Does not establish Firebase retirement or successful startup. |
| Tooling recovery | An initial diagnostic launched from the workspace root could not resolve Vite; reran from `apps/admin`. Sandbox Vite transform hit `EPERM`; the same diagnostic/build ran with approved environment recovery. No dependency installation or toolchain edits. Temporary Vite cache confined to the OS temporary directory. |
| Browser, provider, backend runtime, full UI regressions | **NOT RUN.** Retirement is blocked; no source fix exists to accept. |

## Historical assessment preservation evidence

At assessment entry, tracked modifications were exactly `apps/admin/src/App.jsx`, `apps/admin/src/styles/shell.css`, `apps/admin/test/staffShell.test.js`; the existing Phase A milestone was untracked. All four are preserved byte-for-byte. Entry SHA-256:

| Path | SHA-256 |
| --- | --- |
| `apps/admin/src/App.jsx` | `1AF4AE32BF1FF55F91821BAE9A4A7ADC2FFB38DB69B71D342F9A1E54A26C7CD6` |
| `apps/admin/src/styles/shell.css` | `D24B84E7EE1F1B1A840B506FF091B84DC0B928C139BCFEBEE36CCBD6B803DF12` |
| `apps/admin/test/staffShell.test.js` | `F8B06FE6F449BF6FF8EB1AB83632A1E0B8B7ED86DC758968F68D1438873C0762` |
| `docs/milestones/STAFF-UI-OVERVIEW1-admin-overview-redesign.md` | `B886A9A36DD8FF9352761ABB785D5EC4F7CA3F38A71A37D74459F1B1AD543D6D` |

At the original assessment exit, these hashes matched, HEAD remained unchanged, the index remained empty, and this new untracked document was the sole added worktree change. `git diff --check` passed. That assessment made no source changes, resets, cleans, stashes, commits, pushes, merges, deployments or database changes. Mobile Firebase Cloud Messaging, push and unrelated Firebase integrations were not inspected or changed.

## Option A implementation and verification - 2026-10-15

**Implemented exactly within the frozen 11 paths listed above.** `src/auth.js` and `src/firebase.js` are deleted; `test/staffFirebaseRetirement.test.js` is new; all remaining allowlisted paths are updated. No other file was changed by this cleanup.

- Removed eager Firebase Auth initialization, the auth observer, login/logout mirroring, availability state/props and legacy email-change/Admin-deletion callbacks. Removed their form, disclosure row and confirmation modal, and corrected the directly affected help text.
- Backend login/logout, identity projection, name/password mutations, reset flow, token/session machinery and role permissions retain their existing implementations. Successful REST password change still clears local credentials synchronously and requires fresh sign-in; pending/failed requests retain credentials. Admin logout still opens its confirmation; Moderator still signs out directly.
- Preserved Phase A branding, navigation IDs/grouping, header/profile disclosure, responsive/theme styling and keyboard/focus handlers. Shell test changes are limited to retiring deletion expectations and retaining every supported account callback. No backend email-change adapter, deletion API or deactivation replacement was added.
- Ran existing npm 11.6.2 tooling: `npm uninstall firebase --workspace=apps/admin --package-lock-only --ignore-scripts --offline --no-audit --no-fund`. This removed only the Admin runtime dependency and its 164 nested Firebase lock entries. Structural comparison against the entry lock confirms no package additions, no unrelated package-entry changes, and only deletion of `dependencies.firebase` from the Admin workspace entry. Firebase CLI/hosting dependencies and every mobile package entry remain unchanged. Existing on-disk dependencies were not pruned or reinstalled.

### Required regression run

From `apps/admin`, with process `VITE_FIREBASE_*` entries removed:

```text
node --test --test-concurrency=1 test/staffFirebaseRetirement.test.js test/staffAccountActions.test.js test/staffContracts.test.js test/staffOnboarding.test.js test/staffErrorMessage.test.js test/staffPortalAuthScreen.test.js test/portalPolicy.test.js test/staffShell.test.js test/dashboard.test.js test/analyticsOverview.test.js test/managementLayout.test.js test/auditLogs.test.js
```

**PASS: 103 tests, 0 failures, 0 skipped; 47.014 seconds.** Node 24.12.0. Used the existing local toolchain with environment recovery for the previously established Windows spawn restriction; no dependency install, dummy Firebase key, test isolation override or production tooling change.

| File under `apps/admin/test/` | Passed |
| --- | --- |
| `staffFirebaseRetirement.test.js` | 5 |
| `staffAccountActions.test.js` | 4 |
| `staffContracts.test.js` | 14 |
| `staffOnboarding.test.js` | 3 |
| `staffErrorMessage.test.js` | 7 |
| `staffPortalAuthScreen.test.js` | 6 |
| `portalPolicy.test.js` | 4 |
| `staffShell.test.js` | 24 |
| `dashboard.test.js` | 12 |
| `analyticsOverview.test.js` | 3 |
| `managementLayout.test.js` | 4 |
| `auditLogs.test.js` | 17 |

The five new retirement tests import/render the actual App bootstrap without Firebase configuration; render the existing Settings and logout-confirmation views via test-only private exports; verify retired deletion cannot reappear through stale props; check manifest/lock/template/deleted modules; and inspect the actual production entry graph. The actual backend auth module is not mocked. No production export was added for tests.

### Production build and no-config startup

- **PASS:** Vite 6.4.3 production build using the actual `vite.config.js` via `configLoader: 'runner'`, `envFile: false`, and all process Firebase entries removed. The regression run builds in memory; the browser check separately writes production artifacts to an isolated OS temporary directory, without touching repository `dist` or source.
- **PASS:** production Rollup graph contains 1,641 modules and **zero** `firebase`, `@firebase`, or retired local auth/init modules. Main entry and backend auth remain in the graph. This checks module IDs, not an unreliable minified-text search.
- Written JS artifact: **449.90 kB**, gzip **123.09 kB**; CSS **67.00 kB**, gzip **10.44 kB**. Existing mixed static/dynamic `recipeApi.js` import warning remains. No bundling/config changes were made to address it.
- **PASS, actual headless browser startup:** served those production artifacts on localhost through Vite preview, opened Chrome with a fresh temporary profile, and verified the real App advanced from bootstrap to anonymous Sign In with email/password inputs. Firebase variables and env-file loading were absent; no saved session, auth mock or synthetic key. DOM contained neither the loading/crash state nor `auth/invalid-api-key`.
- Local evidence: `C:\Users\Clein\AppData\Local\Temp\wecooked-staff-firebase1-browser-1VYMJ1\startup-dom.html`; the same temporary parent contains build output and Chrome diagnostic stderr. Preview stopped after verification.

### Final scope and remaining gates

**PASS:** entry snapshot comparison finds exactly nine changed/deleted tracked paths, all allowlisted, plus the new retirement test and this updated cleanup document. All 748 other snapshotted files are byte-identical, including `apps/admin/src/styles/shell.css`, the existing Phase A milestone, backend/mobile source and unchanged regression files. App and shell-test incremental diffs against their uncommitted Phase A entry copies contain only the approved retirement changes. HEAD remains `4e283bc1b88077e3f467b92f2533652dbeccc643`; index is empty. The pre-existing Phase A CSS modification remains present and was not changed by this cleanup.

`git diff --check` and Node syntax checks for all three changed/new test files pass. No commits, pushes, merges, deployments, resets, stashes, cleans or database changes were performed. Mobile FCM, notifications, unrelated Firebase integrations and hosting/rules configuration remain untouched.

Browser evidence is limited to automated anonymous startup of the production bundle. Authenticated Admin/Moderator browser acceptance, real backend login/session restore/refresh/logout/expiry, name/password/reset requests and provider email delivery, and Phase A focus/layout/theme/responsive/zoom acceptance remain **NOT RUN**. Unit/rendered-handler and source-preservation evidence does not claim those runtime gates. No deployment or production-readiness verdict is implied.

**Verdict: READY FOR INDEPENDENT REVIEW.**

## Firebase-only extraction candidate - 2026-10-15

**READY FOR REVIEW.** The owner authorized extraction after successfully fetching live main and supplying `4e283bc1b88077e3f467b92f2533652dbeccc643`. Before creating the candidate, `refs/remotes/origin/main` was checked locally and matched that exact SHA. This run did not fetch, authenticate to GitHub, or change the remote-tracking ref. The approved independent review in the conversation found no CRITICAL/HIGH/MEDIUM source defects and identified the Phase A shared paths and mobile lockfile overlap.

Candidate: `C:\Users\Clein\OneDrive\Documents\Projects\wecooked-staff-firebase1-extraction-2026-10-15`, a new detached worktree at the verified SHA. It was clean before extraction. Existing implementation source: `wecooked-admin-overview-redesign`, which remains untouched.

### Extraction scope and conflict resolution

The owner's extraction instruction supersedes only the earlier requirement to layer this cleanup on uncommitted Phase A: this candidate retains the verified main shell. The same eleven-path contract above remains exhaustive. No Phase A shell, header, breadcrumb, disclosure, CSS or milestone changes were copied. Main's existing inline CSS, Admin navigation, Moderator workspace and ProfileMenu implementations were compared directly with HEAD and are unchanged. The existing six-test main shell suite retains every original assertion; its sole additional assertion checks absence of the retired deletion state/control. The 26-test Phase A shell suite was not copied.

App extraction selected only the approved Firebase hunks and separately removed the Firebase imports and the legacy deletion control from mixed hunks. No merge, conflict marker, backend email-change adapter, deletion/deactivation replacement, new API, permission change or unrelated UI change was introduced. The source-only account helper, its regression suite, Firebase retirement suite, manifest and env-template removals were reused from the reviewed WIP.

The shared lockfile was reconciled structurally against the verified baseline: delete only `packages['apps/admin'].dependencies.firebase` and the 164 removed keys under `apps/admin/node_modules/`. There are no added package entries, no other retained package-entry changes, and no changes to other top-level lock data. The resulting object matches the reviewed WIP lockfile. All mobile package entries, other workspaces, and the Firebase CLI dependency/transitives remain unchanged. Future integration with the separate mobile `expo-system-ui` lockfile delta must retain both approved deltas; that unmerged mobile work was not imported here.

Exactly these eleven candidate paths differ from HEAD:

```text
M  apps/admin/.env.example
M  apps/admin/package.json
M  apps/admin/src/App.jsx
D  apps/admin/src/auth.js
D  apps/admin/src/firebase.js
M  apps/admin/src/staffAccountActions.js
M  apps/admin/test/staffAccountActions.test.js
M  apps/admin/test/staffShell.test.js
?? apps/admin/test/staffFirebaseRetirement.test.js
?? docs/milestones/STAFF-FIREBASE1-legacy-auth-retirement.md
M  package-lock.json
```

### Actual candidate verification

All twelve required suites ran against this candidate: **85 passed, zero failed, zero skipped**. Counts differ from the combined-worktree review's 105 because this candidate retains main's six shell tests rather than Phase A's 26.

| File under `apps/admin/test/` | Passed |
| --- | --- |
| `staffFirebaseRetirement.test.js` | 5 |
| `staffAccountActions.test.js` | 4 |
| `staffContracts.test.js` | 14 |
| `staffOnboarding.test.js` | 3 |
| `staffErrorMessage.test.js` | 7 |
| `staffPortalAuthScreen.test.js` | 6 |
| `portalPolicy.test.js` | 4 |
| `staffShell.test.js` | 6 |
| `dashboard.test.js` | 12 |
| `analyticsOverview.test.js` | 3 |
| `managementLayout.test.js` | 4 |
| `auditLogs.test.js` | 17 |

Existing Node 24.12.0/Vite 6.4.3 dependencies were reused through ignored `node_modules` directory junctions to the source worktree; no package installation, pruning or package-manager operation ran. To avoid the established Windows child-process restriction, tests ran with environment recovery. Five suites and the retirement suite ran directly per file. The other six Vite-based suites ran per file with a Node module-load hook that changed only Vite setup in memory to use `configLoader: 'runner'`, `envFile: false`, and fresh OS-temporary caches. No assertion, auth implementation, source file or production configuration was substituted. Process `VITE_FIREBASE_*` variables were removed; no env files, credentials or synthetic Firebase key were used.

- **PASS:** actual App import/static bootstrap rendering without Firebase configuration; backend name/password forms and confirmed Admin logout; stale legacy props cannot restore deletion; manifest/template/module retirement checks.
- **PASS:** production build with the actual Vite config, both in memory in the regression and written to a fresh OS-temporary directory for browser verification. The 1,641-module production graph contains zero Firebase runtime or retired local auth/init modules and retains backendAuth. Existing mixed static/dynamic `recipeApi.js` import warning remains.
- **PASS:** the built candidate was served only on localhost and opened in headless Chrome with a fresh temporary profile. The real App advanced to anonymous Sign In with email/password inputs, without loading/crash/invalid-api-key state. The preview server closed after verification. Evidence: `C:\Users\Clein\AppData\Local\Temp\wecooked-firebase1-extraction-browser-0RcTeD\startup-dom.html`; its parent also contains build artifacts and browser diagnostics. No existing artifacts or profiles were cleaned.
- **PASS:** `git diff --check` and Node syntax checks for the account helper and three changed/new test files. Backend JWT/session machinery, apiClient, staff API/contracts, role policy, all CSS, Firebase hosting/CLI configuration, backend/mobile/shared source and every non-allowlisted tracked path remain unchanged from HEAD.
- **PASS:** preservation snapshot comparison across all 61 pre-existing worktrees: HEADs and tracked/untracked statuses are unchanged, and all 345 snapshotted dirty/untracked file hashes match. Snapshot: `C:\Users\Clein\AppData\Local\Temp\staff-firebase1-preservation-d76948b5-74ac-42be-8b0d-ed2987915de0.json`.

### Git state and remaining gates

Candidate HEAD and local `origin/main` remain `4e283bc1b88077e3f467b92f2533652dbeccc643`. The candidate is detached, the index is empty, and all candidate changes are unstaged/untracked within the eleven-path contract. No staging, commit, push, merge, reset, stash, existing-work cleanup, database operation, deployment or credential change occurred.

No extraction conflicts remain. STAFF-AUDIT1 and the current VIZ1 delta have no exact-path intersection with this cleanup. Existing Phase A still shares App.jsx and staffShell.test.js and must be integrated through its separately accepted incremental changes without restoring Firebase Auth. Other mobile work shares package-lock.json and requires structural reconciliation when separately integrated. No other worktree or untracked file was copied over or overwritten.

This is an extraction candidate, not a new independent review or release acceptance. Authenticated Admin/Moderator browser checks, real backend login/session restore/refresh/logout/expiry and account requests, provider email delivery, device FCM and deployment remain **NOT RUN**. Mobile FCM preservation is source/lockfile evidence, not physical push-delivery proof.

**Extraction verdict: READY FOR REVIEW.**
