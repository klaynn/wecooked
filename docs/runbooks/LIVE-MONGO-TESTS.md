# Opt-in live-Mongo API tests

`node --test` in `apps/api` runs offline. Suites that need a real replica set are **opt-in**: without their environment variable they are reported as `skipped` with the reason; with it set, every safety guard still fails hard on an unsafe target and every assertion is a real pass/fail.

| Suite | Opt-in variables | Required target |
|---|---|---|
| `community-bookmark-mongo` | `COMMUNITY_BOOKMARK_MONGO_URI` | database name contains `comm5` and `test`; never `wecooked[-_]prod…` |
| `community-follow-mongo` | `COMMUNITY_FOLLOW_MONGO_URI` | database name contains `comm4` and `test`; the test provisions the push-installation indexes it needs |
| `assistant-history-mongo` | `AI2_HISTORY_MONGO_QA=1`, `AI2_HISTORY_TEST_MONGODB_URI` | loopback, path `/wecooked_ai2_test_*`, no credentials, only `replicaSet`/`directConnection` params |
| `shopping-list-mongo` | `SHOPPING_LIST_MONGO_URI` + `SHOPPING_LIST_MONGO_APPROVED_DB` (`wecooked-shop4-test-*`); `SHOP5_MONGO_RUN=true`, `SHOP5_MONGO_URI`, `SHOP5_MONGO_APPROVED_DB` (`wecooked-shop5-test-*`) | URI database must equal the approved name; only `retryWrites=true`, `w=majority`, `tls=true`, `appName` params (so no `replicaSet`) |
| `staff-audit1-s1-transaction-mongo` | `STAFF_AUDIT1_S1_MONGO_QA=1`, `STAFF_AUDIT1_S1_TEST_MONGODB_URI=mongodb://127.0.0.1:27181/wc_staff_audit1_s1_test?replicaSet=wc_acceptance` | exactly that loopback replica set |
| `staff-audit1-http-e2e-mongo` | `STAFF_AUDIT1_S1_MONGO_QA=1`, `STAFF_AUDIT1_S1_TEST_MONGODB_URI` (same value as above) | same replica set; real HTTP: Admin suspend → signed row → authorized cursor read, denial, no write surface |
| `staff-audit1-s1-wire-fault-mongo` | `STAFF_AUDIT1_S1_WIRE_FAULT_QA=1` | same replica set on 27181; the test starts its own TCP fault proxy on 27182 |

Never point these at the shared Atlas development database (`wecooked-dev`) or any production database. The shared Atlas user cannot create other databases; use a loopback single-node replica set (`mongod --replSet <name>` then `replSetInitiate`). Last verified 2026-10-19 with MongoDB 8.0.34 (mongod.exe SHA-256 `4c9e9764cbac5be8eb92733e23ce7f70b52f8ae84b6879b4d5cc010c90ec6082`).

A skipped suite is **not** a pass. Release evidence must name the suites that actually ran against a replica set.

**Audit keys for the STAFF-AUDIT1 suites.** `apps/api/.env` normally defines development keys (`dev_v1`), which override the built-in `NODE_ENV=test` defaults and break the `test_v1` key-id assertion. Run these suites with the test-only keys exported in the shell (never edit production code or `.env` for this):

```
AUDIT_HMAC_KEYS={"test_v1":"test-audit-integrity-key-000000000001"}
AUDIT_HMAC_CURRENT_KEY_ID=test_v1
AUDIT_CURSOR_HMAC_KEY=test-audit-cursor-key-00000000000001
AUDIT_SOURCE_HASH_KEY=test-audit-source-key-00000000000001
```

Audit rows signed with another key stay in the throwaway database; the API refuses to serve rows it cannot verify (503). Drop `wc_staff_audit1_s1_test` when switching keys.
