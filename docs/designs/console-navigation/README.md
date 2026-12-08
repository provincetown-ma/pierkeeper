# Console navigation prototype

- **Date:** Dec 7, 2026
- **Status:** Draft prototype for review. No production code changed.
- **Input:** Tideline design brief (`docs/design-system/brief.md`) and role/Console design decisions.
- **Design system:** `docs/design-system/` and `web/src/tideline/`
- **Prototype source:** `web/mock/prototypes/console-navigation/ConsoleNavigationApp.tsx`

This prototype renders **real `web/src/` pages and components** against an in-memory mock API (`web/mock/fetchInterceptor.ts`) and typed fixture store (`web/mock/store.ts`).

## 1. The views

| View | Path | Depth & material | What it shows |
|---|---|---|---|
| **Region chart** | `/` | Depth 0 (live chart) + Depth 1 clear glass | All towns on one chart. **Superuser** sees one **Manage** button. |
| **Town chart** | `/<slug>` | Depth 0 (live chart) + Depth 1 clear glass | Harbor chart and mooring field. **Admin** (in granted authority) and **Superuser** (every authority) see one **Manage** button. |
| **Console** | `/console/*`, `/<slug>/console/*` | Depth 3 hovering sheet over frosted chart | One unified hovering Console. Click the frosted chart margin, `×`, or `Esc` to return to the chart. |

## 2. Main design decisions

1. **Four roles:** **Visitor** (signed out), **Customer** (signed-in account), **Admin** (controls one granted **Authority**), and **Superuser** (PierKeeper staff, standing access everywhere).
2. **One `Manage` door:** Both **Admin** and **Superuser** use a single **Manage** button to open the Console. There is no separate `Manage harbor` vs. `Console` split.
3. **One unified hovering Console:** Inside the Console, **Admin** sees `Helm Station`, `Manifest`, and `Engine Room` for their granted Authority. **Superuser** sees all Authority sections plus `Platform` (`Authorities`, `Accounts`), `Compliance`, and `Tracker`.
4. **Click-outside dismissal:** The chart remains frosted behind the Console sheet (`tideline-veil-desk`). Clicking the frosted chart margin outside the sheet drops straight back to the chart.
5. **Option A auditing for Superusers:** Standing Superuser access never inserts a row into an Authority's `users` (People) table. Authority mutations pass nullable `actor_user_id = NULL` and record `actor_identity_id`.
6. **Authority terminology:** Use **Authority** / **Authorities** for the governing organization and **town** for the geographic place on the chart.

## 3. Role switcher and standalone build

Open `docs/designs/console-navigation/mockup.html` directly in any browser (works over `file://` with no server or Railway deploy). Use the bottom toolbar to switch **Role** (`Superuser`, `Admin`, `Customer`, `Visitor`) and **View** (`Console`, `Town chart`, `Region chart`).

To rebuild `mockup.html` after editing the React prototype:

```sh
pnpm --filter web typecheck:mock
pnpm --filter web build:mock
```

## 4. For builder agents

When implementing this design in production code:

1. Read `web/mock/prototypes/console-navigation/ConsoleNavigationApp.tsx` for the exact React layout, Tideline classes (`tideline-glass-place`, `tideline-veil-desk`, `tideline-glass-desk`), and real `web/src/` component usage.
2. Read `web/mock/store.ts` and `web/mock/fetchInterceptor.ts` for expected role permissions (`hasAuthorityAccess`), Option A audit behavior, and endpoint shapes.
3. Promote the Console layout into `web/src/` (replacing `AdminBar` / `AdminSidebar` / `/admin/*` vs `/console/*` routing), wire the backend Option A `actor_identity_id` migration and `RequireSuperAdmin` / `RequireAdmin` updates, and remove any superseded temporary prototype overrides.

## 5. Fits with

- `docs/design-system/brief.md`: follows the 4-depth glass model, Chart magenta (`#C8197C`) primary actions, and role vocabulary (`Superuser`, `Admin`, `Customer`, `Visitor`, `Authority`).
- `web/src/map/MapFrame.tsx`: `FrameMapProvider` already keeps one map mounted above the router, matching the hovering Console model.

## 6. Not designed yet

- Inline sub-route detail pages inside the prototype (`/console/authorities/:slug`, `/console/compliance/:section`, `/console/tracker/:number`) currently show a stub notice in the mock router.

## 7. Data in the mockup

All authorities (`Provincetown Harbor`, `Gloucester Harbor`, `Chatham Harbor`), accounts (`Pete Whinn`, `Alex Harbor`, `Jane Doe`), applications, permits, invoices, and tracker items are synthetic fixtures in `web/mock/store.ts`.

## 8. Changes

- Dec 7, 2026: initial `web/mock/` foundation and `console-navigation` single-file prototype.
