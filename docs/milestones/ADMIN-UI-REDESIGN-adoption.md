# ADMIN-UI-REDESIGN — Adopt teammate Admin visual design onto the live Admin app

**Status:** proposed contract, 2026-10-20. Not frozen. Branch `feat/admin-ui-redesign-adoption`, base `fa3366a` (`main`). Worktree `../wecooked-admin-ui-redesign`.

## 1. Authority

- **Visual reference only:** `klaynn/wecooked-admin-teammate` branch `master`, commit `66dcf69` ("WeCooked inital commit", 2026-10-19). Unrelated history to `main`; contains only `apps/admin` and `packages/contracts`.
- **Behaviour, API, auth, security authority:** this repository's `main`. The teammate branch is never merged, cherry-picked wholesale, or used as a behaviour source.

## 2. Non-negotiable rules

1. No mock data. Do not port `design-preview*`, `design-preview-fixtures.js`, `installMockDataTransport`, `resetMockData`, the fixed mock API URL in `apiClient.js`, or any fixture/sample values.
2. Do not change `apiClient.js`, `backendAuth.js`, `adminMutationSafety.js`, MFA/session/audit logic, Firebase-retirement code, route/permission policy, or `package.json`/lockfile (no new dependency).
3. Presentation only: CSS, class names, markup structure, and presentational components. Real data keeps flowing through the existing state and API modules; empty/loading/error states stay truthful (no fabricated numbers or charts).
4. Existing admin tests must keep passing; assertions may be updated only where they pin old class names or markup, never to weaken a security or data check.

## 3. Slices (each ends READY FOR REVIEW; no commit/merge without owner approval)

| Slice | Allowlist | Notes |
| --- | --- | --- |
| S1 Tokens, shell, primitives | `apps/admin/src/styles/tokens.css`, `shell.css`, `src/components/ui/button.jsx`, `card.jsx`, `src/lib/utils.js` (only if needed), related tests | Foundation for later slices |
| S2 Auth screens | `styles/ticket-auth.css` (new), `src/main.jsx` (one CSS import only), `StaffPortalScreens.jsx` (sign-in frame/form + MFA markup/classes only), `test/staffPortalAuthScreen.test.js` (headline copy assertions) | Sign-in, MFA, ticket logic untouched |
| S3 Overview (redone, teammate UX authority) | `OverviewAnalytics.jsx` + `styles/overview.css` (ported), `overviewData.js` (new, real REST totals), `AnalyticsOverview.jsx` (data layer only; old chart render removed), `App.jsx` (OverviewTab + loaders), `main.jsx`, related tests | Owner decisions 2026-10-20: teammate wording replaces the old ANALYTICS1/VIZ1 labels (retained-record and not-usage caveats kept in the card subtitle); Overview tile/panel data comes from existing REST lists only. No `compatibility` field exists, so the Substitutions panel shows the real ratio. Recent activity is NOT auto-fetched (each audit-log read writes a `security.audit_log.read` row); Latest recipes fills that slot pending owner decision |
| S4 Page restyles | Recipes, Ingredients, Substitutions, Users, Staff, Audit tabs and their `styles/*-page.css`, `pages.css`, `swap-page.css` | One page per sub-slice |

Amend this allowlist before touching any path not listed.

## 4. Verification

- Admin tests use `node:test`; there is no `test` script. From the worktree root: `node --test apps/admin/test/<file>.test.js` for affected files, full `apps/admin/test` once at the integration gate.
- `npm run build` in `apps/admin` must succeed.
- Grep gate: no `fixtures`, `mockData`, `installMockDataTransport`, `resetMockData`, `design-preview` in `apps/admin/src` or `index.html`.
- Visual check: `npm run dev` in `apps/admin` against the real API.
- Evidence labels per `wecooked-engineering`: tests are not source review; browser look is not release.

## 5. Addendum 2026-10-20 — teammate UX is the authority (S1b, S2b)

- **S1b shell** (`App.jsx` StaffShell/ThemeControl/AdminNavigation, `index.html`): breadcrumb, working workspace search (⌘K, navigates tabs only), date chip, notifications popover (static "No new notifications" + link; no endpoint, no unread dot), "ADMIN/MODERATOR CONSOLE" subtitle, grouped nav with real-total badges (recipes/ingredients/substitutions/users), theme-reveal transition, Inter font via Google Fonts link (owner-approved third-party request). Skipped as fabricated: AI assistant card, Reset demo data.
- **S2b sign-in** (`StaffPortalScreens.jsx`, `auth.css`): teammate copy ("Sign in", "Start my shift", "Apply to be a Moderator →", audit-log note — `auth.login.succeeded` is a real audit event); ticket header shows the date, not a record number. MFA challenge keeps its logic with ticket styling.
- Tests that pinned old labels/markup were updated to the new ones; security/behaviour assertions unchanged.

## 6. S4a Recipes (2026-10-20)

- Ported master `RecipesTab.jsx` (list + preview layout, status-count tabs, category chips), `pages.css` (shared management-page polish, loads for all pages) and `recipes-page.css`. All data is real: `listRecipes`, `getRecipe` and three one-row `listRecipes` totals (Active / Archived / All). The three totals start only after the first list response so Draft review issues no extra requests.
- The recipe authoring wizard files were already identical to master; unchanged.
- Remaining S4: Ingredients, Substitutions, Users, Staff management, Audit logs (+ `swap-page.css`, per-page CSS).

## 7. Density scale (owner decision 2026-10-20)

