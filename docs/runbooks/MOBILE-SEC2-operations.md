# MOBILE-SEC2 Operations Runbook

**Status:** Owner-approved 2026-10-18 corrected policy/runbook; operational execution and production activation remain separately gated.
**Scope:** Planning and gated operational readiness only. This document authorizes no key provisioning, database write, service restart, deployment, or MFA enablement.

## Operational ownership gates

The owner approved the corrected MFA policy, restricted event-reader policy and 365-day security-event retention on 2026-10-18. The provider selection permits isolated development/planning. Before real operational use or enrollment activation, record the applicable operational and release acceptance for:

1. Bitwarden Secrets Manager Free is the owner-selected planning/isolated-development candidate; operations owner is WeCooked Project Owner / Backend Security Lead. Independent verification of encryption/recovery-verifier key custody, plan limits and production controls remains required.
2. Mongo transaction-capable deployment and distributed rate-limit availability.
3. Staff Portal/Admin challenge-client compatibility and rollout.
4. Security-event reader authorization, external audit and retention.
5. Mobile minimum supported version and customer communication.
6. Isolated SEC2 QA database and migration execution.

If an owner or gate is missing, keep enrollment disabled.

## Key lifecycle

### Provisioning

- Use a managed KMS or secret manager selected by the operations owner. Maintain separate keys for TOTP AES-256-GCM encryption and keyed recovery-code verifiers; use separate keys per environment.
- For the selected Bitwarden candidate, use project-scoped access and a dedicated backend machine account. Keep versioned encryption-key identifiers and a separately protected recovery-verifier pepper. Do not provision real secrets or grant runtime access as part of documentation work.
- The Free plan's published comparison excludes event/audit logs. Production key-access auditing remains BLOCKED until a contract-compliant, independently reviewed solution is approved; application MFA event records cannot replace secret-manager access evidence. Verify project/machine-account limits, actual permissions, rotation, backup/restore and incident response before activation. See [Bitwarden's plan comparison](https://bitwarden.com/help/secrets-manager-plans/).
- Provision 256-bit key material through the managed service. The API receives an authorized key reference and narrowly scoped runtime access. Do not put key bytes in source, `.env.example`, logs, build artifacts, database, or operator shell history.
- Assign immutable key IDs. Store the key ID with each ciphertext/verifier. Audit administrative access through the provider.
- Keep encrypted key backup/recovery material separate from Mongo backups, with two-person access where the provider supports it. Test recovery only in isolated QA.

### Rotation

- A key rotation is a separately approved operational change with a reviewed implementation path and maintenance plan.
- New factor writes use the new active key. Existing key IDs remain decryptable until all affected records are re-encrypted and verified.
- Re-encryption must use fresh AES-GCM nonces and stable authenticated associated data; use CAS so concurrent factor changes are not overwritten. Make the process resumable and report counts without exposing secret values.
- Verify record counts, decryptability, factor-version consistency, audit events and backup restore before retiring an old key. Never retire the previous key solely because a job reported completion.
- Recovery-verifier key rotation is independent of TOTP encryption-key rotation. Codes are not retrievable and cannot be batch-rehashed. Preserve each verifier's salt, algorithm version and key version; retain required old verifier keys until associated codes are consumed/regenerated after approved proof, or a separately approved recovery action applies. A completed ciphertext re-encryption job does not authorize verifier-key retirement.

### Loss or provider outage

- Missing key/provider access is fail-closed: deny MFA verification and factor-management operations with a generic service-unavailable response. Do not fall back to password-only or email reset.
- If a key is permanently lost, affected TOTP factors cannot be verified. Preserve account security; use only a separately approved identity-proofing and recovery process. The current contract provides no email-only reset.
- Record a safe operational incident event without logging key material, ciphertext, TOTP values, provisioning URI, recovery codes or raw identity data.

## Mongo/index operational gates

- Require a Mongo deployment supporting multi-document transactions before enabling any MFA route that issues sessions or mutates factors.
- The migration must have a read-only dry-run/report mode and an idempotent apply mode. Before apply, verify the target database name is the isolated SEC2 QA database and verify it is not the school-demo, shared demo, or production database.
- Proposed indexes are listed in the contract. TTL indexes clean expired challenges and rate buckets only; expiry checks remain in request logic. Do not add event TTL until retention deletion is approved.
- Capture index inventory before/after in QA and prove indexes are additive. Startup verification must remain compatible with existing demo API and NOTIF3 requirements. SEC2 startup requirements are gated until indexes are applied and verified.
- Production migration, DB writes, service restarts and deployment require separate explicit authorization and an approved release plan.

## Distributed rate controls and outage behavior

Use atomic shared Mongo-backed counters for account/IP limits across API instances. Current proposed limits are:

| Control | Limit | Cooldown |
|---|---:|---:|
| Challenge creation/account | 10 per 15 min | 15 min |
| Challenge creation/IP | 30 per 15 min | 15 min |
| Factor verification/account | 20 per 15 min | 15 min |
| Factor verification/IP | 60 per 15 min | 15 min |
| Per challenge or confirmation token | 5 failed proofs | Challenge/token consumed |

Account cooldown must not permanently lock the account. IP/account identifiers are keyed digests; raw email and IP are not persisted in rate buckets. If Mongo/rate storage is unavailable or atomic update is uncertain, MFA routes fail closed with service unavailable. Do not deploy a process-local fallback.

## Audit events and access

The API writes security events to `MfaSecurityEvent`; it does not expose an app reader endpoint. This collection is separate from STAFF-AUDIT1. Application credentials should have insert permission only where feasible; no application update/delete/read path is included in this contract.

The October 18 owner decision retains MFA events for 365 days in WeCooked's restricted operational records. Owners must configure and verify reader access controls, externally audited reads, retention enforcement, deletion and export restrictions before production use. This application event policy does not satisfy secret-manager key-access auditing.

## Deployment and rollback gates

1. Keep `MFA_ENROLLMENT_ENABLED=false` by default.
2. Deploy compatible API code to every instance and verify no old instance can issue a session after primary proof for an enrolled account.
3. Apply and verify additive indexes in an approved environment.
4. Prove Mongo transactions, shared rate controls, encryption-key access, audit writes and fail-closed behavior.
5. Complete Mobile challenge and one-time code acknowledgment acceptance.
6. Complete separately approved Admin challenge compatibility and old-client rollout plan. Old Admin clients must fail closed; do not enroll staff before the gate is met.
7. Approve a limited enrollment cohort and support/recovery communication. Confirm enrolled users can sign in using TOTP and regenerate a lost recovery-code set after full login.
8. Enable enrollment only after release-owner approval.

Rollback may disable new enrollment/replacement. It must preserve server enforcement for existing factors. Do not deploy code that ignores stored MFA state, and do not remove a factor to restore compatibility. If the API cannot enforce MFA, fail closed for enrolled accounts and use the incident process.

The feature flag controls new enrollment and replacement initiation. It never controls MFA enforcement for an enrolled account.
