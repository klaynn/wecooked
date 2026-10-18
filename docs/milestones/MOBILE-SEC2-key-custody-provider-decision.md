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
