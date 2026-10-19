# COOKING-AUTO1 Slice 5B.2 - approved private staged publication

Date: 2026-10-17 (Asia/Singapore). Owner decision: **Save Spice Draft -> Approve -> Publish Spice Changes**. Source implementation and exact ownership approved in this session. This section supersedes earlier statements that persistence is unapproved; the historical Slice 5A/proposal text below is preserved. October 14's frozen contract and Cooking schemaVersion 1 remain unchanged.

## 2026-10-18 R4 Moderator integration scope amendment

The owner authorized controlled V1 integration of the Cooking R4 Moderator workflow. This amendment supersedes only the single-target-level Moderator-panel limitation in Private lifecycle v1, §28. The Moderator may request all supported nonbaseline spice levels in one preview, inspect and edit each returned level independently, save the complete work as a private draft, approve it, and explicitly publish Spice Changes. Visible `Extreme` maps to the existing `extra_hot` value.

The integration allowlist is exactly `apps/admin/src/recipeApi.js`, `apps/admin/src/recipeAuthoring/RecipeAuthoringSteps.jsx`, `apps/admin/src/recipeAuthoring/recipeAuthoring.css`, `apps/admin/src/recipeAuthoring/recipeAuthoringModel.js`, `apps/admin/src/recipeAuthoring/recipeAuthoringState.js`, and `apps/admin/src/recipeAuthoring/useRecipeAuthoring.js`. Apply only reviewed missing R4 hunks and preserve unrelated dirty work. `RecipeReview.jsx`, API backend, Mobile, migrations, package manifests, and serving-time estimator activation are outside this amendment. Existing preview policy, private-draft ownership, draft-version and Recipe-revision CAS, Mongo majority transaction/recovery semantics, publication validation, and all frozen Recipe contracts remain unchanged. No spice multiplier or cooking-time formula is added; the serving-time feature flag remains disabled.

The existing `apps/admin/test/recipeSpiceDraft.test.js` remains the R4 acceptance test using the API source in the same checkout. Its candidate-only external-worktree selector is not part of this integration. The API contract test may receive only the local-module URL adaptation required to exercise the actual `recipeOptions.js` dependency; assertions remain unchanged.

## Private lifecycle v1

Suggestions retain `spice-suggestions-v1` and the approved Slice 5A arithmetic. No new heat inference, unit conversion, whole-item rounding or timer generation. Only supported marked numeric usages can receive finite positive moderator-entered quantity overrides, in the original unit. None removes marked rows and needs explicit removal review. Legacy unprofiled anchors require explicit baseline confirmation; timer-only/null and none anchors remain unsupported. Existing authored alternative levels cannot be replaced.

Storage is a separate `recipe_spice_drafts` collection, not a Recipe field or populate path. Each document belongs to its creating moderator; another account cannot list/read/edit/approve/publish it. Existing CATALOG_WRITE is required (read-only admins and consumers are denied). Staff attribution comes from authenticated identity. Drafts contain source Recipe ID/updatedAt/internal __v (null means legacy missing version), generated request/snapshot, preview digest, original-unit overrides, server-validated complete alternatives, review digest, explicit version, review/approval state and immutable publication receipt. No TTL. No client full lists, status, attribution or approval metadata are accepted.

States: `needs_review` -> `approved` -> `published`. Saves increment draft version and invalidate approval. All mutations use draft-version CAS; published history is immutable. Source Recipe edits make pending drafts stale. Old drafts may be inspected, but require explicit regeneration into a new draft against the current saved Recipe; no automatic rebasing. Reopening a draft restores its selections, backend warnings, quantities and overrides, independently of the ordinary Recipe form.

Save, approval and publication regenerate with current catalog data and compare digests. Approval binds the exact saved alternatives/overrides to a review digest and requires every target level, all warnings, None removals and any new baseline to be acknowledged. Unsupported or protected targets reject the entire draft, never a partial list. Ingredient activity, complete-list validation, spice enums, usage identity and authored timer references are rechecked. Publication accepts only the exact approved digest/version with `confirmPublication:true`.

