# MOBILE-SEC2 — key custody provider decision (PROPOSED — NOT APPROVED)

Status: decision brief. It changes no contract, installs nothing, and authorizes no provider request. Date: 2026-10-19.

## What the code needs (verified in source)

`configureMfaKeyResolver(resolver)` in `apps/api/src/modules/auth/auth.service.js` is the only wiring point. It accepts exactly one resolver exposing eight functions: `isTokenKeyRetained`, `getTokenKey`, `getCurrentTokenKey`, `getEncryptionKey`, `getCurrentEncryptionKey`, `getRecoveryKey`, `getCurrentRecoveryKey`, `getCurrentRateKey`. These return raw key material that the API uses for AES-256-GCM encryption of TOTP secrets, the recovery-code verifier pepper, challenge-token keys and rate-limit keys, each addressed by a versioned `keyId`. No caller of `configureMfaKeyResolver` exists; `server.js` refuses to start when `MFA_ENROLLMENT_ENABLED=true` and no resolver is configured. Enrollment therefore cannot be enabled today, and an already-enrolled account could not log in without a resolver (fail-closed).

## What the frozen contract (section 9) requires of the provider

- Separate secrets for TOTP encryption, recovery-verifier pepper, challenge-token and rate keys; versioned key ids stored with every ciphertext/verifier.
- Project-scoped, least-privilege, per-environment access via a dedicated backend machine identity; no key material in source control or `.env` files.
- **Access audit** (who/what read which key, when), backup/recovery, and rotation drills. Rotation needs a separately approved resumable re-encryption job.
- A secret manager must not be assumed to provide KMS cryptographic operations; envelope encryption only if explicitly designed and reviewed.
- Any provider SDK/CLI/adapter path and dependency installation require an **exact-path contract amendment** first.
- Bitwarden Secrets Manager **Free** was selected only for planning and isolated development; production stays blocked while key-access audit is unsatisfied.

## Options

| Option | Key-access audit | Fits the 8-function resolver | Notes |
|---|---|---|---|
| Bitwarden Secrets Manager **Teams or Enterprise** | Plans page lists "Event and audit logs" as not included on Free and included on Teams/Enterprise (checked 2026-10-19 against bitwarden.com/help/secrets-manager-plans; the Enterprise tick is inferred from the table). Still to verify before relying on it: that machine-account secret *reads* appear in the event log and its retention/export. | Yes: secrets return bytes; cache in memory at startup, map `keyId` → secret name. | Smallest change: same vendor the owner already selected; machine accounts 3 (Free) / 20 (Teams) / 50 (Enterprise). Needs a paid org, plan upgrade, SDK dependency and an exact-path amendment. |
| **AWS KMS** (+ CloudTrail) | AWS documents that CloudTrail records KMS API calls including cryptographic operations (Decrypt, GenerateDataKey), successful and often denied. | Not directly: KMS does not release a key's bytes. Requires the *envelope design* the contract says must be explicitly designed and reviewed (data keys wrapped by KMS, unwrapped at startup, rotation by re-wrapping). | Strongest audit story; largest design and review cost; AWS account, IAM role, SDK dependency. |
| AWS Secrets Manager / GCP Secret Manager / Azure Key Vault | Each provider offers audit logging of secret access (CloudTrail / Cloud Audit Logs data-access / Key Vault diagnostics) — **not verified in this session**. | Yes (secrets are bytes). | Would replace the vendor choice; verify audit coverage and cost before proposing. |

## Recommendation (smallest compliant decision)

Upgrade the existing Bitwarden Secrets Manager choice to a plan that includes event logs (Teams), **after** confirming from Bitwarden documentation or a trial that machine-account secret reads are logged with usable retention. Then approve an exact-path amendment authorizing: a Bitwarden adapter module implementing the 8-function resolver, its tests (provider mocked), one SDK dependency, and a startup wiring call guarded by the existing enrollment gate. If Bitwarden's logs do not record machine reads, use AWS KMS envelope encryption instead (larger design).

## Exact credentials and access the owner must supply (never in the repo)

- Bitwarden: organization on the chosen plan; a Secrets Manager project per environment; a dedicated backend machine account with read-only access to that project; its access token supplied through the deployment secret store (not `.env` committed); the secret names/ids for current and retained encryption, recovery-pepper, token and rate keys; an event-log export/retention destination and a named reviewer.
- AWS alternative: AWS account, a KMS key per environment with key policy limited to the API role, CloudTrail data-event logging for KMS, and an access-log reviewer.

## What is not claimed

