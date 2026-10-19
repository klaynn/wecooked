# WeCooked — Cooking Backend Frozen Contract

**Source:** Product-approved Cooking Backend contract supplied in WeCooked project conversation, 2026-10-14.

**Status:** FROZEN — READY FOR BACKEND IMPLEMENTATION. This is an exported copy of the approved chat handoff; it has **not** been committed to any WeCooked Git worktree. Exact repository placement and any required exact-path amendment must be performed deliberately before implementation.

**Backend baseline:** `887784a72a9966f841ae239cc985933a5597fef7`

**Consolidated mobile baseline (separate):** `ddf66970a6b46966b3e90750ca3ae97499f2b90f`

The approved spice decision closes the product blocker. These contracts treat serving controls, spice selection, and authored timers as **new WeCooked features** styled after `WECOOKEDD@4ffd47d`; they do not claim those controls exist in the pinned teammate screens. No implementation or worktree change occurred at the contract-freeze stage.

## 1. Recipe storage and reads

Keep `Recipe.ingredients` as the **complete default-level list**. Add one optional embedded `cooking` object:

```json
{
  "schemaVersion": 1,
  "defaultSpiceLevel": "medium",
  "spiceAlternatives": [
    {
      "spiceLevel": "hot",
      "ingredients": [
        {
          "ingredientId": "<canonical Ingredient ObjectId>",
          "quantity": 2,
          "unit": "tsp",
          "note": null,
          "optional": false
        }
      ]
    }
  ],
  "stepTimers": [
    {
      "stepOrder": 2,
      "servings": 4,
      "spiceLevel": "hot",
      "durationSeconds": 900
    }
  ]
}
```

Each alternative `ingredients` array is a **complete replacement list**, never a delta merged with the default. It uses the existing canonical usage validation and unit set: 1–50 usages, active Ingredient references at authoring/publish/restore, positive finite quantities for measurable units, and no quantity for `toTaste`. Repeated Ingredient IDs remain valid usages. `defaultSpiceLevel` and unique alternative levels come only from `none`, `mild`, `medium`, `hot`, `extra_hot`; an alternative cannot repeat the default.

`cooking` absent or `null` means an old, unprofiled recipe: no spice picker and no authored timers. A timer-only object uses `defaultSpiceLevel: null`, no alternatives, and `spiceLevel: null` in its presets. A profiled recipe requires every preset’s spice level to be one of its authored levels. Preset tuples `(stepOrder, servings, spiceLevel)` are unique; `stepOrder` references the current **1-based** instructions, servings are integers **1–100**, and duration is an integer **1–10,800 seconds**. There is no inferred timer formula.

Authenticated `GET /api/v1/recipes/:recipeId` adds `cooking` to the Recipe **detail** payload. The existing `ingredients` field remains the default list, so older clients continue to display it. Alternative lists serialize with the same public ingredient summary shape as the default list. List endpoints need no cooking projection. Staff detail and save responses include the authored object for exact save/reload.

If an alternative later has an inactive required Ingredient, omit that level and its presets from the consumer detail response; reject an attempted import for it. Filter inactive optional usages as the current default-list policy does. Staff retain the full authored data for repair. A missing required default Ingredient retains the existing Recipe visibility rule. Extend the active Ingredient archive dependency query to cover alternative lists.

Existing sourced `nutrition` remains the default list’s per-serving data. A client selecting a nondefault level must not present it as that alternative’s nutrition. No nutrition, duplicate-fingerprint, or cooking-duration estimate is generated. The existing duplicate fingerprint continues to use the default ingredients and ordered instructions.

## 2. Authoring and Recipe revisions

Moderator `POST /recipes`, `POST /recipes/drafts`, and `PATCH /recipes/:recipeId` accept the complete `cooking` object. PATCH omission preserves it; `cooking: null` clears it. A draft may omit cooking, but any cooking object it saves must be internally complete. Publishing and restoring recheck all authored lists, step references, presets, and active Ingredient references alongside existing publish checks.

A PATCH that changes `ingredients`, `servings`, or `instructions`/`steps` on a profiled Recipe must include `cooking` in the **same request**, either reaffirmed and revalidated or cleared. Otherwise return `409 RECIPE_COOKING_REVIEW_REQUIRED`. Persist the merged base fields and cooking object in one Recipe update; a failed validation leaves the document unchanged. Moderator cooking writes require the existing `expectedUpdatedAt`.

The existing internal `__v` compare-and-swap remains mandatory on update, publish, archive, and restore. Make `updatedAt` **strictly increase on every successful Recipe write**, including writes within the same millisecond: set it to at least one millisecond later than the loaded value, with Mongoose automatic update timestamps disabled for those explicit writes. The existing `expectedUpdatedAt` then remains a reliable client precondition without adding a new public revision format. A failed compare-and-swap returns `409 RECIPE_EDIT_CONFLICT`. Duplicate review and publish readiness continue to bind to the current Recipe revision.

## 3. Consumer selection and Shopping List