The owner rejected the teammate's box sizes and spacing as too large. Teammate layout/structure/colours stay; **sizes do not**. `apps/admin/src/styles/density.css` (loaded last) holds one scale for every signed-in screen: card radius 12px, control radius 8px, control height 34px (30px secondary), card padding 14×16, gap 12px, page title 22px, section title 16px, big numbers 26px, body 13px, labels 10px; sidebar 224px, header 52px. Change the variables at the top of that file to resize the whole app. Sign-in/auth screens are unchanged.

## 8. S4b–S4d Ingredients, Substitutions, Users (2026-10-20)

Ported master layouts onto real data, with the density scale (`density.css`) applied. Differences from the teammate's code, all deliberate:

- **Ingredients:** catalog-wide totals, category shelves and swap counts come from bounded read-only list crawls that start only after the first page loads; a total from an incomplete read shows "—". Every approved category and canonical allergen tag is always a filter. "No allergens · no swaps" is only claimed when the swap list was read completely.
- **Substitutions:** one bounded list of swaps + ingredients (≤500 / ≤1000) and per-original-ingredient "used in" counts, limited to 80 lookups, 6 at a time. Counts that depend on an incomplete read show "—"; the coverage panel is hidden unless both lists are complete. The footnote was corrected (flagged swaps stay in "All swaps"). The old server-side source/substitute/context filters and numbered pager are replaced by in-page search/diet/sort over the bounded list (owner-visible capability change).
- **Users:** header totals use one-row server counts and the Analytics 7-day figure instead of pulling user records. The teammate's copy predates `adminMutationSafety`; the safety hold, single-flight guards and blocked-state alert were re-attached, the action control keeps the `Suspend/Reactivate account — <name>` label, and a Refresh button stays available while mutations are blocked.
- Tests that pinned the old controls were updated; mutation-safety, filter-composition and request-contract assertions are unchanged in intent.

## 9. S4e Staff management, S4f Audit logs (2026-10-20)

- **Staff management:** ported master layout (status cards, application list, decision panel with "Before you decide" checks) on real data. The teammate's copy predates `adminMutationSafety`; the hold, single-flight ref, blocked alert, dialog `blocked` prop and disabled actions were re-attached and every panel action goes through `openDecision`. The header counts (waiting / moderators / rejected) start only after the first list loads. The status tab "Approved" is now the "Moderators" card.
- **Audit logs: NOT ported.** Master's audit page is an older design for a numbered-page API with four event types and a "Catalog" filter that never matches. It cannot represent the cursor-paged viewer, 44 event types or the STAFF-AUDIT1 filters, so the existing viewer keeps its markup and gets the density scale only. Open decision: a feed-style restyle of the existing viewer would need its own contract.

## 10. Recipe wizard UX pass (owner request 2026-10-20)

Presentation/flow only; API payloads, validation, draft/publish state machine, spice and timer logic are unchanged.

- **Details step:** essentials first — Difficulty, Category and Region as tap-to-choose chips (tap again to clear), prep/cook time presets plus exact hours/minutes fields, servings −/+ with a number field, dietary tags as toggle chips. Serving-time exception and Nutrition moved under "Optional extras" (collapsed, status shown, auto-open when they hold an error or data).
- **Ingredients:** quick-amount buttons (¼ ½ ¾ 1 2) per row, "Add another ingredient" at the bottom, wider quantity column.
- **Instructions:** counter per step, Ctrl/⌘+Enter inserts the next step, "Add another step" at the bottom.
- **Stepper:** any step is clickable once every earlier step is complete (previously backward-only). Unsaved edits stay in the working form exactly as with Back.
- **Basics:** the photo picker is a click-or-drop area ("Choose a photo or drop it here"); the technical "Draft is created before upload" hint became "The photo is uploaded when you save the draft."
- **Ingredients:** the unit dropdown lists common units first (Common / Other groups; every unit still appears once).
- **Review:** "Section completion" became "Is it ready?" with a one-line plain summary, and the Details / Ingredients / Instructions blocks have Edit buttons. Duplicate review, publish acknowledgement and spice review are unchanged.
- Not changed: footer button labels (Save Recipe / Next are pinned by the publishing contract and tests).

## 11. Ingredient picker + spice controls (owner request 2026-10-20)

- **Ingredient picker (`IngredientPicker.jsx`, new `styles/picker.css`):** the dropdown had no base styles anywhere (options rendered as raw buttons). It is now a styled, scrollable list (max 280px) with: ArrowUp/Down/Enter/Escape keyboard use (`combobox`/`listbox` ARIA with `aria-activedescendant`), the typed text highlighted, the matched alias ("also called …") and category beside each name, archived tag when archived hits are searchable, and a "Showing the first 10" hint when more exist. Option text content stays the plain ingredient name. Search behaviour and API calls are unchanged.
- **Spice controls (presentation/copy only):** the per-row control is a compact "Changes with spice" pill under the ingredient (aria-label unchanged); the setup panel is titled "Spicy versions · optional / Make it mild, medium or hot", says it can be skipped, and asks "How spicy is the recipe as written?". Save/Generate/Review/Approve/Publish buttons, ordering and all spice-draft logic are unchanged.

### 11b. Picker follow-up (owner: "still no")

Reproduced with the real stylesheets and the real new-recipe flow. The list opened, but it only ever offered the first 10 ingredients, so a moderator could not browse the catalog, and a missing ingredient was a dead end. Changes: the picker now loads up to 100 per open and, while not searching, groups them under category headings (searching keeps server order); "Can't find it? Add “name” as a new ingredient" opens the existing `IngredientModal` (same validation and alias-collision warnings, raised above the wizard via the new `elevated` prop) and, on success, fills that row. On a new recipe the JSON-LD/URL import panel is folded into one line so Title is first (the `!state.recipeId && <RecipeIntake …/>` mount is unchanged; the fold lives inside the component).
