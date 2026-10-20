# WeCooked — COOKING-AUTO1 Automation & Session Contract Amendment

**Date:** 2026-10-17 (Asia/Manila)  
**Status:** OWNER-DIRECTED DESIGN DRAFT — not a completed implementation, migration authorization, or security policy freeze.  
**Target checkout:** `C:\Users\Clein\OneDrive\Documents\Projects\wecooked-v1` / `integration/wecooked-v1`  
**Historical baseline:** `630f797a733bef0d6766176e7e2305068bda7941` (verify live Git before editing)  
**Parent contract:** `docs/milestones/COOKING-BACKEND-frozen-contract-2026-10-14.md` (preserve unchanged)  
**Existing dependency:** current RECIPE4 nutrition contract (locate exact file in repository; do not assume its path).  
**Design reference:** `WECOOKEDD@4ffd47d176afcfb1f23ffa1be079f01791fae92e` — visual reference, not authoritative mock business logic.

## 0. Reconciled baseline: do not rebuild already implemented work

Current V1 **source-review evidence**, not runtime acceptance, reports that the optional `Recipe.cooking` v1 profile, full authored spice alternatives, exact step-timer tuples, public/staff recipe details, moderator save/reload, ingredient archive dependencies, and selected-serving/spice shopping import already exist. Verify in the current working tree before extending anything; existing tests and a live Mongo smoke have **not** been newly proven by this document.

The October 14 frozen contract is historical and says its pinned teammate had no spice/timer controls. Later source inspection found the teammate **does** have a mock-driven spice selector and circular step countdown. The reference has no Cook Mode substitution-replacement flow. The new UI may copy the teammate's arrangement while preserving real server-authored data, current timer controls, accessibility and authentication.

This amendment extends, **does not silently overwrite**, the October 14 rules. Scope changes require their own exact allowlists and tests. Preserve default recipe behavior and old clients. Never treat a rendered mock or a stored authored timer as proof of automatic-estimation accuracy.

## 1. Low-labor moderator principle

Author a normal recipe **once**: canonical ingredients/usages, base servings, prep/cook minutes, steps and, when available, sourced per-serving nutrition. Automate deterministic scaling, preview suggestions and mark their provenance. Ask the moderator only about exceptional decisions (which specific ingredient usages create heat, whether equipment requires batches, and ambiguous step durations). Existing **complete authored spice lists** and exact step timers always take precedence and remain editable; do not rewrite them during a schema rollout.

## 2. Spice automation — proposed v2 extension, not yet implemented

**Existing v1 behavior:** default `Recipe.ingredients`; complete explicitly authored `cooking.spiceAlternatives[]`; exact server resolution; `none/mild/medium/hot/extra_hot` only when authored; import and Cook Mode must agree.

**Proposed addition:** optional versioned `cooking` extension for *heat-adjustable usages*, not an `Ingredient.category === spice` multiplier. Moderator explicitly reviews/accepts canonical ingredient usage indices or stable IDs and the allowed heat levels. Only a reviewed heat-contributing usage may change. Salt, garlic, pepper for aroma, dry spices and non-heat ingredients must not be universally multiplied. For absent/uncertain heat metadata, show no auto-generated levels; do not assume all five exist.

Generation is server-owned and results in a validated **complete resolved ingredient list** for the selected level, preserving order, IDs, units, notes and optionality. `toTaste` values must remain quantity-free. An authored complete alternative overrides generated suggestions for that level. Validate quantities, configured limits, unsupported units and ingredient activity. Expose whether a level is `authored` or `generated/reviewed`; no hidden mock values. Moderator gets a preview and can reject, amend or approve generated variants without editing five complete recipes. Proposed heat multipliers and ingredient heat taxonomy require validation against actual sample recipes and an explicit sub-contract before production; this draft intentionally does not freeze arbitrary multipliers.

Recipe detail, Cook Mode and Shopping List must share the authoritative resolved snapshot and `updatedAt` stale guard. Backward compatibility: v1 objects continue unchanged; no mandatory migration; no assumption that all old recipes gain levels. Write model/validation/service/serializer/repository/moderator changes only after v2 field semantics and exact test scopes are frozen.

## 3. Serving quantities and estimated **total recipe time**

**Quantity:** retain frozen exact measurable scaling `authoredQuantity * selectedServings / baseServings`; no unit conversion or invented substitution equivalence.

**Time distinction:** total recipe prep/cook estimate is **not** a per-step alarm duration. Current baseline `prepTimeMinutes + cookTimeMinutes` is authored at base servings; the backend has **no** serving-dependent total-time data. This feature is an amendment.

