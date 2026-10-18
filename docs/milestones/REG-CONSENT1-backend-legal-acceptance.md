# REG-CONSENT1A — backend legal acceptance foundation

## Freeze — 2026-10-13 (Asia/Singapore)

- Worktree: `wecooked-reg-consent1`, branch `feat/reg-consent1`, clean at `4e283bc1b88077e3f467b92f2533652dbeccc643` before this document was created.
- The approved planning report was referenced by the owner but was not present in this checkout or under the Projects workspace. This freeze follows the owner's explicit REG-CONSENT1A request. No project `AGENTS.md` was found.
- This is an isolated, unmounted foundation. No active auth route, service, user model, startup index check, or database migration changes in 1A. No approved policy content, version, date, or publication configuration exists.

## Exact file allowlist (frozen before implementation)

1. `docs/milestones/REG-CONSENT1-backend-legal-acceptance.md`
2. `apps/api/src/modules/legal/legal-policy.model.js`
3. `apps/api/src/modules/legal/legal-policy.repository.js`
4. `apps/api/src/modules/legal/legal-policy.service.js`
5. `apps/api/src/modules/legal/legal-acceptance.model.js`
6. `apps/api/src/modules/legal/legal-acceptance.repository.js`
7. `apps/api/src/modules/legal/legal-acceptance.service.js`
8. `apps/api/test/legal-policy.test.js`
9. `apps/api/test/legal-acceptance.test.js`

Any further path requires a written amendment before editing. Existing API tests may run without modification.

## Contract

- A policy document has `kind` (`terms` or `privacy`), an opaque version identifier, exact UTF-8 body, SHA-256 digest of that body, and an effective date. Its natural identity is `(kind, version)`, enforced by a deterministic SHA-256 `_id` without a new index; a digest mismatch or missing document fails closed. No text normalization is permitted. Historical retrieval is by exact identity.
- The current pair is supplied only through a future explicit, owner-approved publication configuration that pins each document's version, digest, and effective date. Production configuration is absent in 1A; public document publication and current-pair acquisition remain unavailable. The read service must verify the pinned pair against stored immutable documents and refuse a future effective date before returning it.
- Acceptance evidence is a separate insert-only collection: authenticated User ObjectId, both pinned versions and digests, server-generated `acceptedAt`, and acquisition method. It contains no credentials or client timestamp. A deterministic `_id` from user and both pair versions/digests prevents two acceptance rows for the same user/pair without requiring a new startup index. A failed duplicate insert is a conflict, not a successful acknowledgement.
- The evidence writer requires an active Mongo transaction session supplied by the future account-creation orchestrator and the server-created User `_id` (`accountUserId`). REG-CONSENT1B must create the User and evidence in that **same** session, then establish a session only after successful transaction commit. No best-effort logging or staff audit record substitutes for acceptance evidence.
- Models disable Mongoose automatic index creation and declare no indexes. Document publication, index migration, transaction integration, legal content, and consent enforcement remain separate gates.

## REG-CONSENT1B integration requirements

1. Obtain counsel-approved exact Terms and Privacy bytes, opaque version IDs, effective dates and publication approval. Install them through a separately reviewed publication process. Pin the current pair in explicit server configuration; expose only verified, approved, effective documents. Define public current and historical read routes only in that later contract.
2. Precreate the legal collections through an approved migration before transactional writes. Review collection permissions, retention, backup and restoration. The `_id` constraint is built into MongoDB; this slice creates no secondary index or startup index gate.
3. For password registration and first-time Google account creation, resolve the approved pair server-side, create the User and acceptance evidence in one Mongo transaction using the same session and majority commit write concern, then issue credentials only after a confirmed commit. Existing-account Google login and Google account linking must retain their distinct behavior. The integration must decide what happens when policy publication changes during registration and must handle transaction callback retries and uncertain commit results without issuing an unproven session or duplicating evidence.
4. Define strict client acceptance input and error semantics for both registration methods, including policy version mismatch, missing acknowledgement, duplicate request, rollback and retry. Do not trust a client digest, timestamp, user ID or acquisition method. Decide re-acceptance and policy transition semantics separately.
5. Exercise account/evidence commit, rollback, duplicate race, retry and uncertain commit against an owner-approved isolated Mongo replica set before claiming physical atomicity. MongoDB documents multi-document transactions and their replica-set requirement at <https://www.mongodb.com/docs/manual/core/transactions-production-consideration/> and transaction-level write concern at <https://www.mongodb.com/docs/manual/reference/write-concern/>.

