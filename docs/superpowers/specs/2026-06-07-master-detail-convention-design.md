# Shared master-detail convention — design

**Date:** 2026-06-07
**Status:** Design (approved to write spec)
**Builds on:** the DRY shared layer (`web/src/ui`, `web/src/lib`, `apiCall`, `PageShell`) and the
Vitest+RTL+MSW harness. Adds one small backend endpoint (reactivate).

## 1. Summary

Define the list→detail ("master-detail") interaction ONCE in a shared abstraction so every CRUD page
behaves consistently and future tweaks propagate: **click a row → open the item** (edit if editable,
view if not), **back-to-list navigation** when viewing, and **Save returns to the list** for
single-form entities (multi-section settings pages save in place). Apply it to permit-types,
municipalities, and a new users **view** detail; add a `reactivate` endpoint so the user view can
toggle active/deactivated.

## 2. Locked decisions (with the user)

1. **Shared abstraction** (a `useListDetail` hook + a `RowLink` component) — define the behavior once
   so it propagates, not per-page copies.
2. **Scope:** the genuine list→detail CRUD pages — **AdminPermitTypes**, **Municipalities/Municipality**
   — plus a **new AdminUsers row→view detail**. EXCLUDE the boater views (`MyApplications`, `Apply`) and
   the map workspaces (`AdminHarbor`, `ApplicationWorkspace`).
3. **Save behavior:** single-form entities (permit-types) → Save returns to the list; multi-section
   detail pages (Municipality) → each sub-form saves in place (toast + refresh), leave via back-nav.
4. **Reactivate:** add `POST /admin/users/{id}/reactivate` (small backend addition) so the user view can
   re-enable a deactivated admin.
5. **View vs edit:** open the **edit form** for editable entities (permit-types); open a **view** page
   for non-editable ones (users — email is identity, only status mutates). No separate read-only view
   for the editable entities (clicking a row opens edit directly, matching today).

## 3. The shared abstraction (define once → propagates)

- **`web/src/lib/useListDetail.ts`** — `useListDetail(listPath: string, paramName: string)` returns
  `{ key: string | undefined, isOpen: boolean, open(key: string): void, returnToList(): void }`.
  Internally `useParams()`/`useNavigate()`: `key` = the route param (`:slug`/`:id`); `isOpen` = `!!key`;
  `open(key)` = `nav(\`${listPath}/${key}\`)`; `returnToList()` = `nav(listPath)`. **The three nav
  behaviors live here, once** — change them in one place and every CRUD page inherits. (The "New" flow
  stays page-local — a blank-draft state, unchanged; the hook governs opening/closing *existing* items.)
