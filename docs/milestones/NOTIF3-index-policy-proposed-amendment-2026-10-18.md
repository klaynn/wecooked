# NOTIF3 index policy amendment — OWNER APPROVED 2026-10-18

Owner explicitly selected "Approve the proposed source amendment" in this mission's approval question on 2026-10-18. Approval covers only the exact policy and isolated source/test scope below. It does not confer source review, physical acceptance or integration permission.

## Exact proposed policy

All 14 NOTIF3/startup required indexes must use effective simple binary collation and be visible (`hidden` absent or false). Preserve their existing names, ordered keys, uniqueness, partial filters, non-sparse behavior and TTL values. An absent collation in MongoDB's returned index catalogue or `{ locale: 'simple' }` is accepted; a locale-specific index is rejected. Absence of a collation in a create request does NOT prove simple collation: MongoDB inherits the collection default.

Every creation path in the startup bootstrap and notification v1, v2 and v3 migrations must explicitly pass `collation: { locale: 'simple' }`. Include both legacy v1 apply and v1 indexes-only apply. Preflight all collections affected by each operation before its first write; reject conflicting name/key definitions, locale-specific or hidden required indexes. Never drop, repair or unhide an existing index automatically. Read-only startup verification must reject the same drift. Collection defaults are not changed, and no new collection-metadata privilege is introduced. This amendment addresses index semantics only; query collation compatibility remains a separate runtime check.

## Exact source/test scope

- `apps/api/src/config/required-indexes.js`
- `apps/api/scripts/migrate-notif3-startup-indexes.js`
- `apps/api/scripts/migrate-notifications-v1.js`
- `apps/api/scripts/migrate-notifications-v2.js`
- `apps/api/scripts/migrate-notifications-v3.js`
- `apps/api/test/required-indexes.test.js`
- `apps/api/test/notif3-startup-index-migration.test.js`
- `apps/api/test/notification-migration.test.js`
- `apps/api/test/push-installation-migration.test.js`
- `apps/api/test/notification-delivery-migration.test.js`
- The existing NOTIF3 milestone and delivery runbook, solely to record this approved policy and evidence.

Offline regressions must model non-simple collection defaults, verify explicit simple creation and idempotent rerun, and prove zero writes on preflight drift, including drift in a later collection. Preserve v2's three-index ownership, v3's census ownership and all approval/identity/credential/operator guards.

## Ownership and preserved work

This mission's root agent is the sole writer of the new `wecooked-v1-index-completion` worktree and its shared verifier. The older `wecooked-notif3-index-verification-fix` worktree and all four existing changes remain untouched. Any reuse of those changes will be reconciled by exact path after approval. AI2 additive verifier work is serialized here under the mission's explicit authorization; it does not approve this NOTIF3 policy.

No migration apply, Atlas operation, fixture write, provider activation, pump enablement, commit, integration, merge or deployment is authorized by approving this source amendment. The four genuine reviewer approvals and ten physical Mongo scenarios remain separate gates.

MongoDB authority: https://www.mongodb.com/docs/v8.0/reference/method/db.collection.createindex/