Staff-only private/no-store endpoints under `/api/v1/recipes/:recipeId/spice-drafts`:

- GET /: list this moderator's latest 50 drafts (older IDs remain directly retrievable).
- POST /: save `{previewInput,previewDigest,overrides}`; IDs/timestamps/reviewDigest are server-owned.
- GET /:draftId: restore a private draft and current stale indication.
- PATCH /:draftId: same content plus `expectedVersion`; reset approval.
- POST /:draftId/approve: `{expectedVersion,reviewDigest,reviewedLevels,acknowledgeWarnings:true,confirmRemovals?,confirmBaseline?}`.
- POST /:draftId/publish: `{expectedVersion,reviewDigest,confirmPublication:true}`; returns private receipt plus authoritative staff Recipe.

Only explicit publication appends the approved complete alternatives through existing Recipe update validation, expectedUpdatedAt, internal __v CAS and strictly increasing updatedAt. Default ingredients, existing alternatives, instruction order, nutrition, authored timers, servings and publication status remain unchanged. Applying to a Draft does not publish it; normal recipe readiness/publication remains mandatory. Public serializers/readers never load the sidecar; Shopping List and Mobile keep their existing authored-list resolution.

Publication requires a Mongo transaction (primary, snapshot read concern, majority write concern) containing both Recipe update and immutable draft receipt. There is NO independent-write fallback. Unsupported transactions fail closed. Uncertain commit acknowledgement returns a recoverable 503; GET or the identical publish retry reconciles via receipt (input draft version and digest), without repeating a committed Recipe update. Mismatched retries conflict. A later Recipe edit does not invalidate the historical receipt.

Historical private receipts remain readable/retryable by their owner after Recipe archival; this never permits a new publication to an inactive Recipe. Reopening a published receipt refreshes the Moderator's authoritative Recipe snapshot only if its ordinary form has no unsaved changes. Dirty form work is retained. The current Moderator panel stages one target level per draft; API multi-level drafts remain inspectable but cannot be edited/approved from that single-level panel.

## Exact implementation scope and sequence

Ownership confirmed before writes. Backend first: new `apps/api/src/modules/recipes/recipe-spice-draft.{model,repository,service}.js`; existing `recipe.validation.js`, `recipe.repository.js`, `recipe.service.js`, `recipe.controller.js`, `recipe.routes.js` in that directory; new `apps/api/test/recipe-spice-draft.test.js`. Existing generator/model/serializer and the approved recipe test files are reserved if required; no change to their behavior is planned.

Then Moderator: `apps/admin/src/recipeApi.js`, `apps/admin/src/recipeAuthoring/RecipeAuthoringSteps.jsx`, `useRecipeAuthoring.js`, `recipeAuthoringModel.js`, `recipeAuthoringState.js`, `RecipeReview.jsx`, `recipeAuthoring.css`; approved existing authoring tests and new `apps/admin/test/recipeSpiceDraft.test.js`. Ordinary Recipe PATCH bodies must never carry staged content. Explicit publication requires a visible confirmation explaining consumer availability, including that a Draft Recipe stays private.

This document is the only contract write. No Mobile/authentication/session/serving-time changes. Backend and Moderator are implemented sequentially, not by concurrent sessions.

## Isolated persistence and release gates

The new model sets autoCreate=false and autoIndex=false. Required future provisioning: collection `recipe_spice_drafts`, built-in unique `_id`, nonunique `{recipeId:1,createdBy:1,updatedAt:-1,_id:-1}` lookup index. Collection/index creation is NOT executed or authorized by this slice. Existing required-index configuration is not changed. No database was accessed for source tests.

Before runtime acceptance, approve an isolated authenticated API plus isolated Mongo replica set with separately provisioned collection/index, suitable least-privilege transaction permissions and sanitized representative recipes/Ingredients/staff accounts. Verify concurrent Recipe/draft CAS, duplicate publication, abort rollback, lost commit response reconciliation, Ingredient archival/deactivation, public non-exposure, Shopping List selection and Draft readiness. Mocked tests establish source/control-flow behavior only; they do not prove Mongo atomicity. Browser visual QA, real authenticated runtime, owner acceptance and any release/deployment remain separate pending gates. Slice 4 public time estimation stays disabled.