**Proposed low-labor estimator, to validate before implementation:** for selected servings `s` and authored base servings `b`, with `r = s / b`, use `prepEstimate = prepBase + ceilTo5(prepBase * 0.5 * max(0, r - 1))`; `cookEstimate = cookBase` unless a reviewed batch-specific rule exists. Total is their sum, displayed as **Estimated total time** and never confused with an authored/exact timer preset. For `s <= b`, use the baseline instead of claiming time reductions. A cooking method with unknown multiple batches must show a capacity caveat; do not claim unchanged cook time is guaranteed. If prep is zero, time need not increase with servings: do **not** fabricate more minutes just to force a numerical increase. Cap/validate outputs and refuse pathological or missing base metadata. This is a proposed heuristic, **not an experimentally proven time prediction**.

A moderator may optionally select a batch/equipment rule or override an estimate for a specific recipe; do not demand a 1–100 serving × spice × step matrix. Keep old static times and existing authored timer tuples unchanged, with an explicit data-source marker in new responses. Review this heuristic and any batch formula against representative recipes before enabling it in production. Implement server-side, and use one common result for Recipe Detail, Cook Mode and shopping-related UI.

## 4. Step timer / teammate UI

Copy the teammate's step-oriented timer panel, photo and immersive ~220pt circular countdown design where directly verified. Keep V1's absolute-end-time-based countdown, pause/resume/reset, app-state reconciliation, background handling and guarded exit. Existing exact `(stepOrder, servings, spiceLevel) -> durationSeconds` presets take precedence. **Never derive individual step alarms by dividing prep+cook total or scaling every step by serving ratio.** Where a step contains a clear duration phrase, a parser may offer a **moderator-reviewed suggestion**, never a silently authoritative preset. Otherwise manual timer input remains available. The teammate's `TimePickerSheet` is a *meal reminder*, not evidence of Cook Mode timer functionality.

## 5. Gather Ingredients — per-usage session substitutions

An unchecked ingredient usage may open the existing authenticated catalog Substitution Finder. The user can choose and confirm one real catalog result **for that usage only**; keep a stable identity derived from recipe ID, recipe revision, chosen spice level and usage index (including duplicate canonical ingredient IDs). Apply a local active-session overlay, not a Recipe edit or Shopping List mutation. Keep original usage available for `Revert to original`. Substitution choice and checked/available state are independent. Handle stale results, concurrent selection, recipe updates, account switches and failure states; changing spice after substitutions requires confirmation and invalidates old overlays/checklist state.

The existing substitution ratio has **no authoritative units**, and mobile deliberately omits it. Do not copy the original quantity/unit as an *equivalent* replacement or manufacture conversion. Display the original amount as context, ask the user to explicitly enter/confirm a substitute amount and unit when needed, and label that amount user-provided/unverified. Avoid representing an unsafe or unsupported amount as verified nutrition or shopping quantity. If no amount can be safely confirmed, allow an informational selection without claiming exact equivalence.

## 6. Nutrition by selected servings — first safe implementation slice

Current sourced `Recipe.nutrition` has basis `perServing`, for the **default ingredient list**, containing calories (kcal) and grams for protein, carbohydrate, fat, sugar and fiber. For selected `n` servings with unchanged default ingredients, `totalValue = sourcedPerServingValue * n`. Show a clearly labeled `Per serving / Total recipe` UI choice; **Per serving remains unchanged** as the quantity slider moves. Never multiply an already-total value, and do not recompute per-serving nutrition from the selected recipe's baseline serving count.

**Slice 3 approved display rounding (2026-10-17):** calories nearest whole kcal, macro grams to one decimal; only round at display, not between multiplication steps. Preserve zeros; treat null/missing/NaN as unavailable, not 0. Handle a large serving count without overflow or scientific-notation UI breakage. Hide/qualify both default-list nutrition views for nondefault spice lists or confirmed ingredient substitutions; don't reuse default values as accurate modified nutrition. This is **not** ingredient-level nutrition recomputation.

