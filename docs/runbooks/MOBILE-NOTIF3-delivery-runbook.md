# MOBILE-NOTIF3 delivery operations

This runbook describes a future, separately approved isolated non-production rollout. It does not authorize a migration, provider send, pump activation, deployment, or production access. The API delivery pump is currently constructed with `enabled: false`; no environment variable enables it. Keep that setting until Mongo acceptance, provider checks, deployment review, and a separately reviewed activation change are complete.

## Preflight and migration

1. Record the exact checkout/deployed commit, target database and replica-set identity, operator and independent reviewer approval, rollback owner, and service shutdown grace. Freeze other writers to the isolated database before index work. Never substitute a shared or production database. Every NOTIF3 apply is separately approved by an independent GitHub reviewer, binds the Atlas project, deployment, database, host set, replica set, exact collection set and index-only role, rechecks approval after connecting, and requires an interactive confirmation.
2. From `apps/api`, with `NODE_ENV=test` and `MONGODB_URI` set to `wecooked_notif3_test`, run all dry runs without `--apply`: `npm run migrate:notif3-startup-indexes`, `npm run migrate:notifications-v1 -- --indexes-only`, then the v2 and v3 commands. The startup-index migration covers only `users` and `moderatorapplications`; v1 `--indexes-only` covers only `notifications` and never scans or updates user preference documents. Record exact/missing/drifted counts. A drift report is a stop condition, not a reason to drop or replace an index.
3. After separate apply approvals for the `users`/`moderatorapplications` scope and the `notifications` scope, apply the fresh-database sequence: `npm run migrate:notif3-startup-indexes -- --apply`, `npm run migrate:notifications-v1 -- --indexes-only --apply`, `npm run migrate:notifications-v2 -- --apply`, then `npm run migrate:notifications-v3 -- --apply`. Each command requires an interactive confirmation. The startup-index issue is titled `NOTIF3 startup index migration authorization`, labeled `notif3-startup-index-migration-authorization`, and its reviewer comment starts `NOTIF3_STARTUP_INDEX_APPROVAL`; v1 indexes use title `NOTIF3 v1 index migration authorization`, label `notif3-v1-index-migration-authorization`, and marker `NOTIF3_V1_INDEX_APPROVAL`. Both scopes require only `listIndexes` and `createIndex` on their exact collections. V2 and v3 retain their existing shared approval bound to `notificationdeliveries` and `pushinstallations`. Keep tokens out of terminal transcripts. Record approval references/digests, connected identity, created-index counts, and command results. Rerun all four dry runs; none may report missing or drifted indexes. Do not use the API process as an index creator.
4. Compare `listIndexes` against `apps/api/src/config/required-indexes.js`, including names, ordered keys, uniqueness, absence of sparse/partial filters, and TTL seconds. The v3 indexes are:

   | Collection | Name | Ordered keys | Options |
   | --- | --- | --- | --- |
   | `notificationdeliveries` | `uniq_notification_delivery_notification` | `notificationId: 1` | unique |
   | `notificationdeliveries` | `notification_delivery_due` | `status: 1, nextAttemptAt: 1, leaseUntil: 1, _id: 1` | ordinary |
   | `notificationdeliveries` | `notification_delivery_expiry_ttl` | `expiresAt: 1` | `expireAfterSeconds: 0` |
   | `pushinstallations` | `push_installation_recipient_token_census` | `recipientId: 1, provider: 1, status: 1, expoPushToken: 1, _id: 1` | ordinary |

   Startup also verifies existing NOTIF1/NOTIF2 and other security-critical indexes. The complete 14-index startup set is owned as follows: `users` has `uniq_auth_identity_provider_subject`; `moderatorapplications` has `uniq_pending_moderator_application_per_user` and `moderator_application_queue`; `notifications` has `notification_inbox_page`, `notification_unread_count`, `uniq_notification_recipient_event`, and `notification_expiry_ttl`; `pushinstallations` has the three v2 indexes plus `push_installation_recipient_token_census` from v3; `notificationdeliveries` has the three v3 delivery indexes. Index existence alone does not prove physical TTL removal; run the guarded Mongo acceptance test and retain its timed observation.