---

# Historical Slice 5A approval (superseded only by the narrow 5B.2 scope above)

Date: 2026-10-17 (Asia/Singapore)
**State: SLICE 5A STAFF PREVIEW APPROVED; PERSISTENCE AND PUBLIC EXPOSURE NOT APPROVED.**

The owner approved only the nonpersisting backend preview and confirmed exclusive ownership of all eight paths below. These refinements supersede conflicting original proposal terms for Slice 5A. The full original temporary proposal follows verbatim as historical material: its approval, persistence, publication, overrides, private model/provenance and Moderator stages are not authorized. The frozen October 14 contract and broader AUTO1 draft remain unchanged.

## Approved behavior and interface

POST /api/v1/recipes/:recipeId/spice-automation/preview requires existing authentication and CATALOG_WRITE before recipe lookup. Saved Draft/Published recipes only; missing/inactive recipes return 404 RECIPE_NOT_FOUND. Invalid identities/anchor return 400 VALIDATION_ERROR; a stale/missing revision returns 409 RECIPE_STALE. Responses use private, no-store. The endpoint never creates, updates, publishes or mutates a recipe and creates no index.

Strict body: {schemaVersion:1, policyVersion:'spice-suggestions-v1', expectedUpdatedAt, baseSpiceLevel?, heatUsages:[{usageIndex,ingredientId}], targetLevels}. No query parameters, overrides, full lists, approval flags, provenance or caller attribution are accepted. Heat usages are unique indices 0-49 (1-50 marked usages); targets are 1-4 unique canonical nondefault levels. Usage identity includes recipe ID, normalized current revision, original index and ingredient ID. Duplicate Ingredient IDs at separate indices are independent. The unfiltered staff snapshot is used, not consumer-filtered indices.

Authorization follows the existing capability map: moderators have CATALOG_WRITE; ordinary users and read-only admins receive 403 before recipe lookup. Authentication/capability modules are unchanged.

Current non-null default is authoritative. An explicit anchor must match it. Legacy unprofiled recipes can use an explicit preview-only non-none anchor; outputs require review and nothing is saved. Missing anchor, default none, unsafe data and timer-only null-level profiles produce unsupported candidates. No zero denominator, added heat source or timer remapping is inferred.

Weights: mild=1, medium=2, hot=3, extra_hot=4. Only designated usages receive baseQuantity * targetWeight / defaultLevelWeight recommendations. These are recipe-relative starting suggestions, never scientific heat equivalence. No Ingredient category/name inference, unit conversion, cross-chili equivalence or note parsing. All unmarked canonical usage fields, including omitted/null values, are preserved.

Existing validation accepts positive finite fractional quantities in every measurable canonical unit. The original proposal's integer-only discrete rejection is NOT adopted. Fractional piece/clove/slice/can/pack/bunch/pinch suggestions remain available with requires_moderator_review warnings; no rounding to whole items occurs. Use exact decimal-rational arithmetic with final six-decimal half-up precision, including exponent-form inputs; output quantity text has no unnecessary zero padding. Overflow or rounded-to-zero recommendations are unsupported, never clamped. Marked toTaste has no invented dose; unmarked toTaste remains quantity-free. Unknown units or invalid baseline quantities are unsupported.

The optional none candidate omits marked usages, explicitly lists each removal, and always requires moderator review of heat coverage and flavor/structure impact. It never saves, confirms, substitutes or modifies the recipe. An empty complete list is unsupported. Future persistence confirmation belongs to a separate approval.

Statuses: suggested, requires_moderator_review, unsupported, already_authored. Suggested remains unreviewed preview. Existing complete alternatives are protected and returned unchanged; they are never merged, overwritten or replaced. Unsupported candidates return ingredients:null, not a guessed or partial complete list. Current usage count, unit/quantity and ingredient activity constraints apply.

