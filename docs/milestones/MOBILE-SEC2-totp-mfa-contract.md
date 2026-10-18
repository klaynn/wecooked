# MOBILE-SEC2 TOTP MFA Contract

**Status:** FROZEN — corrected policy owner-approved 2026-10-18 after independent protocol review. The owner also explicitly approved exact three-document local integration. The existing completion mission authorizes isolated implementation within the frozen scope; protected source integration, database/provider operations and activation retain their separate gates.
**Date:** 2026-10-18 review candidate  
**Scope:** WeCooked V1 account-level TOTP multifactor authentication. Only the approved mission's isolated source/test authorization applies. No database operations, provider access, protected source integration, deployment or enrollment activation is granted by this contract freeze.

## 1. Authority and invariants

MOBILE-SEC2 adds optional account-level authenticator-app TOTP. Once an account has an active factor, the server requires it after primary authentication for every supported password or Google login, from Mobile or Admin clients. Client type and role do not weaken that rule. An account without an active factor keeps the existing login behavior.

The existing ACCOUNT2 `User.sessionGeneration` remains the session authority. A `Session` is valid only while its `securityGeneration` equals the current user generation and all existing session checks pass. MFA factor activation, replacement, disablement, recovery-code regeneration, password reset, and deactivation/reactivation transitions that already advance ACCOUNT2 generation must continue to invalidate prior sessions. MFA does not change the JWT/session authority model.

No authenticated session or access/refresh credential may be released for an enrolled account until valid MFA proof and confirmed commit of the proof/challenge/session transaction. After valid MFA proof, tentative refresh-token randomness may be prepared in request-local memory and only its digest persisted in an uncommitted Session, under the same transaction and generation fences. Sign the access JWT and return credentials only after confirmed commit. Abort discards tentative material; an uncertain commit returns no credentials, provides no retrieval of the lost refresh secret, and requires a fresh login. A pre-auth challenge grants no API access.

Staff Portal authentication is a separate client-compatibility concern, not a separate MFA policy or bypass. Shared Admin routes enforce account MFA. Staff Portal UI and protocol changes require a distinct, explicitly approved Staff Portal implementation scope. Do not silently expand the existing mobile client allowlist.

## 2. TOTP and factor lifecycle

