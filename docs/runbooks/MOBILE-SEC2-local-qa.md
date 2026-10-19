# MOBILE-SEC2 Local QA Runbook

**Status:** Owner-approved 2026-10-18 procedure accompanying the frozen corrected MOBILE-SEC2 contract. Execution still requires the specific source/physical gate; this document claims no executed test or runtime result.
**Scope:** Future authorized local/isolated QA only. Do not point this procedure at the school-demo services, shared demo database, or production.

## Preconditions

- Contract-level owner policy approval and final independent verification are documented; implementation paths and tests are separately authorized and reconciled with the corrected live-worktree allowlist.
- Use an isolated Mongo replica-set database named for SEC2 QA (for example, `wecooked_sec2_qa`); assert the exact database name in test setup before any write. Never reuse demo fixtures or a developer's shared local database.
- Confirm transaction support, disposable data, separate test encryption/recovery keys, deterministic clock support, and a way to clear only the isolated test database.
- Keep `MFA_ENROLLMENT_ENABLED=false` outside the isolated test configuration. Do not modify running application services or shared API configuration for these tests.
- Do not run production migration, key rotation, service restart, deployment, or device distribution as part of local QA.

## Safe migration/index dry-run plan

1. Capture a read-only baseline of the isolated database’s index inventory and the existing required-index verifier behavior.
2. Run the future migration in dry-run mode only against the isolated database URI. Confirm it reports intended SEC2 indexes and performs no writes.
3. Review exact target database name, collection names, index uniqueness/TTL properties and compatibility with existing indexes.
4. Apply mode is a separate database-write gate requiring explicit operational authorization. After approval, apply only to the isolated SEC2 QA database, then inventory indexes and compare against the report.
5. Run startup verifier checks with SEC2 disabled and enabled after indexes exist. Demonstrate that NOTIF3 and school-demo API index expectations are unchanged. Do not restart the running demo service.

## API and persistence test matrix

Run only the exact authorized test paths for the implementation slice. Do not invoke the full workspace test suite unless its scope is separately approved.

### Login and challenge

- Unenrolled password and Google login preserve current response behavior.
- Enrolled password and Google primary proof return only a five-minute challenge; assert no Session row, access token or refresh token exists before valid MFA.
- TOTP and recovery proof each allow one full Session after transaction commit.
- Invalid primary proof remains generic and does not expose enrollment state.
- Unsupported/old Admin or Mobile protocol receives no credentials and fails closed.
- A challenge is rejected after expiry, purpose mismatch, user/factor-version mismatch, session-generation change, role/status change, password reset, or consumption.
- Five bad attempts consume the challenge; shared account/IP limits and 15-minute cooldown work across two API instances. Simulate shared-store outage and require fail-closed 503.

### TOTP, enrollment and replacement

- Validate six-digit SHA-1 TOTP at current step and ±1; reject outside window and malformed values.
- Confirmation records the accepted step. Reusing that step immediately after enrollment is rejected.
- Concurrent requests using the same challenge and same TOTP step result in at most one successful commit and one Session.
- Confirmation token is opaque, purpose-bound, one-time, five-minute expiring, five-attempt limited and generation/factor-version fenced.
- Replacement requires current factor proof; old factor works while replacement is pending. Commit activates the new factor and accepted confirmation step atomically; old factor fails after commit.
- Replacement initiation commits current-factor proof consumption and pending replacement creation together. Prove a known abort consumes neither and creates no pending state; concurrent initiation with the same TOTP step/recovery code permits exactly one commit.
- A committed initiation's proof remains consumed after pending replacement expiry or cancellation. Confirmation verifies the pending token/new factor and never consumes old-factor proof a second time.
- On uncertain initiation commit or lost provisioning response, return no retrievable pending secret and prohibit automatic replay. Wait for pending expiry, then require fresh full authentication and fresh current-factor proof for a new initiation. With no remaining usable proof, access stays denied.
- With `MFA_ENROLLMENT_ENABLED=false`, both enrollment and replacement initiation are denied, while existing enrolled-account MFA enforcement remains active.
- Failed or expired replacement leaves the old factor active. Password reset or generation change invalidates pending replacement.
- Recovery code consumption is atomic under concurrent requests; exactly one succeeds. Persisted values are verifiers only.
- Confirmation, regeneration and lost response behavior do not provide any retrieval endpoint. A fresh TOTP login permits explicit regeneration; old recovery codes are invalid after regeneration.

