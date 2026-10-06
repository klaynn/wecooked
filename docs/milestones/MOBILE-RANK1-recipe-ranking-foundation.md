# MOBILE-RANK1 — Recipe Ranking Foundation

**Phase:** NARROW TEST ALLOWLIST AMENDMENT

**Audit:** COMPLETE

**Contract:** FROZEN AS AMENDED

**Status:** TEST ALLOWLIST AMENDMENT APPROVED

**Baseline:** `origin/main @ 11e788427166f5c2e7c5b456bef80b205639a61f`

**Roadmap authority:** `docs/milestones/MOBILE-PARITY-AUDIT2-final-product-parity-audit.md`

**Verdict:** `MOBILE-RANK1 TEST ALLOWLIST AMENDMENT READY`

This document is the implementation authority for MOBILE-RANK1. It freezes the
completed audit with the clarifications below. The backend and MongoDB remain
authoritative for Recipe visibility, filtering, ranking, Review-derived rating
data, totals, and pagination. Mobile renders server order and never invents or
recomputes rank.

This freeze changes no production code, test, dependency, database document,
or database index. It does not authorize a production migration execution,
stage, commit, or push.

### Closure blocker amendment — authoritative image eligibility

The original implementation attempted to reproduce `isPublicHttpsUrl` with a
Mongo regular expression inside the consumer-completeness aggregation. Closure
review proved that approach cannot be equivalent to WHATWG URL normalization:
integer/hex/octal and shortened private IPv4 forms, percent-encoded localhost,
backslash-delimited private hosts, and normalized Unicode host forms can differ.
No further regex expansion is authorized.

RANK1 therefore adds one internal persisted Recipe field,
`imageUrlIsPublicHttps`. It is server-derived from the stored trimmed
`imageUrl` by the authoritative `isPublicHttpsUrl` helper. A string URL is
consumer-eligible only when this field is exactly `true`; a missing or null
URL remains eligible under the existing optional-image rule. The field is not
accepted from any client, is never serialized, and does not replace any other
completeness, lifecycle, visibility, or active-Ingredient rule.

All frozen Recipe write paths maintain the field. Complete create and Draft
create set it, update recomputes it from the merged stored state, and publish
and restore refresh it atomically from their validated snapshot. Archive does
not change `imageUrl` and preserves the derived value. A mandatory guarded,
idempotent backfill in the existing RANK1 migration establishes the invariant
for legacy documents before the database query is activated. Production
backfill remains an explicit release gate and is not authorized here.

### Narrow test-allowlist amendment

The approved architecture makes two existing regression tests stale without
changing their protected behavior. RANK1 therefore additionally authorizes
only `apps/api/test/recipe-authoring.test.js` to replace retired consumer
`findMany`/`countByFilter` mocks with bounded `findConsumerPage` expectations,
and `apps/api/test/recipe-image-lifecycle.test.js` to expect the server-derived
`imageUrlIsPublicHttps` update. This amendment authorizes no production change,
no weakened assertion, and no other test path.

## 1. Baseline and verified current state

- Contract freeze used the clean detached worktree
  `wecooked-mobile-rank1-audit` at the latest live `origin/main`.
- On 2026-10-05, `HEAD`, the locally recorded `origin/main`, and the live
  remote `refs/heads/main` were all
  `11e788427166f5c2e7c5b456bef80b205639a61f`.
- Current `GET /api/v1/recipes` supports `search`, `region`, `category`,
  `difficulty`, `dietaryTag`, `ingredientId`, `maxPrepTimeMinutes`, role-safe
  status/publication filtering, paging, and the existing Recipe sorts.
- Current non-relevance search is escaped case-insensitive substring matching
  against Recipe `title` or `description`.
- Current Recipe list sorts do not all have deterministic `_id` tie-breakers,
  and consumer usability filtering currently happens after the database page.
  RANK1 corrects both defects for this query path.
- Authoritative ratings exist only as `Review` rows. Recipe does not persist a
  rating aggregate. The existing Review indexes are
  `{ userId: 1, recipeId: 1 }` unique and
  `{ recipeId: 1, createdAt: -1 }`.
- Live source declares no Recipe text index. Existing Recipe indexes are
  ordinary field indexes, including `{ title: 1 }`; none conflicts with the
  frozen text-index declaration below. Physical index-catalog drift remains a
  mandatory fail-closed migration preflight check.

