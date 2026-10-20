# STAFF-AUDIT1 S2 — MFA login audit coverage decision (PROPOSED — NOT APPROVED)

Status: decision brief; no contract change. Date: 2026-10-19. Independent review of `566c6bf` (S2) found the gap below; it is a contract gap, not a defect of the S2 source.

## The gap

`verifyMfaLoginChallenge` (apps/api/src/modules/auth/auth.service.js, session created via `insertMfaSession`) emits nothing to the STAFF-AUDIT1 v2 audit stream. Consequently, for an MFA-enrolled account:

- a successful password/Google login produces no `auth.login.succeeded` / `auth.social_login.succeeded` / `session.created` row (the primary step returns a 202 challenge and writes no session);
- reactivation through the MFA path produces no `account.reactivated` row;
- failed or expired MFA verifications produce no `auth.login.failed` row.

MFA keeps its own separate event log (`login_succeeded`, `login_failed`, `account_reactivated`, `recovery_consumed`) written in the same transaction as the session. The audit contract's section 5 catalog predates SEC2 and does not name MFA paths.

## Options

**A. Extend S2 to the MFA verify path (recommended once enrollment is planned).** In `verifyMfaLoginChallenge`, after the commit, emit the existing v2 events: `auth.login.succeeded` or `auth.social_login.succeeded` (by `primaryAuthMethod`), `session.created`, and `account.reactivated` when applicable; on a definitive 4xx proof failure emit `auth.login.failed` via the existing rate-limited, 200 ms-bounded anonymous-failure path. Reuse `recordV2`/`recordAnonymousAuthFailure`; no new event types, no new audit infrastructure. Audit failure must not change the MFA outcome. Consequences: login auditing becomes complete for enrolled accounts; adds one allowlisted-path edit (`auth.service.js`, `auth.controller.js`) and tests; must not log challenge ids, codes or recovery codes.

**B. Accept the split and document it.** v2 login coverage explicitly excludes MFA-enrolled accounts, whose events live in the MFA event log (365-day retention, restricted reader). Consequences: no code change; a security reviewer must correlate two streams; the S5 viewer will not show MFA logins.

## Implemented 2026-10-20: option A (owner direction "finish the remaining audit logs"; not a recorded §22 approval)

`verifyLoginChallenge` now emits, after the MFA transaction commits and best effort, `account.reactivated` (when applicable), `session.created` and `auth.login.succeeded` / `auth.social_login.succeeded` (by `primaryAuthMethod`). `verifyMfaChallenge` in `auth.controller.js` emits anonymous `auth.login.failed` only for `MFA_CHALLENGE_INVALID`, `MFA_CHALLENGE_EXPIRED` and `MFA_INVALID_PROOF`, via the existing rate-limited 200 ms path; quota and outage errors emit nothing. No new event types. Offline tests: `mfa-session-atomicity.test.js`, `mfa-login-challenge.test.js`; full API suite 2790 tests, 0 fail, 21 skipped. Physical Mongo not run; MFA enrollment is still impossible in production, so this is unexercised outside tests.

## Required owner decision (superseded by the above if A is confirmed)

Choose A or B. Until chosen, no claim of complete login audit coverage may be made. Enrollment is currently impossible (no key resolver), so no enrolled accounts exist and neither option is urgent for correctness today.