Response data.spiceSuggestions: schemaVersion, policyVersion, recipeId, recipeUpdatedAt, baseSpiceLevel, baseContextHash, heatUsages (with server-derived usageKey), candidates, caution, persistenceAllowed:false and previewDigest. Each candidate has spiceLevel/status/reason/ingredients/changes/warnings. Changes carry usage identity, original/recommended quantity, concise recommendedQuantityText, original unit, action and warnings. Staff usage lists project only ingredientId/quantity/unit/note/optional; populated Ingredient internals and private Recipe fields are omitted. previewDigest provides deterministic comparison evidence only; it is not an approval token or saved review state.

## Exact approved write scope

- apps/api/src/modules/recipes/recipe-spice-automation.service.js (new)
- apps/api/src/modules/recipes/recipe.validation.js
- apps/api/src/modules/recipes/recipe.controller.js
- apps/api/src/modules/recipes/recipe.routes.js
- apps/api/test/recipe-spice-automation.test.js (new)
- apps/api/test/recipe-validation.test.js
- apps/api/test/recipe-routes.test.js
- docs/milestones/COOKING-AUTO1-slice5-spice-automation-proposal.md (this document)

No model/repository/serializer/existing recipe.service.js, Moderator, Mobile, Shopping, auth/session or Slice 4 estimator writes. Cooking v1, existing alternatives, timer presets, default ingredients, nutrition and public selection behavior remain unchanged. No shared Mongo access, migrations, installs, commits or deployment.

## Remaining unapproved Slice 5B decisions

Moderator UI, practical adjustments/overrides, explicit approve/reject, digest-based review acceptance, saving approved complete alternatives, provenance/model storage and Published-recipe release behavior require separate approval and ownership. Neither later-stage allowlists nor speculative persistence behavior in the original text below are activated. Actual-recipe and authenticated isolated-runtime review remain separate gates.

---

# Original temporary proposal - retained verbatim; refinements above take precedence

# COOKING-AUTO1 Slice 5 - proposed narrow contract

Date: 2026-10-17 (Asia/Singapore)
Status: PROPOSAL ONLY. No Slice 5 implementation or source ownership is approved.
Proposed repository amendment: append section 12 to docs/milestones/COOKING-AUTO1-automation-and-sessions-amendment.md after approval and ownership confirmation. Preserve sections 0-11 and the frozen October 14 document.

## 1. Compatibility and scope

Policy identifier: spice-suggestions-v1; suggestion DTO schemaVersion: 1.
Keep Recipe.cooking.schemaVersion=1 and all existing complete authored alternatives and public DTO shapes. No v2 cooking schema, runtime consumer generation, Ingredient heat taxonomy, migration, new index or mobile design change in this slice.
This narrowly replaces the draft section 2 suggestion of a cooking v2 extension with a staff-only automation sidecar and materialized approved v1 alternatives. This choice needs owner approval.
Existing authored alternatives take priority. Preview cannot overwrite, merge into or silently replace any existing alternative level, including a previously approved generated level. Existing editor remains available for deliberate edits; automatic regeneration/replacement of stored levels is deferred.
No serving-time, nutrition, substitution, session-recovery, authentication or timer-estimation change.

## 2. Heat-adjustable usage identity

Only a moderator can identify heat contributors. Never inspect Ingredient category/name/notes to infer heat.
Identity is (recipeId, expectedUpdatedAt, zero-based default ingredient usageIndex, ingredientId). Duplicate ingredient IDs at different indices are distinct. The server verifies all four parts and derives a usageKey SHA256 over their canonical representation.
The key is stable within one saved recipe revision, not across reorders/edits. No stable IDs are added to every ingredient and no migration is needed. An index or ingredient ID alone is insufficient.
Preview uses a saved Draft or saved Published recipe; unsaved form edits must be saved through existing authoring controls before requesting it. It reads the unfiltered staff snapshot, never consumer-filtered row indices.
Review input selects 1-50 unique usages and 1-4 unique nondefault target levels. A mismatch, duplicate, stale revision or unsupported snapshot is rejected before generation.
Use the existing non-null authored default spice level as anchor. An unprofiled recipe may receive a moderator-selected non-none anchor at approval if it has no existing timers. A timer-only profile with null-level presets must first be manually reviewed using existing authoring controls; the engine never remaps its timers. A default of none cannot seed positive heat: no reverse inference or invented reference dose is allowed.