## 2. Owned API extension

Extend the existing authenticated endpoint:

`GET /api/v1/recipes`

with:

- `sort=relevance`;
- `sort=topRated`; and
- optional `excludeRecipeId=<24-character ObjectId>`.

Unknown query keys remain rejected. `excludeRecipeId` uses the repository's
strict ObjectId validation: no coercion, truncation, alternate identifier, or
client-generated Recipe identity is accepted.

RANK1 does not add a separate Trending endpoint. Dashboard Trending Meals and
the dedicated Trending screen use this same Recipe list endpoint with
`sort=topRated`.

## 3. Relevance contract

`sort=relevance` is valid only when the trimmed `search` value is non-empty and
passes the existing search length bound. Missing or blank search with
`sort=relevance` is a `400 VALIDATION_ERROR` and must not silently fall back to
another sort.

Relevance is server-authoritative weighted MongoDB full-text ranking over the
stored Recipe fields `title` and `description` only. An equivalent title match
must outrank an equivalent description match. The frozen text index uses title
weight `10` and description weight `1`.

The exact order is:

1. full-precision text relevance score descending;
2. internal normalized title ascending; then
3. Recipe `_id` ascending.

The internal normalized title is the stored, already whitespace-normalized
title transformed to lowercase for the aggregation tie-break. The raw score
and normalized tie-break field are implementation details: neither is accepted
from the client nor serialized in a Recipe response.

`sort=relevance` composes with every currently supported Recipe filter and
with `excludeRecipeId`. All eligibility and filter stages precede scoring,
counting, skip, and limit.

Existing non-relevance sorts retain the current escaped case-insensitive
title/description substring semantics when `search` is present. In particular,
RANK1 must not replace, broaden, or reinterpret search for `titleAsc`,
`titleDesc`, `newest`, `oldest`, `prepTimeAsc`, `prepTimeDesc`, `updatedDesc`,
or `topRated`. A later frozen milestone is required to change those semantics.

No fuzzy scorer, local corpus, client-side ranking, Ingredient-name inference,
or relevance-score exposure is permitted.

## 4. Top Rated contract

`sort=topRated` derives its ranking only from authoritative `Review` rows at
read time. Review create, update, and delete must affect the next ranked read;
mobile state or a persisted Recipe aggregate must not become authority.

Recipes with `ratingCount === 0` are ineligible for `topRated` and excluded
before `pagination.total`, skip, and limit.

The exact order is:

1. raw full-precision average Review rating descending;
2. `ratingCount` descending; then
3. Recipe `_id` ascending.

Ranking must never use a rounded display value. Rounding may occur only after
the raw average has been used for ordering.

Every `topRated` response item must include:

```js
ratingSummary: {
  averageRating,
  ratingCount,
}
```

`averageRating` is derived from the same authoritative Review rows and rounded
to one decimal for display, matching the existing Review-summary contract;
`ratingCount` is the exact contributing Review-row count. The unrounded average
still controls ordering. A ranked result may not contain a missing, null,
stale, client-computed, or fabricated summary.

## 5. Trending Meals contract

Dashboard Trending Meals and the dedicated Trending screen use the exact
`sort=topRated` server query and ordering from section 4. They may use different
page limits for their layouts, but they must agree on the ordered prefix for
the same filters and exclusion.

The Dashboard rail contains up to six server-ordered results. The dedicated
Trending screen is paginated and preserves server order across pages. Both
surfaces navigate to the ordinary API-backed Recipe Detail route using the
authoritative Recipe id.

Trending Meals is intentionally an all-time Top Rated ranking. Product evidence
does not establish a time window, view signal, Favorite signal, cooking signal,
recency decay, or composite popularity score. RANK1 must not invent one. A
future time-sensitive Trending definition requires a separately reviewed and
frozen contract.

Mobile must not locally sort, splice in mock rows, calculate scores, fabricate
ratings/counts/totals, or use AsyncStorage as ranking authority. Loading,
refresh, empty, error/retry, load-more, account-change, unmount, and stale
response behavior must preserve the existing guarded server-read principles.

## 6. Eligibility, visibility, totals, and pagination

For every Recipe list sort on this query path, the following must be applied in
this order:

