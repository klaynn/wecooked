# GUEST-BROWSE1 — Read-only guest overview

Status: implemented on `feat/guest-overview`, pending review and merge.
Supersedes, for this one feature only, the guest prohibitions in
`MOBILE-M27-teammate-frontend-adoption.md` (lines "no guest, demo, boolean, or
client-selected role path") and `MOBILE-PARITY-AUDIT2` ("Guest/demo
authentication and local login flags").

## Owner decision

A signed-out visitor may browse a read-only overview of the catalog. Nothing a
guest does creates, changes or stores data, and a guest is never signed in.

What stays banned, and is still enforced by tests:

- a persisted `isGuest` flag or any local "logged in" boolean;
- any client-side role, status or entitlement choice;
- demo/fake login, Facebook/Apple shortcuts, arbitrary-credential login;
- any route into `MainTabs` or another authenticated screen without a session.

The teammate (WECOOKEDD) guest mode is **not** ported: it persisted a boolean
and opened the full app on mock data. This design is server-backed instead.

## Why accounts still exist

The catalog is intentionally open. Accounts protect what is tied to a person:
favorites, collections, meal plans, shopping lists, cooking and Assistant
history, reviews and community posts (authorship, moderation, rate limits),
AI cost, email verification / MFA / sessions, and staff roles that keep drafts
out of the public catalog.

## API — `GET /api/v1/public/*` (no authentication)

| Route | Returns |
|---|---|
| `/public/overview` | counts (recipes, substitutions), 6 top-rated and 6 newest cards; cached 60 s in process |
| `/public/recipes` | paged cards. Query: `search` (≤60), `region`, `category`, `difficulty`, `dietaryTag`, `sort` ∈ `titleAsc\|newest\|topRated`, `page` ≤25, `limit` ≤20 |
| `/public/recipes/:id` | one recipe: ingredients, steps, nutrition, rating summary |
| `/public/substitutions` | active swaps (`sourceIngredientId`, `page`, `limit`): ingredient names, contexts, notes |

Module: `apps/api/src/modules/public-catalog/`. One line added to
`routes/v1.routes.js`.

### Controls (the cons of a public surface, and how each is closed)

| Risk | Control |
|---|---|
| Drafts / unreviewed / archived leak | Delegates to `recipeService.listRecipes` / `getRecipeById` with `isAdmin: false` (the consumer path: active + published + complete + usable ingredients). The controller has no `isAdmin`/`status` input; a source test forbids it. |
| Private fields leak | Field-by-field serializers. No `cooking`, `createdBy/updatedBy/publishedBy`, `review`, `publicationStatus`, timestamps, `normalizedName`, `__v`, `isActive`. Tests plant every one of these on a document and assert none is emitted. |
| Scraping / DoS | Dedicated limiter, 120 req / 15 min / IP (baseline is 300). Page ≤25 and limit ≤20 bound a list to 500 rows. Strict query objects reject every unlisted parameter (`status`, `publicationStatus`, `ingredientId`, `sort=relevance`, …). Search ≤60 chars. |
| Load from anonymous opens | `Cache-Control: public, max-age=60`; overview built once per minute. |
| Writes | Router registers only `GET`; test fails if any other verb or any `authenticate`-style import appears. POST/PUT/PATCH/DELETE on `/public/*` are refused. |
| Regression of signed-in routes | Test asserts `/recipes`, `/substitutions`, `/ingredients`, `/favorites`, `/shopping-list`, `/meal-plan`, `/community/posts`, `/users/me` still return 401 anonymously. |
| Ratio misinterpretation | Substitution `ratio` is omitted, matching the existing mobile decision to never show it. |

Not yet shared across instances: both the limiter and the overview cache are
in-process (same single-instance assumption as the existing limiters).

## Mobile

- `GuestContext` — in-memory only, never persisted, never a token. Cleared the
  moment `isLoggedIn` becomes true; `isGuestBrowsing = browsing && !isLoggedIn`.
  `leaveGuestTo('Login' | 'Register')` ends browsing, then navigates once the
  signed-out stack has mounted.
- `RootNavigator` — three branches: `isLoggedIn` → authenticated;
  else `isGuestBrowsing` → `GuestTabs`, `GuestRecipeDetail`, `GuestSwapsFor`;
  else signed-out. A restart returns to Landing.
- `GuestTabs` — Home | Recipes | Swaps only. No Community, Saved, Meal Plan,
  Assistant, Notifications or Profile.
- `publicCatalogService` — GET only, every call `auth: false` (no bearer, no
  refresh), payloads reduced to the fields screens render, malformed payloads
  become `ApiError`.
- Locked actions on a recipe (Save, Plan, Shop, Cook) open `GuestGateSheet`
  (Create Account → Register, I already have an account → Login, Keep
  browsing). The sheet makes no API call.
- Entry points: Landing last slide and Login ("Continue as guest — browse
  only"). Register has none.

### Decisions recorded (owner-approved)

1. Cook Mode excluded for guests (records history); the full steps remain readable.
2. Community feed excluded (personal content).
3. Guests see the rating average and count, not individual reviews.
4. Guest mode lasts for the session only.

### Known limitations

- A reset-password or verify-email link opened while browsing as a guest is
  ignored (those screens' continue handler resets to `Login`, which only the
  signed-out stack owns). Links opened from Landing work as before.
- No public ingredient search; swaps are reached by tapping a recipe
  ingredient, or listed newest-first.
- Recipe photos are served from their existing public URLs; their licensing is
  unchanged by this work.

## Tests added

- API `test/public-catalog.test.js` (16): anonymous access, consumer-only
  filter, private-key allowlist, rejected parameters, caps, 404 for
  draft/archived/pending, cache, read-only verbs, signed-in routes still 401,
  router/controller source guards.
- Mobile `publicCatalogService.test.js`, `guestContext.test.js`,
  `guestStaticAudit.test.js`, `guestScreensInteraction.test.js`.
- Updated for the new rule: `authScreensStaticAudit` (Login may only offer
  read-only guest browsing), `navigationShellStaticAudit` (guest routes listed),
  `registerLegalInteraction` (mocks the guest screens).

## Merge notes

- Touches shared files minimally: `v1.routes.js` (+2 lines), `App.js`
  (+provider), `RootNavigator.js` (+branch), `LoginScreen.js`, `LandingScreen.js`.
- Does not edit `rate-limiter.js`, `recipe.service.js`, `recipe.validation.js`,
  `RecipeDetailScreen`, shopping screens or any admin file. It reads
  `recipe.service` / `substitution.service` exports and `utils/recipe`
  (`recipeBadges`, `recipeTimeLabel`), so re-run both suites after rebasing onto
  the input-validation and shopping-list work.
