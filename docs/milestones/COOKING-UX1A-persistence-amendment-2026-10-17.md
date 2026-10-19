# COOKING-UX1A — Private Heat-Adjustable Usage Persistence Amendment

**Date:** 2026-10-17  
**Status:** Owner-approved implementation scope  
**Applies to:** Slice 5 Moderator authoring workflow only

## Purpose

The Slice 5 preview uses specific ingredient usages as inputs. This amendment allows moderators to save those usage markings on a recipe so they survive reloads. It does not approve, generate, publish, or expose any spice-level alternatives to consumers.

## Private recipe metadata

Add an optional strict `Recipe.spiceAutomation` object at schema version 1:

```json
{
  "schemaVersion": 1,
  "heatUsages": [
    { "usageIndex": 0, "ingredientId": "<canonical ingredient ObjectId>" }
  ]
}
```

Each row represents one usage in the current ordered default ingredient list. `usageIndex` distinguishes repeated uses of the same ingredient; `ingredientId` binds the mark to the canonical ingredient identity at that position. A changed/reordered ingredient list invalidates every mark. The system never infers heat contribution from ingredient category.

The metadata is private staff-authoring state. It is excluded from consumer detail, list/search, shopping, and other public serializers. Only the authorized staff recipe-detail projection may return it. Existing recipe documents without this field remain valid; no migration, new index, or `cooking` schema change is allowed.

## Write and revision rules

Use a dedicated authenticated `CATALOG_WRITE` operation:

```text
PATCH /api/v1/recipes/:recipeId/spice-automation
{ schemaVersion: 1, expectedUpdatedAt, heatUsages }
```

The body is strict; usage indices must be unique and bounded by the supported ingredient-list limit. The server reloads the current active recipe, verifies each index and ingredient ID against the current ordered list, and writes using the existing `expectedUpdatedAt` plus `__v` compare-and-swap. The server alone controls metadata fields. Ordinary recipe create/update payloads cannot mass-assign this object.

Any ordinary ingredient-list write clears all saved heat markings in that same revision-checked write. The client adopts the server response and visibly tells the moderator to review and save markings again. Stale revisions or changed usage identities fail without writes. Saving heat markings advances the recipe revision, so the client invalidates old previews and requires a new preview against the returned revision.

An empty `heatUsages` list clears the optional metadata. No generated alternative, approval record, quantity override, or publication state is written by this operation.

## Moderator behavior

The Ingredients step presents an explicit control for each usage, including duplicates. On reload, only saved identity-matching usages are checked. Selection can be previewed transiently, but durable heat markings require the separate revision-checked save action. Preview responses, moderator-entered temporary quantities, and private Slice 5B.2 draft approval/publish actions remain separate from ordinary Recipe Save and consumer publication.

The footer labels the existing recipe mutation **Save Recipe** or **Save Recipe Changes**; its handlers and payloads are unchanged. Private spice-draft actions retain their distinct labels. Existing authored alternatives and step timers are not modified by heat-mark persistence.

## Compatibility and boundaries

- Preserve `cooking.schemaVersion: 1`, authored alternatives, default spice level and step timers.
- Preserve existing public recipe and shopping-list behavior.
- Do not add serving-time, nutrition, ingredient-scaling, timer, Mobile, migration, or shared-database behavior.
- Do not treat saved heat markings or preview suggestions as consumer-approved alternatives.
- Keep Slice 4's `COOKING_AUTO1_SERVING_TIME_ENABLED` default-off behavior unchanged.

## Acceptance evidence

Acceptance requires focused API and Moderator tests for strict authorization, duplicate usage identity, stale revision/reorder rejection, save/reload, ingredient-edit invalidation, public DTO exclusion, preview invalidation and unchanged Recipe save behavior; source parsing, the Moderator production build and `git diff --check`; plus owner browser review. These checks do not constitute shared MongoDB, authenticated production, or consumer-device acceptance.