1. existing role/capability-safe Recipe visibility and publication rules;
2. active/completeness and required-active-Ingredient eligibility for consumer
   results;
3. all supplied Recipe filters;
4. optional `excludeRecipeId`;
5. sort-specific eligibility, including `ratingCount > 0` for `topRated`;
6. ranking/order;
7. `pagination.total`; and
8. skip and limit.

The implementation may combine equivalent database stages, but it must
preserve these observable semantics. Consumer-invalid Recipes must not occupy
a page slot or inflate `pagination.total`. Existing staff capability and
draft/inactive visibility must not be weakened or silently converted to the
consumer view.

The image portion of completeness must be database-bounded without attempting
to parse URLs in Mongo. For a string `imageUrl`, the aggregation requires the
persisted server-derived `imageUrlIsPublicHttps` value to be exactly `true`, in
addition to the existing type and length rules. Missing/null images retain the
existing optional-image behavior. The eligibility match remains before the
single count/page facet.

`pagination.total` is the exact eligible result-set count for the complete
query before skip and limit. `totalPages` continues to derive from that total
and the validated limit.

`excludeRecipeId` is applied before total and pagination for every sort. If the
Recipe is absent or already ineligible, exclusion is an ordinary successful
no-op. A malformed id is a validation error.

Add `_id` ascending as the final deterministic tie-breaker to every Recipe list
sort touched by this endpoint:

- `titleAsc`: title ascending, `_id` ascending;
- `titleDesc`: title descending, `_id` ascending;
- `newest`: created time descending, `_id` ascending;
- `oldest`: created time ascending, `_id` ascending;
- `prepTimeAsc`: prep time ascending, `_id` ascending;
- `prepTimeDesc`: prep time descending, `_id` ascending;
- `updatedDesc`: updated time descending, `_id` ascending;
- `relevance`: relevance descending, normalized title ascending, `_id`
  ascending; and
- `topRated`: raw average descending, rating count descending, `_id`
  ascending.

Mobile may deduplicate repeated Recipe ids defensively while merging pages and
must retain generation guards, but it must never reorder a server page or use
deduplication to conceal unstable backend pagination.

## 7. DISC6 and adjacent milestone boundaries

RANK1 is **not blocked by MOBILE-DISC6** and may be implemented against the
current Recipe filter contract. This decision supersedes the roadmap row and
lane text that described DISC6 as a RANK1 prerequisite.

RANK1 must compose correctly with all current Recipe filters listed in section
1. DISC6 may later add authoritative taxonomy fields and filter composition,
and those new filters must compose with the frozen RANK1 query pipeline. DISC6
must not redefine relevance weighting/order, Top Rated eligibility/order,
Trending semantics, ratingSummary authority, or stable pagination.

MOBILE-HOME2 owns cart, craving, and recently-viewed behavior. RANK1 owns only
the Dashboard Trending Meals rail. Because both milestones touch Dashboard,
their implementation should be sequenced or reconciled explicitly; neither
milestone absorbs the other's product behavior.

MOBILE-COMM7 owns Community Trending and For You ranking/personalization.
RANK1 does not add Community feed modes, score Community posts, expose private
bookmark counts, or freeze a Community freshness window. COMM7 may reuse the
server-authority, pre-pagination visibility, and deterministic-ordering
principles, but it requires its own frozen score/window and moderation rules.

## 8. ratingSummary scope

`ratingSummary` is required on every Recipe item returned by
`sort=topRated`, including Dashboard Trending Meals and dedicated Trending
pages.

RANK1 does not force Review aggregation or `ratingSummary` serialization onto
relevance or any existing unrelated Recipe list sort. If implementation proves
that a shared query/serializer path cannot safely preserve this scope, stop and
amend the contract before broadening response work or query cost.

Recipe Detail's existing Review summary remains authoritative and compatible,
but RANK1 does not redefine the Recipe Detail or Review-list API contract.

## 9. Data model, text index, and migration

Do not add or persist any Recipe field named or serving as:

- `rating`;
- `ratingCount`;
- `popularity`;
- `trendingScore`;
- `viewCount`; or
- `rank`.

Do not denormalize Review aggregates into Recipe under another name. Do not add
a Review index without measured query-plan or latency evidence and a contract
amendment. The existing Review index set is the frozen starting point.

Declare and migrate exactly one Recipe text index:

```js
{
  key: { title: 'text', description: 'text' },
  options: {
    name: 'recipe_title_description_text_v1',
    weights: { title: 10, description: 1 },
    default_language: 'english',
    language_override: 'language',
  },
}
```

The index is non-unique, non-sparse, has no TTL, and has no partial filter.
Only `title` and `description` are text-indexed. The ordinary `{ title: 1 }`
index is not a conflicting text index and is not dropped by RANK1.

Add one migration script named
`apps/api/scripts/migrate-recipe-ranking-index.js` and one package script named
`migrate:recipe-ranking-index`.

The same migration owns the one-field Recipe backfill for
`imageUrlIsPublicHttps`; no second migration path is added. It imports and calls
the authoritative `isPublicHttpsUrl` helper for every stored string URL and
never infers a `true` value from client input, managed-image metadata, hostname
prefixes, or a Mongo regular expression.

Migration behavior is frozen as follows:

- default invocation is dry-run and performs zero writes;
- preflight reads the complete physical Recipe index catalogue;
- an exact existing index is an aligned no-op;
- any existing text index with another shape, the frozen name with another
  shape, or a same-key definition with incompatible options is a blocker;
- dry-run reports whether apply would create the one missing index;
- apply requires explicit `--apply` and creates only the frozen index;
- apply rereads the catalogue and verifies the exact logical key fields/order,
  name, weights, language options, and absence of unique/sparse/TTL/partial
  options;
- preflight scans every Recipe using a bounded projection and reports aligned,
  missing, stale, valid, invalid, and would-modify derived-field counts;
- dry-run performs zero index or document writes;
- apply updates only `imageUrlIsPublicHttps`, guarded by Recipe id plus the
  exact preflight image/derived-field snapshot, and stops on a concurrent
  mismatch or write failure without overwriting the newer state;
- apply rereads every Recipe and recomputes the authoritative value as a
  mandatory postcondition before reporting alignment;
- a second apply is idempotent and creates or modifies nothing;
- no automatic index drop, rename, rebuild, repair, or replacement is allowed;
- no Recipe field other than `imageUrlIsPublicHttps` and no Review document may
  be changed; and
- no production migration execution is authorized during implementation.

Implementation closure may exercise apply only against an isolated
non-production `RECIPE_RANKING_MONGO_URI` whose database name contains `rank1`
and either `test` or `isolated`. Production index alignment and production
migration execution remain explicit release-stage gates. Query activation
requires writer maintenance to be active and the complete backfill
postcondition to pass, using a two-phase rollout or a Recipe-write freeze so an
older writer cannot create a missing or stale derived value between backfill
and activation. Any future semantic change to `isPublicHttpsUrl` requires a
fresh complete recomputation before the changed predicate is activated.

## 10. Mobile surfaces

Discover adds `Relevance` and `Top Rated` to the existing six sort choices.
Selecting Relevance without a non-empty search must not send an invalid request;
the UI must prevent or truthfully explain the required search without silently
substituting another sort. All filters and the current search must be sent in
one server request.

Dashboard adds a Trending Meals rail backed by `sort=topRated`, limited to six
items, plus navigation to the dedicated Trending screen. The new Trending
screen owns paginated list, loading, empty, error/retry, refresh, and load-more
states. Both surfaces show real `ratingSummary` values and preserve exact
Recipe Detail navigation.

## 11. Production allowlist

Only these production paths may change during RANK1 implementation.

Backend existing files:

- `apps/api/package.json`
- `apps/api/src/modules/recipes/recipe.model.js`
- `apps/api/src/modules/recipes/recipe.validation.js`
- `apps/api/src/modules/recipes/recipe.repository.js`
- `apps/api/src/modules/recipes/recipe.service.js`
- `apps/api/src/modules/recipes/recipe.serializer.js`
- `apps/api/src/modules/recipes/recipe.controller.js`

Backend new file:

- `apps/api/scripts/migrate-recipe-ranking-index.js`

Mobile existing files:

- `apps/mobile/src/api/recipeService.js`
- `apps/mobile/src/api/recipeOptions.js`
- `apps/mobile/src/utils/discoverFilters.js`
- `apps/mobile/src/screens/DiscoverScreen.js`
- `apps/mobile/src/screens/DashboardScreen.js`
- `apps/mobile/src/navigation/RootNavigator.js`