## 3. Proposed exact quantity rules requiring owner approval

Ordinal recipe-relative weights: none=0, mild=1, medium=2, hot=3, extra_hot=4.
For a positive target weight and a selected numeric usage:
recommendedQuantity = baseUsage.quantity * targetWeight / baseLevelWeight.
The denominator is the explicitly authored or moderator-selected non-none base level. This preserves the default recipe, rather than treating every baseline as medium.
These weights are deterministic starting suggestions within one recipe. They are not Scoville values, universal heat equivalence, or promises that sensory heat is linear. No cross-ingredient or cross-unit conversion occurs.
The default ingredient list is never rewritten. A complete candidate is copied from that list and only marked usages are adjusted. Unmarked IDs, quantities, units, order, notes and optionality remain exactly unchanged.

For g, kg, lb, oz, ml, l, tsp, tbsp and cup, compute from the canonical decimal representation of the stored finite number using integer/rational arithmetic. Round only the generated final quantity to 6 decimal places in the ORIGINAL unit, decimal half-up. Do not round the factor first. If the rounded result is zero or cannot be represented as a finite positive JSON number, the candidate needs a manual override; never clamp it upward.
For piece, clove, slice, can, pack, bunch and pinch, suggest only an exact positive integer result; otherwise needs_override. Do not round a fractional clove or can to a whole item automatically.
A marked toTaste usage remains quantity-free and blocks positive-level numeric generation for that candidate. It requires existing manual alternative authoring; never supply a number, convert its unit or parse its note. Unmarked toTaste usages copy through unchanged.
Manual numeric overrides are allowed only on marked measurable usages, in their ORIGINAL unit, with existing finite-positive quantity validation. They are not silently rounded to the recommendation precision. Unit, ingredient, optionality, note or non-heat changes require the existing complete-alternative editor.

Example: baseline medium, chili 2 g plus unmarked garlic 4 clove -> mild chili 1 g; hot 3 g; extra_hot 4 g; garlic remains 4 clove for every suggestion. Baseline hot, chili 2 g -> mild 0.666667 g; medium 1.333333 g; extra_hot 2.666667 g. These are synthetic arithmetic examples, not validated recipes.

## 4. The none level

None is opt-in and requires confirmNoneRemovesAllMarkedHeat=true: the moderator confirms the marked usages cover all added heat and reviews the consequences of removing those entire ingredient usages, including carrier oil/sauce/flavor.
For that candidate only, omit every marked usage. Never store zero quantities or replace it with a guessed substitute. Preserve all unmarked usages exactly.
Reject an empty complete list, unavailable ingredients, or other existing usage validation failures. None is a reviewed recipe label, not a guarantee of zero capsaicin or absence of all possible heat.
Without that confirmation, none is unavailable for automatic suggestion; manually authored none alternatives remain valid and protected.

## 5. Suggestions, overrides and review

Preview state is transient: suggested, needs_override, unavailable or protected_existing. These are not consumer-offered levels and are never saved as pending alternatives.
Each eligible candidate includes a complete ingredient list, per-usage base/recommended/final quantities, explicit overrides, omissions, warnings, policy version and reviewDigest. Recommended values remain identifiable after override.
A candidate with any unresolved usage or validation issue cannot be approved. Nothing is approved by default.
Review digest binds policy version, recipe ID/revision, base context, base level, marked usage identities, requested targets, overrides, none confirmation and exact candidate lists. Rejection/closing discards the proposal. Relevant edits invalidate the preview synchronously; late responses cannot restore it.
Approval requires explicit selected levels and confirmReviewed=true. The server reloads the current recipe, checks revision, regenerates from the same inputs, compares the digest, validates every selected complete list and current ingredient eligibility, and atomically adds only those levels to cooking.spiceAlternatives via existing expectedUpdatedAt/__v CAS. Never trust client-supplied complete lists or reviewer attribution.
Preserve existing alternatives and stepTimers exactly. A conflicting existing target is protected and cannot be approved over. Failed validation or CAS changes nothing. Requests against archived/ineligible records do not apply suggestions.
Draft approval stays Draft. Approval on an already Published recipe changes the available levels immediately after the successful explicit save, following existing published-edit semantics; it is not an auto-publish operation. This immediate-visibility policy is an owner decision.