### Session and account lifecycle

- Factor activation, replacement, disablement and recovery regeneration advance ACCOUNT2 `sessionGeneration`; old Session records fail generation checks.
- Returned Session `securityGeneration` equals the committed User generation. No token is signed/returned before commit.
- Only after valid MFA proof may the transaction prepare request-local tentative refresh randomness and store its digest in an uncommitted Session. Abort discards that material; uncertainty returns no credentials or secret retrieval and requires a fresh login. Access JWT signing follows confirmed commit.
- Refresh rotation does not change `primaryAuthenticatedAt`; management operation after five minutes requires full login.
- Password reset preserves factor and recovery verifiers, advances generation, and invalidates pending challenges.
- Deactivated enrolled account requires primary proof plus MFA before atomic reactivation/session insert; unenrolled reactivation remains current behavior; suspended account remains denied.
- Concurrent role/status/generation change invalidates the challenge and cannot leave a session with stale authorization.

### Transaction and uncertainty tests

- Inject transaction abort before commit and verify no factor mutation/session/token response.
- Inject a known transient transaction error and verify driver retry preserves one-time semantics.
- Simulate unknown commit result: return no credentials/codes; do not replay confirmation or recovery mutation automatically.
- Retry challenge verification concurrently and after response loss; unique challenge-to-session index prevents duplicate Session rows.
- Verify committed enrollment with lost response leaves MFA active, session generation advanced, no recovery-code retrieval, and TOTP login followed by regeneration succeeds.
- Verify committed login with withheld response cannot recover the refresh credential and retry cannot create a duplicate challenge-bound Session.

### Encryption and observability

- AES-GCM decrypt succeeds only with correct key ID, nonce, tag and AAD; tampering, wrong key, missing key and AAD mismatch fail closed.
- Rotation tests use a new nonce, CAS factor version and preserve ability to read old ciphertext until verification. Test key backup/restore in isolated QA.
- Recovery verifiers include per-code salt, algorithm version and key version. Verify that TOTP encryption-key rotation cannot retire still-needed recovery-verifier keys; old codes remain verifiable until consumption or explicitly authorized regeneration/recovery action.
- Key/provider outage produces no password-only fallback.
- Inspect persisted documents and safe logs/events to confirm there are no plaintext TOTP secrets, codes, provisioning URIs, ID/access/refresh tokens, raw IP/email or request credential bodies.
- MFA event collection is separate from STAFF-AUDIT1; no app reader endpoint exists. Test reader role only after separately approved access setup. Validate proposed retention handling without deleting shared data.

## Mobile and Admin acceptance

### Mobile

- Challenge response routes to MFA screen and does not persist tokens before successful challenge.
- Enrollment response clears access/refresh credentials and AuthContext immediately after server commit, before recovery-code display.
- Recovery codes appear once in volatile UI state. Verify no AsyncStorage, SecureStore, navigation persistence, clipboard, analytics, logging or crash-report writes contain them.
- Explicit acknowledgment clears component references and routes to login. Dismissing or terminating before acknowledgment does not expose a retrieval path; TOTP login and regeneration recovers usability.
- Factor disablement/replacement/regeneration requires recent full login and current-factor proof; success routes to login because the old session is invalid.

### Admin

- In a separately authorized Staff Portal slice, validate the same challenge contract and no-token-before-MFA behavior.
- Test current supported Admin builds and a representative old client. Old client must fail closed for enrolled staff.
- Confirm role changes invalidate challenges and Staff Portal auth remains separate from STAFF-AUDIT1.
- Do not widen the existing mobile client allowlist as a substitute for Admin compatibility.

## Evidence and gates

Record source test command/output, isolated Mongo test evidence, device acceptance, provider/key evidence, and deployment evidence separately. A passing source test is not Mongo/runtime proof. Local QA is not provider, physical device, rollout, or production proof. Do not mark any gate passed unless it was executed in the corresponding environment and recorded by its owner.

The current contract/documentation work has not run tests, migration dry-run, Mongo operations, mobile device checks, Admin deployment checks, or runtime verification. Enrollment remains disabled until all contract and operations gates are independently approved and passed.