Mobile new file:

- `apps/mobile/src/screens/TrendingScreen.js`

No other production path is authorized. In particular, RANK1 does not authorize
changes to Review production files or indexes, Community production files,
HOME2 state, dependencies, lockfiles, deployment files, protected
documentation, or unrelated Recipe authoring/detail behavior. If another
production path is required, stop and amend this contract before editing it.

The closure amendment adds no production path. Within the existing allowlist,
the Recipe model may declare the internal field; Recipe service/repository may
maintain and query it; and the existing ranking migration may backfill only
that field in addition to managing the frozen text index.

## 12. Test allowlist and required proof

Only these test paths may change during RANK1 implementation.

Backend existing tests:

- `apps/api/test/recipe-model.test.js`
- `apps/api/test/recipe-validation.test.js`
- `apps/api/test/recipe-service.test.js`
- `apps/api/test/recipe-routes.test.js`
- `apps/api/test/recipe-authoring.test.js`
- `apps/api/test/recipe-image-lifecycle.test.js`

Backend new tests:

- `apps/api/test/recipe-ranking-migration.test.js`
- `apps/api/test/recipe-ranking-mongo.test.js`

Mobile existing tests:

- `apps/mobile/__tests__/discoverFilters.test.js`
- `apps/mobile/__tests__/discoverInteraction.test.js`
- `apps/mobile/__tests__/discoverStaticAudit.test.js`
- `apps/mobile/__tests__/dashboardStaticAudit.test.js`
- `apps/mobile/__tests__/navigationShellStaticAudit.test.js`
- `apps/mobile/__tests__/searchHistoryInteraction.test.js`

Mobile new tests:

- `apps/mobile/__tests__/recipeService.test.js`
- `apps/mobile/__tests__/dashboardTrendingInteraction.test.js`
- `apps/mobile/__tests__/trendingInteraction.test.js`
- `apps/mobile/__tests__/trendingStaticAudit.test.js`

No fixture, snapshot, helper, configuration, or unrelated test path is
implicitly allowed.

Backend proof must cover strict query rejection; relevance requiring search;
title-over-description precedence; exact relevance ties; preservation of regex
search for every non-relevance sort; complete current-filter composition;
strict exclusion; authoritative raw Review average/count aggregation; unrated
exclusion; Review create/update/delete reflection; exact Top Rated ties;
role-safe visibility and consumer usability before counting/paging; correct
totals and page boundaries; and `_id` tie-breakers for every touched sort.

Migration proof must cover dry-run zero writes, no declared or physical text
index conflict, exact existing-index no-op, conflicting-name/key/text-index
blockers, exact apply shape, catalogue reread, guarded one-field backfill,
concurrent-snapshot rejection, authoritative postcondition, idempotent rerun,
no drops, and no other document writes. Model/service/route proof must show
server derivation on complete create, Draft create, update, publish, and
restore; strict client rejection; and non-serialization. Repository proof must
show strict derived-field eligibility before the count/page facet and must
include the WHATWG-normalized closure discriminators that defeated the regex.
The live-Mongo suite is environment-gated and may use only the isolated
URI/database rule from section 9.

Mounted mobile proof must cover both new Discover sorts; Relevance search
requirement; complete search/filter/sort/exclusion composition; stale first
page/refresh/load-more rejection; no local reordering; strict ranked response
handling; Dashboard six-item prefix consistency; Trending loading, empty,
error/retry, refresh, and pagination; exact Recipe Detail navigation; and
account/unmount races. Mutation-resistant negative tests must fail if local
sorting, mock values, fabricated totals, stale completion, or client scores are
introduced.

## 13. Blockers, open gates, and verdict

There are no contract-amendment blockers. RANK1 is not blocked by DISC6.

Implementation, focused automated proof, isolated live-Mongo index/query proof,
production index alignment, physical-device behavior, and accessibility
runtime verification remain open and must not be claimed complete. Production
migration execution remains unauthorized.

The failed regex-equivalence closure finding is resolved only when the amended
field maintenance, backfill, and pre-pagination query proof pass. Isolated
Mongo verification remains deferred by project decision and must not be
claimed as passed. Production backfill remains a release-stage gate.

**MOBILE-RANK1 CONTRACT AMENDMENT READY**