## 6. Provenance and backward compatibility (later approval stage)

Optional private Recipe.spiceAutomation schemaVersion=1 stores current valid heat markings, per-approved-level policy/input/recommended/override data, acceptedAt and server-derived acceptedBy, reviewed source revision, baseContextHash and finalVariantHash. The server owns these fields; ordinary create/PATCH cannot spoof them.
Base context includes ordered default usages, servings, instructions and default spice level; variant hash binds the final complete approved list. Existing generic updates clear automation provenance for affected levels/context and require the existing explicit cooking re-review; they never falsely retain an old generated/reviewed badge. Existing complete alternatives are not deleted or dynamically regenerated.
Staff DTO exposes authored versus generated_reviewed origin and review details without client-supplied attribution. Legacy alternatives without metadata are authored_legacy, not unreviewed, and stay selectable.
Consumer DTO and cooking resolver remain v1. Only approved materialized lists reach Recipe Details, Cook Mode or Shopping import; the existing selected-serving scale and revision checks operate after list resolution. No pending metadata is public. A consumer provenance badge would be a separate mobile amendment, not implicit scope.
The existing inactive-ingredient filtering, archive dependency coverage, publish/restore validation, default-list nutrition limitation and exact timer matching remain authoritative. No new timer presets are generated for new levels.

## 7. Proposed endpoints

POST /api/v1/recipes/:recipeId/spice-automation/preview
Authenticated CATALOG_WRITE; strict body:
{schemaVersion:1, policyVersion:'spice-suggestions-v1', expectedUpdatedAt, baseSpiceLevel, heatUsages:[{usageIndex,ingredientId}], targetLevels, overrides:[{spiceLevel,usageIndex,ingredientId,quantity}], confirmNoneRemovesAllMarkedHeat:false|true}.
Response data.spiceSuggestions has schemaVersion/policyVersion, recipeId, recipeUpdatedAt, baseContextHash, baseSpiceLevel, heatUsages with server usageKeys, candidates and reviewDigest. Field-by-field staff-only projection; private, no-store. Pure generation plus repository/ingredient reads; no persistence, auth/session writes, catalog writes or new indexes.

Later: POST /api/v1/recipes/:recipeId/spice-automation/approve
Same strict preview inputs plus reviewDigest, approvedLevels and confirmReviewed:true. Reject caller provenance or complete-list inputs. Server applies the validated result through the existing CAS write. No model/save/approval route is included in the first backend preview slice.

Errors: existing 401/403 authorization; 400 VALIDATION_ERROR for malformed inputs; 404 RECIPE_NOT_FOUND; 409 RECIPE_STALE for revision mismatch; 409 RECIPE_SPICE_REVIEW_STALE for digest/input mismatch; 409 RECIPE_SPICE_LEVEL_PROTECTED for existing target replacement. Domain limitations are explicit unavailable/needs_override candidate reasons, never fabricated values.

## 8. Exact sequential proposed write allowlists - not yet reserved

Documentation, after ownership confirmation:
- docs/milestones/COOKING-AUTO1-automation-and-sessions-amendment.md (append section 12 only; frozen original unchanged).

Stage A - first backend slice: read-only preview only (4 production files):
- apps/api/src/modules/recipes/recipe-spice-automation.service.js (NEW; isolated pure generator plus saved-snapshot read/preview; reuses existing repository and Ingredient lookup APIs).
- apps/api/src/modules/recipes/recipe.validation.js (strict preview schema; reuse current canonical ingredient/cooking validation).
- apps/api/src/modules/recipes/recipe.controller.js (explicit staff DTO projection).
- apps/api/src/modules/recipes/recipe.routes.js (authenticated capability-checked preview route).
Tests written:
- apps/api/test/recipe-spice-automation.test.js (NEW).
- apps/api/test/recipe-validation.test.js.
- apps/api/test/recipe-routes.test.js.
No recipe model, repository, serializer, recipe.service.js, Shopping, mobile or Moderator production writes in Stage A. In particular, the Slice 4 estimator source need not be edited.

