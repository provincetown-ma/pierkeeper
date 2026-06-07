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

## 5. Backend — reactivate endpoint (mirror DeactivateUser)

- Query `ReactivateUser :exec` (`queries/auth*.sql`): `UPDATE users SET status='active' WHERE id=$1`
  (RLS-tenant-scoped; mirror `DeactivateUser`'s shape). `sqlc generate`.
- `auth.Service.ReactivateUser(ctx, tenantID, userID)` mirroring `DeactivateUser` (`service.go:328`),
  **including whatever audit behavior `DeactivateUser` has** (convention #11 — if deactivate writes an
  audit row, reactivate does too; match it exactly).
- `POST /admin/users/{id}/reactivate` (`auth.RequireAdmin`, 204) in `openapi.yaml` + handler + `router.go`
  (mirror `POST /admin/users/{id}/deactivate`). Regenerate.
- Backend test: mirror the deactivate e2e/test — reactivate flips status `deactivated → active`; non-admin
  → 403.

## 6. Per-page application

- **AdminPermitTypes** (exemplar): rows become `RowLink` (full-row click → `/admin/permit-types/:slug`);
  the save's `onSuccess` now calls `returnToList()` (**changes today's nav-to-slug** — Save returns to
  the list); keep the breadcrumb + field validation + the rest. Refactor onto `useListDetail` (`listPath
  "/admin/permit-types"`, param `slug`).
- **Municipalities/Municipality**: the list rows become `RowLink` (full-row → `/admin/municipalities/:slug`);
  Municipality's multi-section sub-forms keep saving in place; the back-nav (`backLink`) stays. The inline
  "create municipality" form stays on the list page. Use `useListDetail` where it cleanly fits (the list
  page's open; Municipality is a distinct route so it reads the param directly — the hook helps the list
  side + `returnToList` is unused there since sub-forms save in place).
- **AdminUsers** (new view detail): add route `/admin/users/:id` → a **view** page (`AdminUserDetail` or
  inline) showing email / status / verified, with **Deactivate** (active) / **Reactivate** (deactivated)
  actions via `apiCall`. The list rows become `RowLink` → `/admin/users/:id`. The inline "create admin"
  form stays on the list page. After deactivate/reactivate: refresh (stay on the view) — these are status
  toggles, not a "save" that should bounce to the list. (A user has nothing to "edit"; it's a view +
  status actions.)

## 7. Excluded (keep current flows)

`MyApplications` (boater list), `Apply` (boater create flow), `AdminHarbor` (map editor),
`ApplicationWorkspace` (map workspace — already returns to the list on grant/propose). No changes.

## 8. Testing (convention #17)

- **`useListDetail`/`RowLink`** are exercised via page integration tests (not unit-tested in isolation).
- **AdminPermitTypes test** (extend): clicking a list row navigates to the item (assert the editor opens);
  **Save now returns to the list** (assert the list is shown after a successful save, not the item).
- **Municipalities test** (extend): clicking a row opens the detail (assert nav). 
- **AdminUsers test** (new/extend): a row→view opens (route to `/admin/users/:id` shows the user); the
  **reactivate** action on a deactivated user calls `POST …/reactivate` → success + status flips.
- **Backend:** the reactivate endpoint test (status flip + non-admin 403); the full Go suite + the
  isolation gate stay green.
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