For the NOTIF3 QA target `wecooked_notif3_test`, run the v2 dry run before either migration apply. A v2 apply is limited to that exact database with `NODE_ENV=test`; existing NOTIF2 database targets and behavior remain unchanged. The v2 apply uses the same current NOTIF3 independent GitHub reviewer approval, Atlas project/deployment/database/host-set/replica-set verification, least-privilege index role, post-connect approval recheck, and interactive operator confirmation as v3. At the operator prompt, type the exact `APPLY NOTIF3 V2 #<issue> wecooked_notif3_test` phrase. V2 creates only its original three PushInstallation indexes; the recipient-token census index remains exclusively owned by v3. After the separate apply approval, run `npm run migrate:notifications-v2 -- --apply`, then the v3 apply command above. Keep the approval fields and credentials out of terminal transcripts. This documents the guard sequence; it does not itself authorize either apply.

The NOTIF3 v1 index-only mode is limited to `NODE_ENV=test`, the exact `wecooked_notif3_test` database, and the `notifications` collection. It runs the four v1 index preflight/create/postcondition checks only; it deliberately skips legacy User preference scanning and writes. Its approval is independent of v2/v3 and is re-read after Mongo identity verification. The existing NOTIF1 v1 migration and shared-development acknowledgement behavior are unchanged. The startup-index migration only provisions the single auth identity index and two schema-declared ModeratorApplication indexes, and fails closed on drift before creating any missing index in either collection.

The API entry disables `autoIndex` and `autoCreate` before model import only when `NODE_ENV=test` and the loaded Mongo URI names exactly `wecooked_notif3_test`. Other API startup modes preserve their prior Mongoose defaults. For this QA target, startup must verify the preprovisioned index set and must not be used as a fallback index creator.

## Acceptance and activation

The isolated Mongo harness in `apps/api/test/notification-delivery-mongo.test.js` remains opt-in. Its comments define the dedicated `NOTIF3_MONGO_QA_*` approval, Atlas identity, least-privilege role, empty database, writer freeze, and interactive operator gate. It rejects migration apply arguments and uses an injected provider. Record the test command, database identity, assertions, elapsed TTL observation, pass/fail output, and tagged fixture cleanup. A skipped harness is not a pass. Run focused source tests and the unchanged main/MEAL4 regressions separately.

Before any later activation, confirm the real API start command and deployed commit, exact index preflight, controlled non-production Expo send/receipt/cleanup with approved credentials, backlog visibility, and an actual shutdown grace of at least 30 seconds. Review and authorize a separate code change to enable the pump; this runbook supplies no activation switch. Keep native Android/iOS device QA separate.

## Pump, backlog, and manual recovery

When enabled in a later approved release, the API signals one finite run after ready startup, after a new follow response is released, and after a successful authenticated `/api/v1` response. Ordinary traffic is coalesced to at most one signal per 30 seconds per process. Failed or unauthenticated requests and `/health` do not signal. A run is single-flight per process and stops after two claimed jobs, two provider calls, or 20 seconds; each claimed job permits one send batch of at most 100 messages or one receipt batch of at most 300 IDs. Mongo claims and unexpired lease tokens fence overlapping processes. No timer, scheduler, or resident worker drains backlog. Render Free sleep means no processing until traffic wakes the API; delivery latency is not guaranteed.

Use the sanitized `[notification-delivery] backlog` log for status/code counts, oldest due/lease/receipt ages, jobs beyond the send window, duplicate-ticket counts, and last success/failure. If the API sleeps, an approved read-only Mongo operator may use this aggregate on the verified target; it returns counts and dates, never tokens, tickets, or row IDs:

```javascript
db.notificationdeliveries.aggregate([
  { $project: {
    status: 1, code: 1, nextAttemptAt: 1, leaseUntil: 1, createdAt: 1,
    firstReceiptDue: { $min: { $filter: { input: '$targets.nextReceiptAt',
      as: 'due', cond: { $ne: ['$$due', null] } } } },
    unsentCount: { $size: { $filter: { input: '$targets', as: 'target',
      cond: { $in: ['$$target.status', ['pendingSend', 'sending']] } } } },
    duplicateTicketTargets: { $size: { $filter: { input: '$targets', as: 'target',
      cond: { $eq: ['$$target.code', 'DUPLICATE_TICKET_ID'] } } } },
  } },
  { $group: {
    _id: { status: '$status', code: '$code' }, count: { $sum: 1 },
    duplicateTicketTargets: { $sum: '$duplicateTicketTargets' },
    beyondSendWindow: { $sum: { $cond: [{ $and: [
      { $gt: ['$unsentCount', 0] },
      { $lte: ['$createdAt', { $dateSubtract: {
        startDate: '$$NOW', unit: 'hour', amount: 24 } }] },
    ] }, 1, 0] } },
    oldestDue: { $min: '$nextAttemptAt' },
    oldestLease: { $min: '$leaseUntil' },
    oldestReceiptDue: { $min: '$firstReceiptDue' },
  } },
  { $sort: { '_id.status': 1, '_id.code': 1 } }, { $limit: 65 },
], { maxTimeMS: 1000 });
```

Compare returned dates with Mongo server time. Keep row details out of shared reports. Check Mongo connectivity and index verification before signaling more work. Investigate `dead`, `FANOUT_LIMIT_EXCEEDED`, `DUPLICATE_TICKET_ID`, overdue receipts, and rising due age; an inbox may still be correct when push is absent.

For manual recovery after backlog triage, use an ordinary valid account to make the existing authenticated inbox GET. It creates the same coalesced signal as other successful authenticated traffic. One request gives at most one finite slice; allow at least 30 seconds before another request. Do not add keepalive traffic, a private send endpoint, or a direct job trigger. Never reset attempts, deadlines, leases, or terminal state to force a send. Escalate a stalled or large backlog to the owner; exceptional replay needs separate review.

## Retries, shutdown, and rollback

An unsent target is checked against the original follow ID, active recipient, push preference, generation, inbox, and exact installation/session binding before each send. A changed binding or removed follow suppresses unsent work. A send reservation and attempt ordinal are durable before Expo I/O. Accepted tickets and exact token mappings are persisted before the next batch; accepted tickets are never resent. Uncertain attempts may be retried within the five-attempt and 24-hour send caps, so duplicate pushes remain possible. Receipt probes start 15 minutes after acceptance, then no more than hourly, with at most 24 probes and a 24-hour deadline. A missing receipt can remain pending; an ambiguous duplicate ticket is quarantined and never attributed to a token. TTL deletion is retention, not a success signal.

On `SIGTERM`/`SIGINT`, the API stops new signals and claims, closes HTTP intake, allows the current bounded provider call and fenced persistence to drain for up to 22 seconds, then closes Mongo. Verify the deployed platform grace exceeds this plus close margin; the contract assumes the default 30-second window. If termination wins, leave the job and its reserved attempt intact. A later traffic or startup opportunity reclaims it after the 60-second lease; do not mark the provider call safely failed.

If rollout checks fail, keep or return the pump to the disabled state through a separately reviewed compatible release and stop further provider work. Preserve the inbox, follow, and delivery records and the v3 indexes for diagnosis. Do not drop indexes or delete outbox rows as an automatic rollback: the producer and startup verification may still depend on them. Reconcile the deployed producer/pump versions and backlog before any code rollback, then review a safe corrective deployment. No rollback step here performs a migration or resets counters. Production changes require their own approval and plan.
## October 18 approved index-policy clarification

The four Gate B migrations still own exactly 14 indexes. Verify their effective simple collation and visibility as well as existing exact keys/options. All create paths explicitly request simple collation so collection defaults cannot alter them. Hidden/non-simple or conflicting named/keyed indexes block the affected operation before writes; operators must obtain separate repair authorization rather than drop, repair or unhide automatically. The v3 command preflights both census and delivery collections before creating either set. Read-only startup additionally verifies seven existing AI2 indexes under the completion mission; these migrations do not provision AI2 indexes. A full API startup on a fresh QA database therefore also requires separately approved AI2 provisioning. No new database operation or delivery activation is authorized by this source amendment.