- **`web/src/ui/RowLink.tsx`** — a clickable full-row: `{ to: string, actions?: ReactNode, children }`.
  Renders an `<li className="flex items-center justify-between px-4 py-3 hover:bg-slate-50">` with a
  `<Link to={to} className="flex-1 min-w-0">` wrapping `children` (keyboard-accessible, hover
  affordance on the whole row) and `actions` as a SIBLING of the link (so an action button —
  Deactivate — doesn't trigger the row navigation; belt-and-suspenders `stopPropagation`). Replaces the
  current tiny "edit"/"Manage →"/"Open →" links. RTL-accessible: it's a real `Link`, not a div-onClick.

## 4. The convention (4 behaviors)

1. **Row click opens the item** — whole row via `RowLink` to the detail URL. Opens the **edit form**
   (editable entities) or a **view** page (non-editable, e.g. users).
2. **Back-to-list nav** — every detail view has a consistent return to the list: `PageShell`'s
   `backLink` (or the existing permit-types breadcrumb, which serves the same purpose). Standardize the
   ad-hoc ones (e.g. `ApplicationWorkspace`'s manual "← Review queue" is out of scope/excluded; the in-
   scope pages all use `backLink`/breadcrumb).
3. **Save → list** for single-form entities (the save's `onSuccess` calls `returnToList()`).
4. **Multi-section pages save in place** — Municipality's branding/domains/invite sub-forms keep their
   current `onSuccess: () => load()` (toast + refresh); you leave via the back-nav.

## 5. Backend — two endpoints (admin-users is a tenant-admin, RLS-scoped feature)

Admin-users is managed at the **tenant host** (tenant resolved from `Host`, RLS-scoped); the deactivate
handler restricts to **`RealmTenant` + `RoleAdmin`** (super-admins are NOT allowed via this route). Both
new endpoints mirror that exact guard, so there's no super-admin `tenantSlug` problem.

- **`GET /admin/users/{id}`** (NEW — needed so the `/admin/users/:id` detail page can load on a cold /
  deep / refreshed nav, not just find-in-an-already-loaded-list): expose the **already-existing**
  `GetUserByID :one` query (`queries/auth.sql`) via a service method + handler + `router.go` + OpenAPI op
  (200 `AdminUser` shape — the same shape `ListAdmins` rows use; 404 unknown; `RealmTenant`+`RoleAdmin`
  guard, 403 otherwise). RLS scopes it to the host's tenant.
- **`POST /admin/users/{id}/reactivate`** (NEW): query `ReactivateUser :exec` — `UPDATE users SET
  status='active' WHERE id=$1` (mirror `DeactivateUser`'s `queries/auth.sql:25` which sets `'deactivated'`;
  `users.status CHECK IN ('active','deactivated')`, so `'active'` is valid). `auth.Service.ReactivateUser`
  mirroring `DeactivateUser` (`service.go:327`). Handler + `router.go` + OpenAPI op (204; `RealmTenant`+
  `RoleAdmin` guard exactly like deactivate, 401/403). Regenerate.
- **Audit:** `DeactivateUser` writes **no audit row** today (the `auth` service has no audit usage — audit
  lives only in `internal/platform`). So reactivate/GET mirror that (no audit). The admin-user audit gap
  is **pre-existing and out of scope** here (not introduced; noted for a future audit pass).
- Backend tests: `GET /admin/users/{id}` returns the user / 404 unknown / non-admin 403; `reactivate`
  flips status `deactivated → active` / non-admin 403. Full Go suite + isolation gate stay green.

## 6. Per-page application

- **AdminPermitTypes** (exemplar): rows become `RowLink` (full-row click → `/admin/permit-types/:slug`);
  the save's `onSuccess` now calls `returnToList()` (**changes today's nav-to-slug** — Save returns to
  the list); keep the breadcrumb + field validation + the rest. Refactor onto `useListDetail` (`listPath
  "/admin/permit-types"`, param `slug`).
- **Municipalities/Municipality**: the list rows become `RowLink` (full-row → `/admin/municipalities/:slug`);
  Municipality's multi-section sub-forms keep saving in place; the back-nav (`backLink`) stays. The inline
  "create municipality" form stays on the list page. **Note:** on Municipalities the shared value is mostly
  **`RowLink`** (a static `to` URL); `useListDetail` is marginal here (Municipality is a separate route
  reading the param directly; sub-forms save in place so `returnToList` is unused). The hook's real
  consumers are **AdminPermitTypes** + **AdminUsers**; don't force it onto Municipality where `RowLink` +
  the existing routing already do the job.
- **AdminUsers** (new view detail): add route `/admin/users/:id` (`RequireAdmin`) → a **view** page
  (`AdminUserDetail`) that **fetches its own data via `GET /admin/users/{id}`** (so a deep/refreshed nav
  works — do NOT rely on a list being loaded), showing email / status / verified, with **Deactivate**
  (active) / **Reactivate** (deactivated) actions via `apiCall`. The view calls **`usePageTitle`** (the
  user's email or "Admin") as its first hook (convention #13). `backLink` → `/admin/users`. The list rows
  become `RowLink` → `/admin/users/:id`; the inline "create admin" form stays on the list page. After
  deactivate/reactivate: refetch (stay on the view) — these are status toggles, not a "save" that bounces
  to the list. (A user has nothing to "edit"; it's a view + status actions.)

## 7. Excluded (keep current flows)

`MyApplications` (boater list), `Apply` (boater create flow), `AdminHarbor` (map editor),
`ApplicationWorkspace` (map workspace — already returns to the list on grant/propose). No changes.

## 8. Testing (convention #17)

- **Harness enhancement (required first):** `renderWithProviders` currently mounts a SINGLE
  `<Route path={opts.path}>`, so a `nav()` to a different URL renders nothing — it can't exercise
  cross-route navigation (row→detail, save→list). Add a multi-route render option, e.g.
  `renderWithProviders(<App-routes-subset>, { route })` accepting `routes: { path, element }[]` (mount a
  small `<Routes>` with both the list path and the `:param` detail path). Without this, the row-open /
  save-returns-to-list assertions can't pass. (Single-`path` mode stays for the existing single-page tests.)
- **`useListDetail`/`RowLink`** are exercised via page integration tests (not unit-tested in isolation).
- **AdminPermitTypes test** (extend, using the multi-route render): clicking a list `RowLink` navigates to
  the item (assert the editor opens); **Save now returns to the list** (assert the list is shown after a
  successful save, not the item — this is the behavior change). Mount both `/admin/permit-types` and
  `/admin/permit-types/:slug`.
- **Municipalities test** (extend): clicking a row navigates toward the detail URL (assert the nav target /
  the `RowLink` `to`). (Municipality's detail is a separate route; a full cross-route render is optional.)
- **AdminUsers test** (new): mount `/admin/users` + `/admin/users/:id`; MSW `GET /admin/users` (list) +
  `GET /admin/users/{id}` (the user) + `POST …/reactivate`. A row→view navigates to the detail (assert the
  user's email shows); the **reactivate** action on a deactivated user calls `POST …/reactivate` → success
  + status flips.
- **Backend:** `GET /admin/users/{id}` (200 / 404 / non-admin 403) + reactivate (status flip + non-admin
  403) tests; the full Go suite + isolation gate stay green.
- Gate: `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build` + clean `make generate`.

## 9. CLAUDE.md

Add a brief note (in the web conventions area, near #14/#15): CRUD list→detail pages use the shared
**`useListDetail`** + **`RowLink`** (full-row click → detail; back-to-list via `PageShell.backLink`;
single-form Save returns to the list, multi-section saves in place). New backend endpoint:
`POST /admin/users/{id}/reactivate` (the auth section's admin-user mechanics gain reactivate alongside
deactivate).

## 10. Out of scope / future

- A generic `<CrudPage>` mega-component (YAGNI — the hook + RowLink is the right level; pages keep their
  own field rendering).
- Read-only view modes for the editable entities (permit-types opens edit directly; a view mode is future).
- Bringing the map workspaces / boater views under the convention (different shapes).
- A "New" item URL (`/admin/x/new`) — the blank-draft-in-state flow stays as-is.

## 11. Definition of done

A shared `useListDetail` hook + `RowLink` component define the master-detail behavior once. On the
in-scope CRUD pages: clicking a row opens the item (permit-types/municipalities → edit; users → view);
every detail has back-to-list nav; a single-form Save returns to the list (permit-types changed
accordingly) while Municipality's sub-forms save in place. AdminUsers gains a row→view detail with
Deactivate/Reactivate, backed by a new `POST /admin/users/{id}/reactivate`. Integration tests cover the
row-open / save-returns-to-list / reactivate flows; the backend reactivate is tested; the full gate
(`go test` + `pnpm test` + `pnpm build` + clean `make generate`) passes. CLAUDE.md notes the convention.