- RFC 6238 compatible TOTP: HMAC-SHA-1, six decimal digits, 30-second period, accept current step ±1.
- Generate a fresh, unique 20-byte secret using the runtime CSPRNG for every enrollment and replacement; never reuse it across factors or accounts. Use Unix-time `T0=0` and a counter representation supporting values beyond 32 bits. These concrete provisioning choices follow [RFC 6238 sections 3, 4.2 and 5.1](https://www.rfc-editor.org/rfc/rfc6238.html); they remain part of this proposed contract until freeze.
- Every accepted step is strictly greater than the factor’s stored `lastAcceptedTotpStep`; accepted time steps can never be reused.
- A pending enrollment or replacement secret is encrypted before persistence. Confirmation proves possession, and the same transaction activates the factor, stores the confirmation step as `lastAcceptedTotpStep`, consumes the confirmation token, rotates recovery-code verifiers, advances `sessionGeneration`, invalidates outstanding pre-auth challenges, and writes security events.
- Enrollment confirmation tokens are opaque random values. Persist only a keyed digest/verifier. Bind each token to user, purpose (`totp-enroll` or `totp-replace`), factor version, observed `sessionGeneration`, expiry, and remaining-attempt state. A token is single-use, expires after 5 minutes, permits at most 5 verification attempts, and is invalid after a password reset, generation change, cancellation, or competing factor mutation. Expiry is checked by request logic; TTL cleanup is not authorization.
- Replacement requires recent full primary authentication and valid proof from the current active factor. Initiation atomically consumes that current proof and creates the generation/factor-version-fenced pending replacement. A known aborted initiation consumes neither proof nor pending state. Once initiation commits, the proof stays consumed even if the replacement later expires or is cancelled. The old factor remains active until confirmation commits. Confirmation verifies only the pending replacement token and new factor; it does not require or consume old-factor proof again. Confirmation atomically activates the new factor, records its accepted TOTP step, replaces recovery-code verifiers, advances ACCOUNT2 generation, invalidates prior sessions/challenges, consumes the token, and writes events. The old factor cannot authenticate after commit. Concurrent confirmation permits one commit only; losing requests cannot activate a second factor or advance generation again. A failed new-factor code increments the token attempt counter atomically; the fifth failed attempt consumes/exhausts the pending token while leaving the old factor active. A known transaction abort changes neither factor nor proof/attempt state and may be retried with the same token; an uncertain commit returns no codes or session and must not be automatically replayed. If initiation commit is uncertain or its response is lost, do not retrieve the pending secret: wait for its five-minute expiry, then perform fresh full authentication and initiate again with new current-factor proof. If the consumed proof was the final recovery code and no TOTP device or other code is usable, deny access until a separately approved recovery policy applies; do not bypass MFA. If confirmation outcome is uncertain, first try a fresh login with the pending new TOTP. If rejected, try the old active TOTP or another unconsumed old recovery code. After successful login, regenerate recovery codes if the response was lost. If neither factor nor a remaining recovery code is usable, deny access until a separately approved recovery policy applies; do not bypass MFA. The new factor confirmation step is stored and cannot be reused immediately.
- Disablement requires recent primary authentication (successful full login within the preceding 5 minutes) and current-factor proof. Refresh rotation never updates `primaryAuthenticatedAt`. Commit removes active and pending factor material and recovery verifiers, advances the ACCOUNT2 generation, consumes proof, invalidates challenges, and writes events. The client must log in again.
- Recovery-code regeneration requires recent primary authentication and current-factor proof. It invalidates every prior recovery verifier and all existing sessions by advancing generation; the response contains the new one-use codes exactly once. The client logs in again after acknowledging the codes.
- Generate 10 high-entropy recovery codes using a cryptographically secure random source. Store only non-reversible, keyed verifiers with per-code salt/version metadata; compare in constant time. Each code is consumed atomically once. Never provide a retrieval endpoint.
- No email-only lost-device factor reset or bypass is allowed under this contract. A user who lacks both factor and recovery codes is denied MFA login and follows only a separately approved recovery policy. Do not silently unenroll, downgrade to password-only, or reactivate by email.

## 3. Reauthentication and account lifecycle

“Recent primary authentication” means a successful full login (password or Google primary authentication plus required MFA for an enrolled account) no more than 5 minutes before the management operation. The server records `primaryAuthenticatedAt` only after full login success. Refresh-token rotation, token refresh, and client timestamps do not refresh this value. Enrollment start, replacement start, disablement, and recovery-code regeneration also require the active session’s generation to match the user.

Password reset does not remove MFA, regenerate recovery codes, or create a bypass. It preserves the active factor, advances ACCOUNT2 generation according to the existing password-reset contract, invalidates sessions and outstanding enrollment/login challenges, and requires a fresh full login. Password reset during a pending MFA operation fences that operation by generation.

Deactivated accounts cannot use primary proof alone to reactivate when MFA is enrolled. For an enrolled account, successful password or verified Google primary authentication creates a limited MFA challenge bound to the observed deactivation state and generation. Successful MFA, reactivation, generation advance, challenge consumption, and `Session` insertion commit atomically. Return tokens only after commit. A concurrent reactivation, deactivation, password reset, role/factor change, or generation change causes the stale challenge to fail and require a new login. Unenrolled account reactivation keeps current behavior. Suspended/blocked accounts remain denied. Deactivation retains the factor and recovery verifiers.

Google ID-token verification, issuer/audience/nonce checks, and existing identity/linking rules remain primary authentication. Google success is not the second factor. Enrolled accounts receive the same MFA gate after verified Google primary proof. Account linking or provider credential possession cannot enroll, replace, disable, or bypass MFA. Existing Google auth behavior for unenrolled accounts remains unchanged.

## 4. API contract

All routes below are proposed under the existing `/auth` API namespace. Exact router prefixes must be matched to live routing when implementation is separately authorized. JSON content type is required. Responses must not expose secret values except the one-time enrollment provisioning URI/secret and one-time recovery-code response described below. Do not return access/refresh credentials on pending challenges or factor-management responses.

### 4.1 Login

Existing primary login request bodies remain unchanged.

| Result | Response body |
|---|---|
| Unenrolled successful login | Existing response contract, unchanged. |
| Enrolled primary proof accepted | `202 { "mfaRequired": true, "challengeId": "<opaque>", "expiresAt": "<ISO-8601>" }`; no session or token. |
| MFA challenge accepted | Existing successful login response, issued only after commit. |
| Invalid primary credentials / unknown account | Existing generic failure; do not disclose enrollment state. |

Google identity verification occurs before challenge creation. The same response shape is used for Mobile and Admin. A client unable to complete the challenge must not receive a token.

### 4.2 Challenge verification

`POST /auth/mfa/challenges/verify`

Request:

```json
{ "challengeId": "<opaque>", "factor": "totp", "code": "123456" }
```

or

```json
{ "challengeId": "<opaque>", "factor": "recovery", "code": "<normalized-recovery-code>" }
```

Success returns the existing full login response, including session credentials, only after the proof/challenge/session transaction commits. The response may include `mfaAuthenticated: true` and `primaryAuthenticatedAt`; do not change existing response fields incompatibly. A challenge is bound to purpose `login`, user, account role snapshot, client family, factor version, observed generation, primary-auth method, and expiry.

### 4.3 Enrollment

`POST /auth/mfa/enrollment` requires a current authenticated session, recent full primary authentication, generation match, and `MFA_ENROLLMENT_ENABLED=true`.

Request:

```json
{}
```

Response:

```json
{
  "enrollmentId": "<opaque-one-time-token>",
  "expiresAt": "<ISO-8601>",
  "totp": {
    "secret": "<base32-secret>",
    "provisioningUri": "otpauth://totp/WeCooked:<account-label>?secret=<secret>&issuer=WeCooked&algorithm=SHA1&digits=6&period=30"
  }
}
```

The API returns the secret only at enrollment start. It is encrypted at rest as soon as persisted. Do not put it in URLs outside the response’s `otpauth` field, logs, analytics, crash reports, or audit events. Enrollment start creates pending state but does not activate MFA.

`POST /auth/mfa/enrollment/confirm`

Request:

```json
{ "enrollmentId": "<opaque-one-time-token>", "code": "123456" }
```

Success response:

```json
{
  "enabled": true,
  "factorVersion": 1,
  "sessionInvalidated": true,
  "recoveryCodes": ["<one-time-code-1>", "<one-time-code-2>", "... exactly 10 total ..."],
  "recoveryCodesDisplayRequired": true
}
```

This response contains no session or token. The factor becomes active and the current session becomes invalid at transaction commit. Mobile must clear local access/refresh credentials and authenticated context before presenting the code acknowledgment UI; that UI uses only volatile in-memory state and requires explicit “I’ve saved these codes” acknowledgment. Do not persist codes in AsyncStorage, SecureStore, navigation persistence, clipboard, analytics, logs, or crash reports. On acknowledge/dismiss, discard component references and route to login. If the response is lost or the process exits before display, there is no retrieval route: user signs in with TOTP, then regenerates codes through the dedicated endpoint. JS memory clearing cannot guarantee physical zeroization; ensure references are discarded and never persisted.

The client must inform the user before confirmation that codes appear once. If a response is lost, the factor remains enabled and the user can log in with TOTP to regenerate a fresh set.

### 4.4 Replacement

`POST /auth/mfa/replacement` requires active session generation match, recent full primary authentication, current-factor proof, and `MFA_ENROLLMENT_ENABLED=true`.

Request:

```json
{ "currentFactor": { "type": "totp", "code": "123456" } }
```

or

```json
{ "currentFactor": { "type": "recovery", "code": "<recovery-code>" } }
```

On successful initiation, return the same provisioning response shape as enrollment start, with replacementId instead of enrollmentId. The initiation transaction checks the authenticated session generation, recent full-auth timestamp, active factor version, pending-state absence, and current-factor proof. For TOTP proof, compare-and-set lastAcceptedTotpStep to the accepted step; for recovery proof, atomically remove exactly the matched verifier. In that same transaction create the encrypted pending secret and one-time purpose-bound replacement token. The old factor remains enabled. A confirmed transaction abort consumes neither proof nor creates pending state. Concurrent initiation attempts using the same TOTP step or recovery code allow at most one commit. Invalid current proof creates no pending replacement and is counted against the distributed account/IP controls.

After initiation commits, the current proof remains consumed even if the pending replacement expires. Expiry removes or invalidates pending state; it does not restore the old TOTP step or recovery verifier. To retry after expiry, complete a fresh full login and provide fresh current-factor proof. There is no endpoint to retrieve the pending secret.

POST /auth/mfa/replacement/confirm accepts:

```json
{ "replacementId": "<opaque-one-time-token>", "newCode": "123456" }
```

Successful confirmation commits the new active factor, stores the accepted confirmation step for replay prevention, consumes the pending token, advances sessionGeneration, invalidates prior sessions/challenges, replaces recovery-code verifiers, and writes events. It returns the one-time recovery-code response defined for enrollment, with no new session. For a known transaction abort, the old factor remains active and the request may be retried with the same unconsumed replacement token; invalid codes atomically increment attempts, with the fifth failure consuming the token. Concurrent confirmations race on the same pending token/factor-version CAS, so at most one can commit. On unknown commit outcome, return 503 MFA_COMMIT_UNKNOWN with no codes/session and do not replay automatically. The client retains the pending TOTP seed from initiation; it can make separate fresh login attempts with the old and new factors to determine which committed. If the new factor committed but its recovery-code response was lost, log in with its TOTP then regenerate codes.

### 4.5 Disablement and recovery-code regeneration

`DELETE /auth/mfa/factor` requires a current session, generation match, recent full primary authentication, and current factor proof.

Request:

```json
{ "currentFactor": { "type": "totp", "code": "123456" } }
```

or

```json
{ "currentFactor": { "type": "recovery", "code": "<recovery-code>" } }
```

Response: `200 { "enabled": false, "sessionInvalidated": true }`. No session is returned; the user must log in again. If a recovery code is used, its consumption and factor removal commit together.

`POST /auth/mfa/recovery-codes/regenerate` has the same session, generation, recency, and current-factor requirements. Request:

```json
{ "currentFactor": { "type": "totp", "code": "123456" } }
```

or recovery proof as above. Response:

```json
{
  "sessionInvalidated": true,
  "recoveryCodes": ["<one-time-code-1>", "... exactly 10 total ..."],
  "recoveryCodesDisplayRequired": true
}
```

The previous code set is invalidated in the same commit; no new session is issued. Use the same mobile volatile display and acknowledgment behavior as enrollment. A lost response requires a fresh full login/current-factor proof before retrying regeneration.

### 4.6 Error matrix

Errors use the existing API error envelope: `{ "error": { "code": "...", "message": "..." } }`. Messages must not reveal whether an account exists or has MFA. The implementation maps these codes into existing conventions without adding sensitive details.

| HTTP | Code | Meaning / client action |
|---:|---|---|
| 400 | `MFA_INVALID_REQUEST` | Malformed body or unsupported factor; no state mutation. |
| 401 | `AUTH_INVALID` | Generic primary authentication failure. |
| 401 | `MFA_INVALID_PROOF` | Invalid code; challenge attempt is atomically incremented. |
| 401 | `MFA_CHALLENGE_INVALID` | Unknown, consumed, wrong-purpose, stale-version, stale-generation, or expired challenge; restart login. |
| 401 | `MFA_FACTOR_REQUIRED` | MFA required but client did not submit a supported proof; restart with compatible client. |
| 401 | `MFA_RECOVERY_REQUIRED` | Generic denial when no usable proof exists; no email bypass. |
| 403 | `ACCOUNT_NOT_AUTHORIZED` | Suspended/blocked account or role policy denies login. |
| 403 | `MFA_RECENT_AUTH_REQUIRED` | Complete a fresh full login, then retry within five minutes. |
| 403 | `MFA_FACTOR_PROOF_REQUIRED` | Current factor proof absent/invalid for management action. |
| 409 | `MFA_ALREADY_ENABLED` | Enrollment attempted for enabled account; use replacement. |
| 409 | `MFA_NOT_ENABLED` | Factor operation requires active enrollment. |
| 409 | `MFA_STATE_CHANGED` | Generation/factor version/state CAS lost; log in again and restart. |
| 409 | `MFA_TOKEN_CONSUMED` | Enrollment/replacement token already used; start again if still eligible. |
| 410 | `MFA_CHALLENGE_EXPIRED` | Challenge/token expired; restart login or management flow. |
| 423 | `MFA_TEMPORARILY_LOCKED` | Account-scoped cooldown active; retry after `Retry-After`. Do not reveal factor status. |
| 429 | `MFA_RATE_LIMITED` | Account or IP limit reached; `Retry-After` provided. |
| 503 | `MFA_SECURITY_STORE_UNAVAILABLE` | Distributed store/transaction/key service unavailable; fail closed, no session/tokens. |
| 503 | `MFA_COMMIT_UNKNOWN` | Commit result uncertain; no tokens returned. Start a fresh login and do not replay a consumed management token. |
| 500 | `INTERNAL_ERROR` | Generic failure; log only safe correlation ID. |

## 5. State machines

### 5.1 Factor

```text
UNENROLLED --start enrollment--> PENDING_ENROLLMENT
PENDING_ENROLLMENT --valid one-time confirmation + commit--> ENABLED
PENDING_ENROLLMENT --cancel/expire/5 failures/generation change--> UNENROLLED
ENABLED --start replacement with current factor proof--> ENABLED + PENDING_REPLACEMENT
ENABLED + PENDING_REPLACEMENT --valid new TOTP + commit--> ENABLED(new version)
ENABLED + PENDING_REPLACEMENT --cancel/expire/failure/generation change--> ENABLED(old version)
ENABLED --disable with recent auth + current proof + commit--> DISABLED (no active factor)
ENABLED --regenerate with recent auth + current proof + commit--> ENABLED (new recovery set)
```

Activation, replacement, disablement, and recovery regeneration advance `sessionGeneration`, invalidate all existing sessions/challenges, and require new login. Replacement does not create an intermediate factor-free window.

### 5.2 Login challenge

```text
PRIMARY_AUTH_PENDING
  --valid password / verified Google and account enrolled--> MFA_PENDING
MFA_PENDING --valid TOTP or recovery + atomic commit--> CONSUMED + one Session
MFA_PENDING --invalid proof--> MFA_PENDING(attempts + 1)
MFA_PENDING --5 failures / expiry / generation or factor version change--> EXPIRED_OR_LOCKED
MFA_PENDING --role/status transition or competing consume--> INVALIDATED
```

Challenge lifetime is 5 minutes. Verification permits at most 5 attempts. A unique challenge-to-session key and atomic challenge state transition guarantee that concurrent requests cannot issue duplicate sessions.

### 5.3 Account lifecycle

```text
ACTIVE / UNENROLLED: existing password or Google full login behavior
ACTIVE / MFA ENABLED: primary proof -> MFA challenge -> full login
DEACTIVATED / UNENROLLED: existing reactivation path; preserve current behavior
DEACTIVATED / MFA ENABLED: primary proof -> MFA challenge -> atomic reactivation + generation advance + Session
SUSPENDED/BLOCKED: deny login regardless of factor proof
PASSWORD RESET: preserve MFA; advance generation; invalidate sessions and pending challenges
FACTOR MUTATION: advance generation; invalidate all Sessions; new full login required
```

## 6. Persistence and atomicity

### 6.1 User factor fields

Add optional nested account-level state to the existing user model; absence means unenrolled, with no backfill:

```text
mfa: {
  factorVersion: integer,
  state: "enabled",
  totp: {
    ciphertext: binary/base64,
    nonce: binary/base64,       // 12 bytes
    authTag: binary/base64,     // 16 bytes
    keyId: string,
    lastAcceptedTotpStep: integer
  },
  recoveryCodes: [{ verifier: string, salt: string, algorithmVersion: string, keyVersion: string, createdAt: date }],
  pending: {                   // enrollment or replacement only
    purpose: "totp-enroll" | "totp-replace",
    ciphertext: binary/base64,
    nonce: binary/base64,
    authTag: binary/base64,
    keyId: string,
    tokenDigest: string,
    expiresAt: date,
    attempts: integer,
    expectedGeneration: integer,
    expectedFactorVersion: integer,
    lastAcceptedTotpStep: integer|null
  }
}
```

Use AES-256-GCM with a 32-byte key outside Mongo/source, 12-byte unique nonce per encryption, 16-byte authentication tag, and key ID. Bind AAD to stable user ID, factor version, and field purpose. Never reuse a nonce with a key. Recovery verifiers use a dedicated keyed hash construction with a separately managed key and per-code salt; plaintext codes are returned once and never persisted.

### 6.2 Challenge, rate bucket and event collections

`MfaChallenge`: opaque challenge digest as unique `_id`; user ID; purpose; factor version; `expectedGeneration`; primary auth method; role/status snapshot; client family; expiry; attempts; state (`pending`, `consumed`, `failed`, `invalidated`); `consumedAt`; and safe timestamps. Never store primary passwords, Google ID tokens, TOTP/recovery codes, or access/refresh tokens.

`MfaRateLimitBucket`: deterministic keyed hash `_id` of limit scope/window (account or normalized IP); atomic count/window start/expiry. Do not persist raw email or IP. Update with a single atomic conditional increment so concurrent API instances share the limit.

`MfaSecurityEvent`: user ID, event type, timestamp, outcome, factor version, safe request correlation ID, and pseudonymous client/IP bucket identifier where needed. Events must not contain secrets, codes, provisioning URIs, ciphertext, raw IP/email, Google tokens, or credentials.

### 6.3 Indexes and migration

Proposed indexes, names to be finalized against existing naming conventions during implementation:

- `MfaChallenge`: unique `_id` (challenge digest); TTL index on `expiresAt` for cleanup only.
- `Session`: unique sparse index on `mfaChallengeId`, ensuring at most one issued session per login challenge.
- `MfaRateLimitBucket`: TTL index on `expiresAt`; keyed `_id` ensures one bucket per scope/window.
- `MfaSecurityEvent`: `{ userId: 1, createdAt: -1, _id: -1 }` for authorized reader pagination. Do not add TTL until the retention and deletion process is approved and tested.
- User factor state remains inside User; no unique or backfill index is required.

Use an additive, separately approved index migration with read-only dry-run/report mode and idempotent apply mode. Run only against an isolated SEC2 QA replica-set database after an explicit database-name guard. Never target the school-demo database, shared demo API database, or production as part of this contract phase. Startup index verification is additive and must not change existing API or NOTIF3 index expectations. SEC2 indexes are required only when the SEC2 rollout gate is enabled after migration. Verify absent/partial indexes and rollback behavior before enabling enrollment.

### 6.4 Transaction and compare-and-set rules

Mongo deployment must support multi-document transactions. If it does not, MFA challenge/session issuance and factor mutation remain disabled; do not approximate with non-atomic writes.

For successful login verification, one transaction must:

1. CAS challenge `pending`, unexpired, under attempt ceiling, correct purpose, factor version and expected generation.
2. CAS `User.sessionGeneration`, account state, factor version, and role/status snapshot to observed values.
3. For TOTP, require submitted step `> lastAcceptedTotpStep` and CAS the stored step to submitted step. For recovery, atomically remove exactly the matching verifier and require one removal.
4. For deactivated enrolled users, atomically reactivate only the observed eligible state and advance generation under the account lifecycle policy.
5. Mark challenge consumed and insert one Session with `securityGeneration` equal to the committed generation and `mfaChallengeId` unique.
6. Insert security event(s).

After valid MFA proof, prepare tentative refresh-token randomness in request-local memory and persist only its digest in the uncommitted Session alongside challenge/proof consumption and generation fences. This grants no authentication before commit. Sign access JWTs and return access/refresh credentials only after confirmed commit. Abort discards tentative material; uncertain commit returns no credentials, does not replay the mutation or retrieve the lost refresh secret, and requires a fresh login. Concurrent valid verifications race on challenge state, factor step/recovery verifier, and unique Session index; only one can commit. Losing requests receive `MFA_CHALLENGE_INVALID` or `MFA_STATE_CHANGED` and no token.

For invalid proof, transactionally increment challenge attempts and shared rate buckets; the fifth failed attempt consumes/exhausts the challenge. Do not let failed requests bypass counters through concurrent writes. Enrollment confirmation uses the same one-time token CAS and pending-factor step CAS; it records the accepted step at commit. Replacement initiation is a separate transaction: verify and consume current-factor proof in the same commit that creates pending replacement state. Replacement confirmation is a later transaction that verifies only the pending token and new factor; it never re-consumes old-factor proof. A failed/aborted initiation leaves both proof and pending state unchanged.

Transient errors may be retried only by the Mongo driver within the same transaction attempt and with the same request inputs: challenge ID for login verification, one-time token digest for confirmation, or current-factor accepted-step/recovery-verifier CAS for replacement initiation. A confirmed abort leaves transaction mutations unapplied. A request-level retry after confirmed abort is allowed only while its original challenge/token remains valid and unconsumed. For an uncertain commit, return 503 MFA_COMMIT_UNKNOWN and do not issue tokens or plaintext recovery codes or replay the mutation. Login challenge uniqueness prevents duplicate sessions. For uncertain factor-management commits, the committed state is authoritative if the commit succeeded; use the documented factor login and regeneration path after response loss. An ambiguous replacement initiation may have consumed current proof and created pending state whose secret was not received; do not expose a retrieval route, wait for pending expiry, then start again with fresh authentication and proof.

## 7. Rate limiting and operational dependencies

Use distributed, atomic Mongo-backed rate buckets across all API instances. The owner approved the following starting thresholds as part of the corrected policy on 2026-10-18; later changes require documented security review:

| Scope | Threshold | Action |
|---|---:|---|
| Challenge creation per account | 10 / 15 minutes | 15-minute temporary account cooldown |
| Challenge creation per IP bucket | 30 / 15 minutes | 15-minute IP cooldown |
| Factor verification per account | 20 / 15 minutes | 15-minute temporary account cooldown |
| Factor verification per IP bucket | 60 / 15 minutes | 15-minute IP cooldown |
| Any individual challenge | 5 failed proofs | Consume/exhaust challenge |
| Enrollment/replacement confirmation token | 5 failed proofs | Consume/expire pending token |

Use privacy-preserving keyed identifiers, atomic conditional updates, and consistent UTC windows. Fail closed with HTTP 503 if the shared database, rate store, transaction support, or required crypto key service is unavailable. No process-local fallback. Return generic errors that do not disclose account enrollment. Do not permanently lock accounts; no email-only unlock.

## 8. Admin, Mobile and rollout compatibility

Admin and Mobile use shared backend login routes, so backend MFA enforcement is common. Existing unenrolled clients continue unchanged. Existing Mobile and Admin clients may assume successful primary login always returns a session. They must be updated and acceptance-tested to handle `202 mfaRequired`, submit the challenge, and persist credentials only after challenge success.

The Admin challenge-response protocol and deployed-client compatibility are a release blocker. Old Admin clients fail closed for enrolled staff. Do not enable enrollment for staff or accounts that can enter through Admin until the compatible Admin build, supported-client inventory, and rollout plan are approved. Mixed-client role changes do not remove MFA: challenge binding includes observed role/status and generation; a role change invalidates it and requires login. Role authorization is re-evaluated before Session insertion and on normal authenticated requests.

`MFA_ENROLLMENT_ENABLED` defaults false and gates only new enrollment/replacement entry. It never gates MFA enforcement for already-enrolled accounts. Enrollment must remain off until all API instances understand challenge responses and enforce existing factors; Mobile and Admin compatible-client rollout gates are met; additive indexes are applied/verified; rate limiting and key management are operational; and rollback is reviewed. Drain old API instances before any enrollment. Rollback may turn off new enrollment but must not disable MFA enforcement or deploy code that ignores stored factors. Existing enrolled users cannot be safely downgraded as rollback.

No new package dependency is proposed; use supported runtime cryptography and existing Mongoose/Mongo transaction facilities. If implementation requires a dependency, stop for explicit allowlist amendment; manifests and lockfiles are outside this contract documentation change.

## 9. Encryption key operations

The owner selected Bitwarden Secrets Manager Free for implementation planning and isolated development on 2026-10-18. Operations owner: WeCooked Project Owner / Backend Security Lead. Use project-scoped access, a dedicated backend machine account, versioned encryption-key identifiers and a separately protected recovery-verifier pepper. No real secret provisioning, provider request or production activation is authorized by that selection. Provision separate encryption and recovery-verifier keys through the approved secret manager; inject only key IDs and authorized runtime access, never source-control key material or `.env` secret values. Use envelope encryption only if explicitly designed and reviewed; a secret manager must not be assumed to provide KMS cryptographic operations. Enforce least privilege, environment separation, access audit, backup/recovery, and rotation drills.

Before production activation, independent review must verify the selected Free plan's limits and the actual least-privilege, rotation, backup and incident controls. The plan's published feature comparison excludes event/audit logs; key-access audit therefore remains an unsatisfied production gate until a contract-compliant, independently reviewed solution is approved. Keep production blocked rather than weaken the contract. Provider-specific SDK/CLI/adapter paths and any dependency installation require an exact-path amendment before implementation; none is implicitly added to the current allowlist. Source: [Bitwarden Secrets Manager plans](https://bitwarden.com/help/secrets-manager-plans/).

Store `keyId` with every encrypted factor. New writes use the current active key; reads may decrypt with explicitly retained previous keys during rotation. Rotation requires a separately approved, resumable re-encryption job: decrypt/verify then re-encrypt with fresh nonce and new key, CAS factor version/material, emit safe event, and verify counts before retiring old key. Keep key backups separate from Mongo backups and test restore in isolated QA. Losing a key makes affected factors unverifiable; fail closed and do not offer password/email fallback. Recovery requires separately approved identity-proofing and factor reset policy. Never destroy the old key until all ciphertext is verified under the new key and backup restore is proven.

Recovery-verifier key rotation is a separate lifecycle. Store each code's salt, algorithm version and verifier-key version. The plaintext code cannot be retrieved or rehashed in a batch rotation. Retain required old verifier-key versions while their codes remain valid; retire them only after associated codes are consumed, explicitly regenerated after full authentication/current-factor proof, or covered by a separately approved recovery action. Completing TOTP ciphertext re-encryption does not authorize retiring recovery-verifier keys.

## 10. Security events and reader separation

Record safe events for enrollment start/confirm/failure, replacement start/confirm/failure, factor disable, recovery-code regeneration/consumption, login challenge issue/success/failure/expiry/rate limit, key-decryption failure, generation/factor CAS loss, and account reactivation through MFA. Never record codes, secret, URI, ciphertext, tokens, raw IP/email, or authentication payloads.

`MfaSecurityEvent` is distinct from the protected STAFF-AUDIT1 work and must not modify its schema, writer, reader, retention, or access policy. The October 18 owner decision retains these records for 365 days in WeCooked's restricted operational records. No app-facing reader endpoint is defined. A separately authorized, read-only SecOps database principal may query paginated events by user/time/event; database access itself must be externally audited. Reader ownership, access review, export controls and retention-deletion implementation remain deployment gates. Application MFA event retention does not satisfy secret-manager key-access auditing.

## 11. Threat model and mandatory verification

Threats include stolen/reused passwords or Google credentials, replayed TOTP, concurrent challenge races, recovery-code theft/replay, brute force, distributed request floods, old clients attempting downgrade, session fixation, stale challenge after password/role/status/factor changes, transaction ambiguity, key compromise/loss, logs/backups exposing secrets, and accidental coupling to Admin/Staff Portal or NOTIF3 behavior.

Before enrollment can be enabled, source-level tests and isolated Mongo replica-set tests must prove at minimum:

- No Session/JWT/refresh credential before MFA success for password and Google flows; unenrolled behavior remains compatible.
- Enrolled Mobile and Admin flows both enforce MFA; unsupported/old clients fail closed; no mobile allowlist expansion is implicit.
- TOTP window acceptance, invalid digits, boundaries, accepted-step persistence at enrollment/replacement, replay rejection, and concurrent same-step CAS.
- Enrollment/replacement token purpose, one-time use, expiry, attempt cap, generation/factor fencing, lost response and competing mutations.
- Atomic recovery-code one-use under concurrent requests; exactly 10 codes returned once; only verifiers persisted; regeneration invalidates old set.
- Concurrent challenge verification produces at most one Session; unique index plus transaction behavior verified.
- Transaction abort/retry, definite transient error, unknown commit, process crash and retry outcomes do not duplicate sessions or expose codes/tokens.
- Password reset, refresh rotation, role changes, deactivation/reactivation and factor changes fence stale operations; refresh never changes `primaryAuthenticatedAt`.
- Deactivated enrolled users reactivate only after MFA; suspended users never do.
- Shared account/IP limits across multiple API instances and fail-closed store unavailability; cooldown and generic errors.
- AES-GCM tamper, AAD mismatch, wrong/missing key, key rotation and isolated backup restore; no fallback on key loss.
- Security events omit secrets and raw identifiers; MFA reader is separate from STAFF-AUDIT1; retention process and authorization are tested.
- Startup index verifier is additive and does not break demo API or NOTIF3; migration dry-run is read-only and guards database name.
- Mobile clears prior credentials before one-time code display, does not persist or log plaintext, acknowledges, clears UI references, and routes to login. Admin challenge UI/protocol acceptance is tested.

Passing source tests does not prove local Mongo, provider, device, deployment, or production gates. See the operations and local QA runbooks.

## 12. Implementation path allowlists (future authorization required)

The paths below were checked against the live repository tree on 2026-10-17. Existing paths are labeled EXISTING; paths labeled NEW are proposed additions and were absent at verification. These lists are exact candidates for later authorization, not implementation authority. Do not add paths without an explicit scope amendment. Current dirty integration conflicts are listed after the slices and must be preserved.

### Slice A - API primitives, persistence and indexes

EXISTING source/config paths:
- apps/api/src/config/env.js
- apps/api/src/config/required-indexes.js [DIRTY - NOTIF3/index integration conflict]
- apps/api/src/server.js [DIRTY - shared startup integration conflict]
- apps/api/.env.example
- apps/api/src/modules/auth/auth.service.js
- apps/api/src/modules/users/user.model.js
- apps/api/src/modules/sessions/session.model.js

NEW source paths:
- apps/api/src/modules/auth/totp.js
- apps/api/src/modules/auth/mfa-encryption.js
- apps/api/src/modules/auth/recovery-code.js
- apps/api/src/modules/auth/mfa-challenge.model.js
- apps/api/src/modules/auth/mfa-challenge.repository.js
- apps/api/src/modules/auth/mfa-rate-limit.model.js
- apps/api/src/modules/auth/mfa-rate-limit.repository.js
- apps/api/src/modules/auth/mfa-security-event.model.js
- apps/api/src/modules/auth/mfa-security-event.repository.js
- apps/api/scripts/migrate-mfa-indexes.js

EXISTING test:
- apps/api/test/required-indexes.test.js

NEW tests:
- apps/api/test/mfa-totp.test.js
- apps/api/test/mfa-encryption.test.js
- apps/api/test/recovery-code.test.js
- apps/api/test/mfa-indexes.test.js
- apps/api/test/mfa-rate-limit.test.js
- apps/api/test/mfa-security-event.test.js

### Slice B - API factor lifecycle and session issuance

EXISTING source paths:
- apps/api/src/modules/auth/auth.routes.js
- apps/api/src/modules/auth/auth.controller.js
- apps/api/src/modules/auth/auth.validation.js
- apps/api/src/modules/auth/auth.service.js
- apps/api/src/modules/users/user.model.js
- apps/api/src/modules/users/user.repository.js
- apps/api/src/modules/users/user.service.js
- apps/api/src/modules/sessions/session.model.js
- apps/api/src/modules/sessions/session.repository.js
- apps/api/src/modules/sessions/session.service.js
- apps/api/src/middleware/authenticate.middleware.js

EXISTING tests:
- apps/api/test/auth-routes.test.js
- apps/api/test/auth-service.test.js
- apps/api/test/auth-validation.test.js
- apps/api/test/user-model.test.js
- apps/api/test/user-repository.test.js
- apps/api/test/user-service.test.js
- apps/api/test/session-model.test.js
- apps/api/test/session-repository.test.js
- apps/api/test/session-service.test.js

NEW tests:
- apps/api/test/mfa-enrollment.test.js
- apps/api/test/mfa-factor-management.test.js
- apps/api/test/mfa-session-atomicity.test.js
- apps/api/test/password-reset-mfa.test.js

### Slice C - password/Google pre-auth challenge and enforcement

EXISTING source paths:
- apps/api/src/modules/auth/auth.routes.js
- apps/api/src/modules/auth/auth.controller.js
- apps/api/src/modules/auth/auth.validation.js
- apps/api/src/modules/auth/auth.service.js
- apps/api/src/modules/auth/providers/google.provider.js
- apps/api/src/modules/auth/social-auth-challenge.model.js
- apps/api/src/modules/auth/social-auth-challenge.repository.js
- apps/api/src/modules/auth/social-auth-challenge.service.js
- apps/api/src/middleware/authenticate.middleware.js
- apps/api/src/middleware/rate-limiter.js

NEW source path:
- apps/api/src/middleware/mfa-rate-limit.middleware.js

EXISTING tests:
- apps/api/test/auth-routes.test.js
- apps/api/test/auth-service.test.js
- apps/api/test/google-provider.test.js
- apps/api/test/social-auth-challenge-model.test.js
- apps/api/test/social-auth-challenge-repository.test.js
- apps/api/test/social-auth-challenge-service.test.js

NEW tests:
- apps/api/test/mfa-login-challenge.test.js
- apps/api/test/mfa-google-login.test.js
- apps/api/test/mfa-challenge-concurrency.test.js

### Slice D - Admin compatibility (separate Staff Portal authorization)

EXISTING source paths:
- apps/admin/src/backendAuth.js
- apps/admin/src/StaffPortalScreens.jsx
- apps/admin/src/App.jsx [DIRTY - protected Staff Portal integration conflict]

EXISTING test:
- apps/admin/test/staffPortalAuthScreen.test.js

NEW test:
- apps/admin/test/staffMfaChallenge.test.js

This slice requires separate Staff Portal authorization and deployed-client compatibility approval. It must not change STAFF-AUDIT1 paths. apps/admin/src/staffAccountActions.js is also currently dirty and must be preserved.

### Slice E - Mobile compatibility and recovery-code acknowledgment

EXISTING source paths:
- apps/mobile/src/api/authService.js
- apps/mobile/src/api/tokenStore.js
- apps/mobile/src/context/AuthContext.js
- apps/mobile/src/auth/googleAuthFlow.js
- apps/mobile/src/navigation/RootNavigator.js
- apps/mobile/src/screens/LoginScreen.js
- apps/mobile/src/screens/RegisterScreen.js [DIRTY - protected Mobile UI conflict]
- apps/mobile/src/screens/SecurityScreen.js [DIRTY - protected Mobile UI conflict]

NEW source paths:
- apps/mobile/src/screens/MfaChallengeScreen.js
- apps/mobile/src/screens/MfaRecoveryCodesScreen.js

EXISTING tests:
- apps/mobile/__tests__/authServiceSessionEstablishment.test.js
- apps/mobile/__tests__/authServiceSocial.test.js
- apps/mobile/__tests__/googleAuthFlow.test.js
- apps/mobile/__tests__/authScreensStaticAudit.test.js [DIRTY - protected Mobile UI test conflict]
- apps/mobile/__tests__/securityStaticAudit.test.js
- apps/mobile/__tests__/resetPasswordAuthTransitionAudit.test.js
- apps/mobile/__tests__/navigationShellStaticAudit.test.js
- apps/mobile/__tests__/registerLegalInteraction.test.js

NEW tests:
- apps/mobile/__tests__/mfaLoginInteraction.test.js
- apps/mobile/__tests__/mfaEnrollmentInteraction.test.js
- apps/mobile/__tests__/mfaRecoveryAcknowledgment.test.js

### Slice F - Documentation and runbooks

EXISTING, created for MOBILE-SEC2 and currently untracked:
- docs/milestones/MOBILE-SEC2-totp-mfa-contract.md
- docs/runbooks/MOBILE-SEC2-operations.md
- docs/runbooks/MOBILE-SEC2-local-qa.md

### Protected integration conflicts (live status at verification)

The October 18 exact-path reconciliation verifies 87 unique prospective paths, with no EXISTING/NEW existence mismatch. The complete overlap with current dirty/untracked work is the 25 paths below. Preserve and reconcile each before its implementation slice. All other pre-existing work remains protected. Bind each future slice to current hashes and one exclusive writer; the accompanying external `MOBILE-SEC2-scope-reconciliation.json` records per-slice paths and hashes. The shared verifier now includes the separately approved NOTIF3/AI2 integration and must retain all 21 existing checks.

| Current status | Prospective MFA path |
| --- | --- |
| M | apps/api/src/config/env.js |
| M | apps/api/src/config/required-indexes.js |
| M | apps/api/src/server.js |
| M | apps/api/src/modules/auth/auth.service.js |
| M | apps/api/test/required-indexes.test.js |
| M | apps/api/src/modules/auth/auth.controller.js |
| M | apps/api/src/modules/users/user.repository.js |
| M | apps/api/src/modules/users/user.service.js |
| M | apps/api/src/modules/sessions/session.service.js |
| M | apps/api/test/auth-routes.test.js |
| M | apps/api/test/auth-service.test.js |
| M | apps/api/test/user-repository.test.js |
| M | apps/api/test/user-service.test.js |
| M | apps/api/test/session-service.test.js |
| M | apps/api/src/middleware/rate-limiter.js |
| M | apps/admin/src/App.jsx |
| M | apps/mobile/src/screens/RegisterScreen.js |
| M | apps/mobile/src/screens/SecurityScreen.js |
| M | apps/mobile/__tests__/authScreensStaticAudit.test.js |
| M | apps/mobile/__tests__/securityStaticAudit.test.js |
| M | apps/mobile/__tests__/navigationShellStaticAudit.test.js |
| M | apps/mobile/__tests__/registerLegalInteraction.test.js |
| ?? | docs/milestones/MOBILE-SEC2-totp-mfa-contract.md |
| ?? | docs/runbooks/MOBILE-SEC2-operations.md |
| ?? | docs/runbooks/MOBILE-SEC2-local-qa.md |

No package manifest or dependency lockfile is in scope. No new dependency is proposed. Changes to manifests, lockfiles, configuration, migrations, or any path not listed above require a separate exact-path amendment and approval.

## 13. Contract policy decisions and implementation/runtime gates

### Contract-level owner policy decisions (must be recorded before freeze)

1. Approved 2026-10-18: complete corrected MOBILE-SEC2 policy, including optional enrollment, mandatory enforcement after enrollment, TOTP/recovery behavior, rate limits, restricted operational reader policy and ACCOUNT2 generation invalidation.
2. The owner recorded 365-day MFA security-event retention in restricted operational records on October 18. Actual reader authorization, externally audited access and deletion enforcement remain deployment gates.
3. Approved 2026-10-18: fail-closed account recovery; no email-only MFA reset, bypass or deactivation reactivation.

### Deployment-time acceptance gates (do not imply contract approval)

1. Operations owner verifies the selected Bitwarden Secrets Manager Free candidate's actual access controls, key-access auditing, backup/restore, rotation and lost-key procedure. The selection covers isolated development/planning; production remains blocked pending independent review and satisfaction of all controls.
2. Staff Portal owner approves Admin challenge protocol, supported clients, fail-closed old-client behavior, rollout and enrollment eligibility.
3. Infrastructure owner confirms Mongo transaction support and shared atomic rate-limit capacity/fail-closed behavior.
4. Privacy/operations owners approve deployment-time reader access, external audit, retention enforcement, deletion, and export controls consistent with the owner-approved policy.
5. Release owner approves feature-flag sequencing, API fleet drain/compatibility, Mobile release minimum, rollback strategy and enrollment cohort.
6. QA owner approves isolated SEC2 replica-set database, fixtures, migration dry-run/apply gate, and evidence that demo API and NOTIF3 behavior is unchanged.

**Contract status: FROZEN — corrected policy approved 2026-10-18.** Independent review resolved all six substantive protocol findings. The owner explicitly approved the corrected policy and the exact three-document local integration. The mission's isolated source/test scope can proceed with exclusive path ownership; no protected source integration, database operation, provider access, deployment or enrollment activation is implied. Bitwarden Free is approved only for planning/isolated development; production key-access audit and all operational/client/runtime gates remain open.