The selected level resolves to exactly one complete server-authored list. Scale each measurable quantity as `authoredQuantity × selectedServings / authoredBaseServings`; retain its unit, note, optional status, and usage order. `toTaste` stays quantity-free. Reject an unavailable base serving count or nonfinite/nonpositive scaled result; do not round an authoritative stored Shopping List quantity or convert units.

Extend the existing authenticated `POST /api/v1/shopping-list/v2/recipes/:recipeId` with these exact body forms:

```json
{}
```

```json
{
  "servings": 6,
  "spiceLevel": "hot",
  "expectedRecipeUpdatedAt": "<detail Recipe updatedAt>"
}
```

An empty/absent body retains today’s **default-list, base-serving** import, including for profiled recipes. A nonempty body requires `servings` and `expectedRecipeUpdatedAt`; `spiceLevel` is required for a profiled Recipe and must be omitted for an unprofiled one. The server checks visibility and the revision, resolves and scales one Recipe snapshot, then applies that immutable payload through SHOP5’s existing user ownership, ingredient-and-unit merge, one additive retry, item limits, and recipe-ID provenance. A Shopping List retry reapplies the same validated snapshot; it does not accept client ingredient rows. The v1 route is unchanged.

Exact new failure cases are `400 VALIDATION_ERROR` for malformed values, `400 RECIPE_SPICE_LEVEL_NOT_OFFERED`, `409 RECIPE_SPICE_LEVEL_UNAVAILABLE`, `409 RECIPE_STALE` for the selected-import revision mismatch, `422 RECIPE_SERVINGS_UNAVAILABLE`, and `422 RECIPE_QUANTITY_UNSCALABLE`. Existing `RECIPE_NOT_FOUND`, `SHOPPING_LIST_STALE`, limit, and provenance errors retain their behavior. Authentication runs before Recipe lookup.

## Verification required during implementation

Focused tests must cover all five levels and complete-list replacement; duplicate/malformed levels and timer tuples; default versus alternative serialization; inactive required/optional Ingredients; save/reload and dependent-field revalidation; publish/restore; unchanged duplicate fingerprint and sourced nutrition; exact timer matching with manual fallback; 1–100 scaling and `toTaste`; old v1 and empty-body v2 imports; SHOP5 merge/provenance/limits/one-retry behavior; account isolation; stale Recipe import; and same-millisecond sequential and competing Recipe writes. Include an isolated Mongo concurrency check before claiming runtime atomicity.

## Isolated implementation allowlists

**Backend owner, isolated from `887784a72`:**

Production paths:

```text
apps/api/src/modules/recipes/recipe.model.js
apps/api/src/modules/recipes/recipe.validation.js
apps/api/src/modules/recipes/recipe.service.js
apps/api/src/modules/recipes/recipe.repository.js
apps/api/src/modules/recipes/recipe.serializer.js
apps/api/src/modules/recipes/recipe.controller.js
apps/api/src/modules/shopping-lists/shopping-list.validation.js
apps/api/src/modules/shopping-lists/shopping-list.controller.js
apps/api/src/modules/shopping-lists/shopping-list.service.js
```

Focused test paths:

```text
apps/api/test/recipe-model.test.js
apps/api/test/recipe-validation.test.js
apps/api/test/recipe-update-validators.test.js
apps/api/test/recipe-service.test.js
apps/api/test/recipe-routes.test.js
apps/api/test/recipe-authoring.test.js
apps/api/test/recipe-duplicate.test.js
apps/api/test/shopping-list-validation.test.js
apps/api/test/shopping-list-service.test.js
apps/api/test/shopping-list-routes.test.js
apps/api/test/ingredient-service.test.js
apps/api/test/ingredient-routes.test.js
```

**Moderator owner, separately after the backend contract is available:**

Production paths:

```text
apps/admin/src/recipeApi.js
apps/admin/src/recipeAuthoring/recipeAuthoringModel.js
apps/admin/src/recipeAuthoring/recipeAuthoringState.js
apps/admin/src/recipeAuthoring/RecipeAuthoringSteps.jsx
apps/admin/src/recipeAuthoring/RecipeReview.jsx
apps/admin/src/recipeAuthoring/useRecipeAuthoring.js
apps/admin/src/recipeAuthoring/recipeAuthoring.css
```

Focused test paths:

```text
apps/admin/test/recipeAuthoringModel.test.js
apps/admin/test/recipeAuthoringState.test.js
apps/admin/test/recipeAuthoringApiContract.test.js
apps/admin/test/recipeCatalogFreshness.test.js
apps/admin/test/recipeAuthoringAcknowledgement.test.js
```

The consolidated mobile worktree is outside both allowlists and remains untouched. Backend comes first, moderator save/reload second, and a separately owned mobile extension follows their verified API contract. No migration or new index is required by this optional embedded schema; none is authorized in this step.

## Handoff safety note

This Markdown file is an export of the approved chat contract, not evidence that the contract already exists inside the user's local Git repository. Before implementation, add this document to a deliberately approved repository path and amend the contract allowlist to include the documentation file and any required Ingredient archive-enforcement code path. Do not expand the production allowlist silently. No tests or code implementation are claimed by this export.