Stage B - later backend approval/persistence, separate reservation:
- Stage A's four production paths.
- apps/api/src/modules/recipes/recipe.model.js.
- apps/api/src/modules/recipes/recipe.service.js (integration with existing update/provenance/CAS path only; serving-time functions unchanged).
- apps/api/src/modules/recipes/recipe.serializer.js (staff-only metadata).
Test additions/writes: the Stage A three test paths plus apps/api/test/recipe-model.test.js, apps/api/test/recipe-service.test.js and apps/api/test/recipe-authoring.test.js.
Existing repository.updateById suffices; no repository/index change is proposed. Stop and name any concrete new dependency before widening scope.

Stage C - Moderator, after the verified backend interface and separate reservation:
- apps/admin/src/recipeApi.js.
- apps/admin/src/recipeAuthoring/recipeAuthoringModel.js.
- apps/admin/src/recipeAuthoring/recipeAuthoringState.js.
- apps/admin/src/recipeAuthoring/RecipeAuthoringSteps.jsx.
- apps/admin/src/recipeAuthoring/RecipeReview.jsx.
- apps/admin/src/recipeAuthoring/useRecipeAuthoring.js.
- apps/admin/src/recipeAuthoring/recipeAuthoring.css.
Tests written:
- apps/admin/test/recipeSpiceAutomation.test.js (NEW).
- apps/admin/test/recipeAuthoringModel.test.js.
- apps/admin/test/recipeAuthoringState.test.js.
- apps/admin/test/recipeAuthoringApiContract.test.js.

Existing Shopping/mobile cooking tests may run as regressions without edits; no Shopping or mobile source/test write is proposed. No concurrent API/Moderator writers. Capture hashes/status before each reserved stage and verify unrelated tracked/untracked files and index afterward.

## 9. Implementation/acceptance gates

First approval authorizes Stage A only: rule/schema agreement plus exact documentation/Stage A path ownership, followed by preview implementation and mocked/offline tests. It does not authorize applying variants or consumer release.
Stage A tests cover duplicate usages and reorder/revision rejection; all anchor/target ratios and six-place half-up rounding; discrete/toTaste limitations; none omissions; unchanged non-heat rows; overrides; protected existing alternatives; complete-list/activity limits; old profiles; authorization; nonpersisting preview and malformed DTO protection.
Stage B requires separate approval/reservation and tests spoofed provenance, review mismatch, current ingredient activity, CAS, save/reload, unchanged existing lists/timers, legacy behavior and dependent-field edits. Stage C tests actual backend/client agreement, explicit per-level review, override labels, no duplicate requests, stale recipe/account/form guards and existing authoring actions.
Actual-recipe/equipment review is required before treating these suggested ratios as product-validated. No approved actual catalog or isolated authenticated environment currently exists; that gate is not satisfied by synthetic arithmetic tests. No shared Mongo use, installs, migrations, commits or deployment are authorized. Slice 4 remains unchanged and disabled.

## 10. Owner decisions required

1. Approve or replace weights 0/1/2/3/4 normalized to the explicit base level; six-decimal half-up rounding; integer-only discrete-unit suggestions; numeric automation unavailable for marked toTaste.
2. Approve opt-in none-by-removal and its coverage/flavor warning, or leave none exclusively manual.
3. Approve preserving cooking v1 and public DTOs, with later private spiceAutomation provenance instead of a cooking v2 schema; all existing alternative levels protected from automatic replacement.
4. Approve saved-snapshot preview, explicit digest-bound approval, no inferred heat from baseline none, and manual review of timer-only profiles.
5. Decide whether approval on a Published recipe should immediately add offered levels under current edit semantics, or require a separate publication workflow (the latter is additional scope, not assumed).
6. Approve Stage A preview-only scope and reserve its exact documentation/source/test paths. Later approval/persistence and Moderator paths require their own stage reservation.

No repository file has been edited by this proposal. No implementation or test-pass claim is made for Slice 5.