**Narrow RECIPE4 exception approved for Slice 3 (2026-10-17):** [MOBILE-RECIPE4 section 14](./MOBILE-RECIPE4-authoritative-nutrition.md#14-owner-approved-cooking-auto1-slice-3-amendment--2026-10-17-asiasingapore) explicitly permits only a labeled total display of `sourcedPerServingNutrient * selectedServings` for the unchanged default recipe, preserving authoritative per-serving semantics and existing strict validation. Its exact five-path allowlist is the Slice 3 write authority. Backend nutrition schema/API need **no change**. This approval does not freeze any other AUTO1 draft provision.

## 7. Two independent inactivity policies — proposal, not approved TTLs

**Cook Mode:** user-facing inactivity/warning/recovery; do not equate hands-free cooking or a running timer with abandonment. Proposed review candidates: 2 hours of genuine inactivity and 24 hours of recoverable same-account device-local progress. Persist a versioned, account-scoped snapshot (recipe revision, servings, spice, usage overrides, checkbox state, step, timer absolute end/time state, generation and activity metadata) using existing secure/local storage facilities after reviewing capacity and sensitive-data storage. Revalidate account and recipe revision on recovery; never reveal another account's progress. Expiry must not itself log out the user. A missed countdown while process is dead is reconciled from absolute timestamps, not claimed as a delivered background notification.

**Authentication:** audit found only absolute refresh-session expiry (`expiresAt`) and refresh-use `lastUsedAt`, **not** a server-enforced idle timeout. Proposed candidate: 30 minutes since qualifying foreground user activity, with server-enforced rejection and reauthentication. A separate last-activity marker needs atomic, monotonic idle predicates on access/refresh and session-eligibility paths. Passive/background refresh and background API polling must **not** keep the login alive. Define client-presence semantics defensibly—blindly counting every authenticated API request as user activity is insufficient. Retain absolute expiry, revocation, generation and one-time refresh rotation. Legacy sessions could require one-time sign-in when enforced: obtain explicit release consent before rollout. Do not alter auth TTL/indexes or invalidate sessions from this document alone.

**Intersection:** Auth expiry blocks protected calls and requires reauthentication, but should not erase eligible cooking progress; recovery only by the same authenticated owner and after recipe-revision validation. Offline state is not proof of authentication validity.

These candidate durations and any config flags must be separately frozen before code; no auth schema changes or Mongo index creation are authorized yet.

## 8. Implementation ownership, dependency sequence and gates

1. **Document-only checkpoint:** place unchanged October 14 contract in `docs/milestones/COOKING-BACKEND-frozen-contract-2026-10-14.md`; place this draft in `docs/milestones/COOKING-AUTO1-automation-and-sessions-amendment.md`. Verify contents, case-sensitive paths and historical/source statuses. Do not treat these documents as proof of runtime.
2. **Safe deterministic nutrition slice:** freeze/append RECIPE4 override specifically permitting labeled totals from default per-serving sourced values; implement Recipe Detail total selector and focused tests. This slice requires no backend changes. Only edit the exact identified RECIPE4 documentation, mobile Recipe Detail source and tests; ensure no other session owns these files.
3. **Cook Mode visual slice:** independently style Spice Level and circular timer based on actual teammate components with existing V1 authored list/preset logic; no backend edit, no model changes. Ensure its owner does not write files touched by the carousel/Meal Plan/Security UI corrections.
4. **Substitution session overlay:** small mobile-owned extension after finalizing usage identities and explicit quantity confirmation; source and tests must be allowlisted precisely. Do not mutate recipes or shopping state.
5. **Serving-time backend/moderator automation:** separately freeze v2 estimation/heat rules; implement server-controlled estimated-time and reviewed spice rules with compatibility, moderation preview and tests before mobile relies on them.
6. **Cook recovery:** freeze local snapshot retention and inactivity semantics, then implement owner-scoped persistence/tests.
7. **Auth idle:** independently freeze 30-minute candidate and traffic policy, then implement server enforcement + mobile foreground detection + push eligibility/tests, with rollout/legacy-login approval.
8. **Release:** focused API/Admin/Mobile tests, isolated Mongo concurrency check where required, real recipe verification, iPhone visual/tap QA, runtime API gating, permission verification and rollback plan. No claims of production acceptance from test counts or Metro bundle alone.

**Git safety:** protected V1 has heavy tracked/untracked changes; never reset, clean, stash, overwrite unknown existing docs, commit/merge, start direct NOTIF3 API, modify shared MongoDB or run migrations without explicit approval. Avoid parallel writers on one file. Scope requests must state exact source/test paths, current hashes and observed changes before work.

## 9. Acceptance matrix

- Authored spice levels unchanged for legacy recipes, generated suggestions only on reviewed heat usages, no non-heat ingredient scaling; V1 Shopping import resolves same list.
- Step timer preset matching remains exact; no invented timers; manual entry and timer lifecycle survive visual change.
- Checklist substitution selected/reverted per usage, persists through step changes, is not auto-checked, survives approved recovery and never mutates Recipe/Shopping List.
- Serving count changes correct ingredient quantities, estimated total-time label and calculation only under approved rules, and total nutrition for unchanged default data with separate per-serving/total labels.
- Nutrition withheld/qualified for alternate spice lists and substitutions; no fake equivalents.
- Cook Mode idle recovery and auth idle expiration operate independently, with same-owner and account/revision guards.
- Mobile iPhone layout accepted by owner; no loss of existing carousel, Recipe Details, security or meal-planning functionality.

**Amendment status remains DRAFT until exact v2 rules, TTLs, allowlists and conflicting RECIPE4 line are approved.** The source-review verdict of existing cooking backend support does not change that status.

## 10. Owner-approved COOKING-AUTO1 Slice 2 scope — 2026-10-17

The owner authorized only the per-usage Gather Ingredients substitution selection in section 5 and confirmed that the three source paths below are reserved for this session. This approval does not freeze the rest of this draft or authorize its other proposed features.

Exact source writes:
- `apps/mobile/src/screens/CookModeScreen.js`
- `apps/mobile/src/components/SubstitutionsSheet.js`
- `apps/mobile/src/utils/recipe.js`

Exact focused test writes (existing `__tests__/*Interaction.test.js` naming convention checked):
- `apps/mobile/__tests__/cookModeInteraction.test.js`
- `apps/mobile/__tests__/cookModeStaticAudit.test.js`
- `apps/mobile/__tests__/cookModeSubstitutionInteraction.test.js`

This section is the only approved contract-document edit; preserve the October 14 frozen contract unchanged. Baseline: `integration/wecooked-v1` at `630f797a733bef0d6766176e7e2305068bda7941`, with existing dirty work preserved. Source SHA256 before this slice: CookModeScreen `1382AE56CD6FFA11B8E05CB423AF4E4383618F95D80CD63B8313327DCA580B04`; SubstitutionsSheet `1F0D6721E1DB25B612DC1775386A1216B3A6AF4D15BE13560651EDD528ED0CBC`; recipe utility `6D2EF54203BA2084513CA417CFB870C9A9AB665949DB1CCAB2512B73E5CC124B`. Slice 1 Cook Mode matches its saved result byte-for-byte.

Usage identity includes recipe ID, `updatedAt` revision, selected spice, and the original ingredient usage index. Duplicate canonical ingredients remain separate. Unresolved legacy text rows have no catalog lookup. Selection applies an in-memory overlay only; availability remains independent, and reverting restores the original displayed usage without changing its checked state. The existing authenticated substitution service remains read-only and continues to omit catalog ratios. Its default sheet mode remains informational; only Cook Mode opts into selection and explicit amount/unit confirmation. Confirmed amounts are labeled user-confirmed and unverified; guidance-only selection carries no quantity claim. No original amount or catalog ratio is used as a substitute conversion.

Close/reopen, retry, usage switches, recipe/revision/serving/account changes, and late callbacks must not apply another selection. A spice change with applied substitutions requires confirmation before clearing overlays and checklist state. No session persistence, recovery APIs, inactivity policy, serving-time formula, nutrition recalculation, backend/schema edit, or Recipe/Shopping List mutation is authorized. Preserve Slice 1 visuals, timer lifecycle/accessibility, exit safeguards, and explicit Cook History completion. Focused tests and `git diff --check` are source/test gates; live API/catalog and owner iPhone acceptance remain separate.

## 11. Slice 4 serving-time estimator v1 — approved gated implementation, 2026-10-17 (Asia/Singapore)

**Status: OWNER APPROVED — GATED LOCAL IMPLEMENTATION; LIVE ENABLEMENT PENDING.** On 2026-10-17 the owner approved section 11 as written, exact integer rounding, the minimum five-minute increment, limits, optional reviewed batch rules and every listed path for sequential Backend → Moderator → Mobile implementation. The owner subsequently confirmed exclusive checkout ownership for final verification and one iOS JavaScript export. This narrowly approves section 11; sections 2, 7 and other unapproved provisions remain DRAFT. Preserve Slices 1–3 and RECIPE4 section 14. Real-recipe review and runtime/device acceptance remain separate gates.

### 11.1 Version, inputs and exact rounding

Proposed immutable policy identifier: `serving-time-v1`, response `schemaVersion: 1`. Author a base recipe once. Let `b` be authored servings, `s` selected servings, `p` explicit authored prep minutes, and `c` explicit authored cook minutes. Require integer `b,s` in 1–100 and integer `p,c` in 0–1440. Missing/null/strings/non-finite/fractional/negative values are unsupported; missing prep is not zero. Existing legacy explicit zeros can be read without a migration. Existing authoring constraints (prep at least 1 when supplied, cook at least 3) are unchanged by this estimator proposal.

For `s <= b`, return the authored baseline `p,c,p+c`; do not infer time reductions. For `s > b` under the heuristic policy:

```text
prepIncrement = 5 * ceil((p * (s - b)) / (10 * b))
estimatedPrep = p + prepIncrement
estimatedCook = c
estimatedTotal = estimatedPrep + estimatedCook
```

This is algebraically equivalent to the owner's `ceilTo5(p * 0.5 * (s/b - 1))`, but computes the numerator from bounded integers before division. The direct floating-point expression over-rounds at some exact boundaries: `b=9,s=21,p=15` can yield a 15-minute increment instead of the mathematical 10. Never round the ratio or the base values first. `p=0` must yield zero prep increment. A positive increment is always at least five minutes, even for one minute of base prep; this discontinuity requires explicit owner acceptance.

**Owner-approved estimate safety limits:** apply generated estimates only for `s <= 4*b`, and require total minutes <= 2880. Reject results outside these limits as unavailable; do not clip them or change serving-count controls, ingredient quantities or nutrition calculations. These limits are conservative product choices, not experimentally established accuracy bounds. The unbounded formula permits 74,160 minutes at `b=1,s=100,p=c=1440`, which is unsuitable as a silently enabled result. Authored baseline fields remain available as context when a selected-serving estimate is unavailable.

### 11.2 Optional moderator exceptions and provenance

Add an optional `servingTimePolicy` sibling field on Recipe, independent of `cooking`, nutrition and timer tuples. Its exact write shape is one of:

```js
null // clear to the default heuristic; absence also means the heuristic
{ schemaVersion: 1, mode: 'authored_only' }
{ schemaVersion: 1, mode: 'heuristic' }
{ schemaVersion: 1, mode: 'reviewed_batch',
  servingsPerBatch: integer, minutesPerBatch: integer }
```

Objects are strict; `servingsPerBatch` is 1–100, `minutesPerBatch` is 1–1440. No serving-count matrix or manually authored 1–100 table is added. `authored_only` opts out of generated estimates above base servings; it must not label baseline time as accurate for larger servings. The coefficient 0.5 and increment 5 are policy constants, not arbitrary moderator controls.

For a reviewed batch rule, require `c === ceil(b / servingsPerBatch) * minutesPerBatch`. For `s > b`, replace only the cook estimate with `ceil(s / servingsPerBatch) * minutesPerBatch`; retain the prep formula and all safety limits. At/below base, retain authored baseline values. Reject inconsistent rules rather than silently overriding the authored cook field. This deliberately narrow batch model excludes preheating, parallel equipment and variable batch duration; unsupported methods can opt out instead.

Persist internal `servingTimePolicyProvenance` only for an explicit moderator acceptance: authenticated actor ID, server acceptance timestamp, policy version and server-derived SHA256 of the reviewed context (base servings, prep/cook, instructions and default ingredient usages). Never trust client attribution or source fields. Use existing `CATALOG_WRITE`, `expectedUpdatedAt`/`__v` update protection and current authoring save lifecycle. Changes to that reviewed context while a batch rule exists require an explicit full policy re-review or opt-out in the same save; reject omission with `RECIPE_TIME_POLICY_REVIEW_REQUIRED`. Public serializers must not expose actor/provenance internals. No backfill or automatic policy rewrite is authorized.

Response provenance is explicit: `authored_baseline`, `heuristic_v1`, `reviewed_batch_v1`, or `unavailable`. Above-base generated values are always labeled **ESTIMATED**, including zero-prep cases where the number does not increase. Include a capacity caveat for the unreviewed heuristic: cook time is held at the baseline and extra batches/equipment may change actual time. A reviewed batch result remains an estimate.

### 11.3 Single backend authority and additive interface

Implement one pure bounded estimator in `recipe.service.js`, called by both new read-only operations. Serializers project its explicit DTO; Admin and Mobile must not implement the formula themselves. Existing recipe detail/list responses, authored prep/cook fields, filtering/ranking and timer presets retain their meanings.

1. `GET /api/v1/recipes/:recipeId/time-estimate?servings=<1..100>&expectedUpdatedAt=<ISO revision>`: authenticated, strict query validation, same recipe visibility/ingredient eligibility as the existing detail lookup. Require the current Recipe revision to match or return existing `RECIPE_STALE` semantics. Use `Cache-Control: private, no-store`. This operation performs no Recipe/Shopping write.
2. `POST /api/v1/recipes/time-estimate/preview`: authenticated `CATALOG_WRITE`, strict body `{ baseServings, selectedServings, prepTimeMinutes, cookTimeMinutes, servingTimePolicy? }`; pure preview of the working form with no repository save or database mutation. A client cannot supply provenance, timer values, nutrition or attribution. Preview is available to assess a proposed rule; it is not evidence that a recipe policy has been saved or reviewed.

Exact success DTO within `{ timeEstimate: ... }`:

```js
{
  schemaVersion: 1,
  policyVersion: 'serving-time-v1',
  recipeId: string | null, // null only for unsaved-form preview
  recipeUpdatedAt: string | null,
  baseServings: integer,
  selectedServings: integer,
  source: 'authored_baseline' | 'heuristic_v1' | 'reviewed_batch_v1' | 'unavailable',
  isEstimated: boolean,
  reason: null | 'unsupported_input' | 'ratio_limit' | 'total_limit' | 'moderator_disabled' | 'invalid_policy',
  prepTimeMinutes: integer | null,
  cookTimeMinutes: integer | null,
  totalTimeMinutes: integer | null,
  capacityCaveat: string | null
}
```

An unavailable result has all three derived time values null and `isEstimated:false`; never pass guessed values as a successful estimate. Invalid request types or bounds fail request validation. Unsupported legacy stored base data produces unavailable rather than breaking ordinary Recipe detail. Missing stored base servings makes `baseServings:null` in that unavailable DTO (the sole nullable baseServings exception); selectedServings remains the validated request integer. No new API privilege or auth transport is introduced.

### 11.4 Sequential ownership and exact dependency expansion

Before each stage, reserve its files, capture hashes/status, preserve existing dirty work, and verify that the prior approved source has not drifted. The owner has confirmed all paths below for these sequential stages. Do not edit API, Admin and Mobile simultaneously in different sessions.

**Stage A — backend source:**
- `apps/api/src/modules/recipes/recipe.model.js`
- `apps/api/src/modules/recipes/recipe.validation.js`
- `apps/api/src/modules/recipes/recipe.service.js`
- `apps/api/src/modules/recipes/recipe.serializer.js`
- **Additional dependency:** `apps/api/src/modules/recipes/recipe.routes.js` — register authenticated, validated read/preview operations.
- **Additional dependency:** `apps/api/src/modules/recipes/recipe.controller.js` — connect request context and revision to the single estimator and explicit response.

Backend tests: `apps/api/test/recipe-model.test.js`, `recipe-validation.test.js`, `recipe-service.test.js`, `recipe-routes.test.js`, and `recipe-authoring.test.js` (all under `apps/api/test/`).

**Stage B — Moderator source, after backend interface verification:**
- `apps/admin/src/recipeAuthoring/recipeAuthoringModel.js`
- `apps/admin/src/recipeAuthoring/recipeAuthoringState.js`
- `apps/admin/src/recipeAuthoring/RecipeAuthoringSteps.jsx`
- `apps/admin/src/recipeAuthoring/RecipeReview.jsx`
- `apps/admin/src/recipeAuthoring/recipeAuthoring.css`
- **Additional dependency:** `apps/admin/src/recipeApi.js` — use the existing authenticated client for read-only preview; do not fetch directly from UI or duplicate the formula.

Moderator tests: `apps/admin/test/recipeAuthoringModel.test.js`, `recipeAuthoringState.test.js`, `recipeAuthoringApiContract.test.js`, `recipeDuplicateReview.test.js`, plus new `apps/admin/test/recipeTimeEstimatePreview.test.js` using the existing feature test naming convention.

**Stage C — Mobile source, after Moderator integration verification:**
- `apps/mobile/src/screens/RecipeDetailScreen.js`
- `apps/mobile/src/screens/CookModeScreen.js`
- **Additional dependency:** `apps/mobile/src/api/recipeService.js` — strict additive estimate request/DTO parser through the existing authenticated client.

Mobile tests: `apps/mobile/__tests__/recipeService.test.js`, `recipeDetailInteraction.test.js`, `recipeDetailStaticAudit.test.js`, `cookModeInteraction.test.js`, `cookModeStaticAudit.test.js`, `cookModeSubstitutionInteraction.test.js` (all under `apps/mobile/__tests__/`). Existing timer/selection suites may run without writes. No other source/test path or package change is authorized by this proposal.

### 11.5 UI, compatibility and acceptance gates

Moderator Details provides one selected-servings preview and explicit policy exception controls, not 100 inputs. The preview is backend-computed, labeled unsaved when working form values differ, and invalidated synchronously when relevant form fields/recipe/session/request identity change. Existing save and duplicate-review gates remain intact. Review shows the selected saved policy and authored baseline; preview itself must not alter saved fields or mark provenance accepted.

Recipe Details and Cook Mode request the same saved-recipe estimate for the same recipe/revision/servings. Guard rendering and callbacks by current session, recipe ID, revision, servings and attempt; late requests cannot overwrite a newer selection. During loading/error/unsupported estimates, show honest unavailability plus separately identified baseline context. Do not compute a local fallback formula. Keep quantities, sourced nutrition calculations, shopping selection, timers and navigation contracts intact. Withhold selected-serving accuracy claims for nondefault spice lists or local substitution overlays: indicate that the estimate is for the default recipe and the modified-composition time is unavailable. Do not change substitution selection or availability state.

Zero migrations, shared Mongo writes, installs, commits, exports or deployments are authorized. Old clients retain ordinary recipe fields and do not need to call the new operations. The optional policy is migration-free; default inference uses existing explicit authored metadata only.

Arithmetic evidence at this checkpoint: 10 recipe-shaped/edge examples, 240,000 bounded input combinations and 28 invalid-input probes passed a temporary proposal harness. This is not production implementation, real-catalog evaluation, culinary accuracy validation or API/Admin/Mobile runtime proof. The 15-prep/40-cook/4-servings example comes from the existing API test fixture; remaining examples are explicitly constructed cases.

| Base servings | Selected | Prep | Cook | Proposed result | Interpretation |
| --- | --- | --- | --- | --- | --- |
| 4 | 4 or 2 | 15 | 40 | 55 min | Authored baseline |
| 4 | 5 | 15 | 40 | 60 min | ESTIMATED |
| 4 | 8 | 15 | 40 | 65 min | ESTIMATED; capacity unreviewed |
| 4 | 8 | 0 | 30 | 30 min | ESTIMATED; zero prep stays zero |
| 99 | 100 | 1 | 3 | 9 min | Five-minute rounding cliff requires owner acceptance |
| 9 | 21 | 15 | 40 | 65 min | Exact integer boundary, not 70 min from floating over-rounding |
| 1 | 100 | 15 | 40 | Unavailable | Proposed 4x guard |
| 4 | 8 | 1440 | 1440 | Unavailable | Proposed 2880-minute guard |
| 4 | 8 | 15 | 40 | 105 min | Only with reviewed 4-servings/40-minutes batch rule |

**Approval/enable gate:** owner rule/scope approval is satisfied for this gated local implementation. Automated arithmetic evidence alone does not validate accuracy on real recipes. Owner review of representative actual recipes (including equipment/batch capacity) remains required before live enablement. Public GET requires `COOKING_AUTO1_SERVING_TIME_ENABLED` to equal the literal `true`; an unset/other value returns 503 `SERVING_TIME_ESTIMATES_DISABLED`. Staff preview remains available without enabling public estimates and never persists a recipe. No shared/live flag is enabled by this slice. Full acceptance remains pending live API, Moderator browser, iPhone/accessibility and real-recipe review. Other draft provisions remain unfrozen.

## 12. Owner-approved amendment: Cook Mode Auto timer and two-way serving-time scaling — 2026-10-19

**Status: OWNER APPROVED; SOURCE AND TESTS PASS LOCALLY; LIVE ENABLEMENT AND DEVICE ACCEPTANCE PENDING.** This section amends sections 4 and 11 and supersedes them only where stated below. Their history is preserved. Spice automation (section 2) is unchanged: the existing heat-usage preview and draft flow remains the authoritative implementation.

### 12.1 Cook Mode Auto timer (amends section 4)

Section 4's rule "never derive individual step alarms by dividing prep+cook total" is relaxed for an owner-approved, clearly labelled **Auto** mode, with Manual always available. Precedence per step:

1. Moderator-authored exact `(stepOrder, servings, spiceLevel)` preset. Unchanged and never overridden.
2. A duration stated in the step text (for example "simmer 20 minutes", "10-15 min"; ranges use the upper bound; capped at 3 hours).
3. A share of the remaining recipe time, weighted by step length, whole minutes, minimum one minute. The total is the selected-serving backend estimate when present, otherwise authored prep + cook. Shown as ESTIMATED.

Prep minutes go to prep-like steps and cook minutes to cooking steps (classified from the step text; unclear steps count as prep until the first cooking step), and step-text durations are taken out of their pool first. Auto mode starts the step timer as the step opens (Start cooking and Next Step). A running or paused timer is never replaced; a finished one is cleared first. Manual mode never auto-starts. No moderator input is required and no backend or schema change is involved. The estimate is never an authoritative preset. The per-step prep/cook flag and parallel step timers are not approved and are deferred.

### 12.2 Two-way serving-time scaling (amends section 11.1 and 11.2)

Policy identifier, response schema, DTO keys, source labels and the 4x ratio and 2880-minute limits are unchanged. For `s != b` under the default `heuristic` policy, with integer arithmetic only:

```text
delta = floor((2 * x * |s - b| + m * b) / (2 * m * b))      // x * |s - b| / (m * b), rounded half-up to a minute
x' = s > b ? x + delta : x - delta
prep: m = 2 (half the proportional change)     cook: m = 4 (a quarter)
```

Results are whole minutes with no 5-minute rounding, so each extra serving changes the time smoothly (an earlier 5-minute ceiling version made the time jump and then stay flat and was replaced on 2026-10-19). Reductions never exceed half the prep time or a quarter of the cook time. `s == b` returns the authored baseline. Policy modes: `heuristic` scales prep and cook; new `prep_only` scales prep only and holds cook at the authored value; `authored_only` returns the baseline at or below base servings and `moderator_disabled` above; `reviewed_batch` replaces cook with `ceil(s / servingsPerBatch) * minutesPerBatch` for any `s != b`. `prep_only` is the only new moderator control and is selectable in the existing time-policy dropdown. Heuristic results are labelled ESTIMATED with a scaled-estimate caveat. Existing saved policies remain valid; a saved `reviewed_batch` rule now also scales below base servings. Mobile requests and displays estimates for any `s != b`.

### 12.3 Paths and evidence

Source: `apps/api/src/modules/recipes/{recipe.model,recipe.validation,recipe.service}.js`; `apps/admin/src/recipeAuthoring/RecipeAuthoringSteps.jsx`; `apps/mobile/src/{screens/CookModeScreen,screens/RecipeDetailScreen,api/recipeService,utils/autoStepTimer}.js`. Tests: `apps/api/test/{recipe-service,recipe-routes}.test.js`, `apps/admin/test/recipeTimeEstimatePreview.test.js`, `apps/mobile/__tests__/{autoStepTimer,cookModeInteraction,recipeDetailStaticAudit}.test.js`.

Local evidence 2026-10-19 (TESTS PASS only, not review or runtime): API recipe suites 394 of 395 pass, 0 fail (one skipped); admin time and authoring suites 61 of 61; mobile Cook Mode, Recipe Detail, timer and recipe-service suites 345 of 345. Not run: live API with the flag enabled, Moderator browser, iPhone and accessibility acceptance, representative real-recipe review.

### 12.4 Gates still open

`COOKING_AUTO1_SERVING_TIME_ENABLED` stays unset in shared and live environments until the owner reviews representative real recipes, marking oven-style recipes `prep_only`. Per-recipe time table, parallel step timers, Cook Mode recovery and auth idle policy remain deferred per sections 7 and 8.

### 12.5 Concurrent step timers (owner approved 2026-10-19; amends 12.1)

Cook Mode keeps one timer per step instead of one timer for the whole screen, so a step's timer keeps running when the user moves on. Rules:

- Tapping Next starts the new step's timer (Auto mode) and leaves every earlier timer running. Earlier timers are shown as chips ("Step 1 · 09:00") and a chip jumps to its step, where Pause/Resume/Reset apply to that step's timer only.
- At most 4 timers may be running or paused at once. A fifth is not started and a message says so. Finished timers do not count and stay as "Done" chips until reset.
- A step that already has a timer (running, paused or finished) is never restarted by Back/Next. A timer started on the prep screen belongs to step 1.
- Each completion is announced as "Step N timer complete". Leaving Cook Mode while any timer is active asks once to discard all timers. Absolute end times and AppState reconciliation are unchanged.
- Not persisted. Recovery after the process is killed remains the deferred section 7 work.