No resolver exists, no provider was contacted, and nothing here makes MFA production-ready. Isolated Mongo QA of rate limits and the device tests remain open.

## Verification update — 2026-10-19 (later) — still PROPOSED, nothing approved

Owner direction recorded: keep **Bitwarden Secrets Manager** as the intended provider; do not call key custody final until audit logging is verified; do not claim the resolver is complete until it is configured and tested against the real provider. Checked against Bitwarden's public documentation today (no account, token or provider request was made):

| Question | Finding | Source |
|---|---|---|
| Free plan limits | Up to 2 users, 3 projects, 3 machine accounts. **Event/audit logs: not included.** | bitwarden.com/help/secrets-manager-plans |
| Teams plan | Unlimited secrets/projects/users; up to 20 machine accounts; **event logs included**. Enterprise appears to include them (inferred from the table). | same |
| Does it log secret reads? | Yes. Event type **2100 "Accessed a secret"**; each machine account has an Event logs tab with timestamped records of actions taken with it. Retained indefinitely; 367 days viewable at a time; CSV export and Public API `/events`. | bitwarden.com/help/event-logs, /help/machine-accounts |
| Does the log name the machine account as the actor for a token-based read? | **Not stated in the documentation.** The per-machine-account tab implies it. **Must be confirmed in a Teams trial** by reading one secret with a machine-account token and finding the 2100 event. | — |
| Node SDK | `@bitwarden/sdk-napi` (access-token login, read secrets, scoped to the token). Described as **beta**; a community thread reports it failing for a user. Settings key casing (`api_url` vs `apiUrl`) is inconsistent between README and users. | npm / community.bitwarden.com |

**Conclusion.** Free is acceptable for isolated development only; it cannot satisfy section 9's access-audit requirement, so **production needs Teams (or above)**. SEC2 key custody is **not finalized**: the actor-attribution check and a real end-to-end read are still outstanding, and the SDK's beta status is a delivery risk.

**Smallest amendment proposed (owner approval required; not applied):**
- Add exactly `apps/api/src/modules/auth/mfa-key-resolver.bitwarden.js` and `apps/api/test/mfa-key-resolver.bitwarden.test.js`; wire it in `apps/api/src/server.js` only when `MFA_ROLLOUT_ENABLED` is true; add one dependency, `@bitwarden/sdk-napi`, to `apps/api/package.json` with the lockfile.
- Design kept minimal: at startup, log in once with the access token from the deployment secret store, read the named secrets once, hold them in memory only, and expose the existing eight resolver methods synchronously from that cache. No per-request provider call, no key material in logs or `.env`, startup fails closed if any secret is missing.
- Tests use a fake client only. A provider-backed run is a separate gate, performed by the owner against a Teams trial.
- `MFA_ENROLLMENT_ENABLED` stays false until the actor-attribution check and the provider-backed run pass.

**Fallback if the SDK proves unusable:** the same resolver interface can be backed by AWS KMS/Secrets Manager with CloudTrail (see the options table); only the adapter file changes.

## Implemented — 2026-10-19 (owner direction: "I just need a working SEC2 … remove over-engineering")

The owner directed a simple, working implementation. The SDK path above was **not** taken; no dependency was added. Instead:
- `apps/api/src/modules/auth/mfa-key-resolver.js` builds the eight-method resolver from **one environment secret, `MFA_KEYS`** (JSON: per-purpose `current` id plus base64 32-byte keys; older ids stay valid for rotation). It validates everything once at startup (shape, 32-byte keys, ids, uniqueness across purposes, not the JWT secret) and never logs key material.
- `apps/api/src/server.js` configures the resolver at startup when `MFA_KEYS` is set; the existing guard still refuses `MFA_ENROLLMENT_ENABLED=true` without it.
- With Bitwarden Secrets Manager, store the JSON as the secret `MFA_KEYS` and start the API with `bws run -- npm start`; the machine-account read of that secret is what Bitwarden's event log (type 2100, Teams plan) records. `.env.example` documents the generator one-liner.
- Tests: `mfa-key-resolver.test.js` (8) and an end-to-end enrollment + confirmation in `mfa-enrollment.test.js` using the real resolver.

**Verified:** the above tests pass offline. **Not verified / not claimed:** a run against a real Bitwarden organization; that a machine-account read is logged with that account as actor (Teams trial); isolated-Mongo rate-limit QA and the device flow. `MFA_ENROLLMENT_ENABLED` stays false until the owner has generated `MFA_KEYS`, set the flags and run the device check.