## Source verification and remaining gates — 2026-10-13

- Implemented only the six legal module files and two focused API tests listed above, plus this contract. No existing auth, user, route, index, migration or staff-audit file changed. The production policy reader has no approved configuration and returns `LEGAL_POLICY_UNAVAILABLE`; no legal route is mounted.
- Focused policy/acceptance tests: **12/12 passed**. They cover exact digest and deterministic identity, model validation and append-only Mongoose mutation paths, approval and effective-date gating, historical retrieval, transaction-session requirement, server-owned timestamp and clock rollback, credential exclusion, duplicate conflicts and fail-closed storage errors. These are source and mocked-repository tests.
- Existing API regressions: auth service **62/62**, auth validation **42/42**, user model **32/32**, required indexes **16/16**, social challenge service **8/8**, social challenge repository **6/6**, auth routes **61/61**; **227/227 passed**. The route tests use mocked repositories and did not connect to MongoDB. The 12 focused tests plus these regressions total **239/239**.
- The current worktree has no local `node_modules`; tests used a read-only sibling API dependency installation with the exact same SHA-256 root lockfile. Node's default per-file worker failed with Windows `spawn EPERM`; `--test-isolation=none` passed. No dependency was installed or changed.
- Node parsed all eight new JavaScript paths. The exact changed-path union is **9/9 frozen paths**; tracked `git diff --check` and direct no-index checks of all nine untracked files found no whitespace errors.
- **Mongo replica-set transaction, majority durability, duplicate race, rollback, provider and live API tests: NOT RUN — NOT CLAIMED AS PASS.** No Mongo connection or migration was attempted. Mongoose hooks and an insert-only repository guard application code; direct collection writes or deliberately bypassed middleware are outside this source proof. Database privilege and operational immutability policy belong to the rollout.
- **Source limitation:** The owner-referenced approved planning report was not available in this checkout or the Projects workspace, so alignment with any unstated report decisions cannot be verified. No counsel-approved policy text, official version, effective date or publication approval was supplied.

## MEDIUM session-identity correction — 2026-10-13

Independent review found that checking only `inTransaction()` allowed a plain object to impersonate an active session. This correction changes only `legal-acceptance.repository.js`, `legal-acceptance.service.js`, `legal-acceptance.test.js`, and this contract; all are in the frozen allowlist. The pre-existing untracked `REG-CONSENT1A_Efficient_Review_and_Terminal_Tests.md` runbook remains untouched and outside that allowlist.

- The installed stack used for source verification is Mongoose `9.9.3` with MongoDB driver `7.5.0`. Its `mongoose.mongo.ClientSession` is the same exported driver class, Mongoose's `Connection.getClient()` exposes the model connection's `MongoClient`, and the driver binds a session to its creating client. The repository now requires that exact driver session class, the same owning client as `LegalAcceptance.db.getClient()`, an explicit non-ended session, and the driver's own active-transaction state. Missing or malformed state fails before persistence. The writer applies this guard before policy lookup and again before insertion; the repository applies it at the write boundary. The same session object is passed to the policy read and `LegalAcceptance.create`.
- A real `MongoClient.startSession()`/`startTransaction()` fixture, created without connecting to MongoDB, passed through the policy reader and actual repository path to a mocked `LegalAcceptance.create` with unchanged session identity. A plain fake with `inTransaction: () => true`, an inactive session whose method was overridden, an ended session, a real foreign-client session, and a session ended during policy lookup were rejected before persistence. No production bypass was introduced for tests.
- Focused policy and acceptance suites passed **14/14** with `--test-isolation=none`; this is an offline driver-backed source test. Routine existing API regressions were not rerun for this narrow correction; the owner will run them locally. A real, isolated Mongo replica set is still required to prove actual account/evidence commit and rollback, same-client operations, duplicate races, and majority durability. **Live Mongo transaction proof: NOT RUN — NOT CLAIMED AS PASS.** Registration enforcement remains disabled.
