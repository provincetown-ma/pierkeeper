# Shared master-detail convention — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Define the list→detail interaction once in a shared `useListDetail` hook + `RowLink` component (full-row click opens the item, back-to-list nav, single-form Save returns to the list) and apply it to AdminPermitTypes, Municipalities, and a new AdminUsers row→view detail; add `GET /admin/users/{id}` + `POST /admin/users/{id}/reactivate`.

**Architecture:** Build the backend endpoints + the shared frontend pieces (incl. a multi-route test-harness option) first, then migrate the pages onto them with integration tests. The shared hook/component is the single definition so future tweaks propagate.

**Tech Stack:** Go (sqlc/pgx, oapi-codegen); React+Vite+TS, React Router, `@harbor/core` openapi-fetch; Vitest+RTL+MSW.

**Spec:** `docs/superpowers/specs/2026-06-07-master-detail-convention-design.md`

---

## Conventions (every task)
- **Backend:** `cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s`. `gofmt -w`. The reactivate/GET endpoints ARE a contract change → `export PATH="$PATH:$(go env GOPATH)/bin" && make generate` (regen `gen.go`+`schema.ts`; never hand-edit). sqlc: edit `queries/*.sql` then `sqlc generate`.
- **Frontend:** `pnpm --filter web test` (vitest run — exits) AND `pnpm --filter web build` (tsc strict) — both pass.
- Commit after each task; trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Branch `master-detail` off master.
- **The convention:** row-click opens via `RowLink` (whole row, accessible Link); back-to-list via `PageShell.backLink` (or the permit-types breadcrumb); single-form Save → `returnToList()`; multi-section pages save in place. Excluded: MyApplications, Apply, AdminHarbor, ApplicationWorkspace.

## File map
| File | Responsibility |
|---|---|
| `backend/queries/auth.sql`, `internal/auth/service.go`, `internal/api/admin_handlers.go`+`router.go`, `openapi/openapi.yaml` | `GET /admin/users/{id}` + reactivate |
| `web/src/lib/useListDetail.ts` (new) | the master-detail nav hook |
| `web/src/ui/RowLink.tsx` (new) | clickable full-row component |
| `web/src/test/renderWithProviders.tsx` | add multi-route render option |
| `web/src/pages/{AdminPermitTypes,Municipalities,AdminUsers}.tsx` + `AdminUserDetail` + tests | page migrations |
| `web/src/App.tsx` | add `/admin/users/:id` route |
| `CLAUDE.md` | convention note |

---

## Phase A — backend endpoints

### Task A1: `GET /admin/users/{id}` + `POST /admin/users/{id}/reactivate`

**Files:** `backend/queries/auth.sql`, `internal/auth/service.go`, `internal/api/admin_handlers.go`, `internal/api/router.go`, `openapi/openapi.yaml`, the admin-user e2e test.

- [ ] **Step 1 — read the deactivate path to mirror.** `internal/api/admin_handlers.go` (the `DeactivateAdmin` handler ~:86 — note the `RealmTenant`+`RoleAdmin` guard returning 403, the 204 response), `internal/auth/service.go` `DeactivateUser` (~:327, plain `WithTenantTx` → query, NO audit), `queries/auth.sql` `DeactivateUser` (sets `status='deactivated'`) + the existing **`GetUserByID :one`** query (confirm its columns — does it return id/email/status/email_verified, matching the `AdminUser`/`ListAdmins` row shape?), `router.go:106-108` (the `/admin/users` routes), `openapi.yaml` the `/admin/users/{id}/deactivate` op + the response schema `ListAdmins` returns (the `AdminUser` shape).
- [ ] **Step 2 — reactivate query.** Add `ReactivateUser :exec` to `queries/auth.sql`: `UPDATE users SET status = 'active' WHERE id = $1` (RLS-scoped; mirror `DeactivateUser` exactly, only the value differs). If `GetUserByID` doesn't already return the columns the `AdminUser` API shape needs, adjust/add a query that does. `cd backend && sqlc generate`.
- [ ] **Step 3 — service.** `auth.Service.ReactivateUser(ctx, tenantID, userID uuid.UUID) error` mirroring `DeactivateUser` (one `WithTenantTx` → `ReactivateUser`; no audit, matching deactivate). Add `auth.Service.GetAdminUser(ctx, tenantID, userID)` (or reuse an existing getter) returning the row for the GET handler.
- [ ] **Step 4 — OpenAPI + handlers.** Add to `openapi.yaml`: `GET /admin/users/{id}` (200 → the `AdminUser` schema, 404, 401, 403) and `POST /admin/users/{id}/reactivate` (204, 401, 403). `make generate`. Implement both handlers in `admin_handlers.go` mirroring `DeactivateAdmin`'s **exact** guard (`RealmTenant`+`RoleAdmin` → 403 otherwise; tenant from context). The GET maps the row → the `AdminUser` API shape (like `ListAdmins` does); 404 on not-found. Wire both in `router.go` (`GET /admin/users/{id}`, `POST /admin/users/{id}/reactivate`).
- [ ] **Step 5 (TDD) — e2e** (extend the admin-user e2e test, e.g. `internal/api/*users*_test.go` or the auth e2e): `GET /admin/users/{id}` returns the user (200, correct email/status) for a tenant admin; unknown id → 404; a non-admin (authenticated tenant user) → 403. `reactivate`: deactivate a user, then reactivate → status flips to `active`; non-admin → 403. (Reuse the existing admin-user test setup.)
- [ ] **Step 6 — gate.** Full backend suite green; `gofmt -w`; re-run `make generate` + `git diff --exit-code` clean (the new ops are committed). Commit: `feat(auth): GET /admin/users/{id} + POST /admin/users/{id}/reactivate`.

## Phase B — shared frontend pieces

### Task B1: `useListDetail` + `RowLink` + multi-route harness option

**Files:** `web/src/lib/useListDetail.ts` (new), `web/src/ui/RowLink.tsx` (new), `web/src/test/renderWithProviders.tsx`, a small test.

- [ ] **Step 1 — `web/src/lib/useListDetail.ts`:**
```ts
import { useNavigate, useParams } from "react-router-dom";
export function useListDetail(listPath: string, paramName = "id") {
  const params = useParams();
  const nav = useNavigate();
  const key = params[paramName];
  return {
    key,
    isOpen: !!key,
    open: (k: string) => nav(`${listPath}/${k}`),
    returnToList: () => nav(listPath),
  };
}
```
- [ ] **Step 2 — `web/src/ui/RowLink.tsx`:**
```tsx
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
/** A clickable full-row list item: the whole row navigates to `to`; `actions` (e.g. a Deactivate
 *  button) sit OUTSIDE the link so they don't trigger navigation. Keyboard-accessible (real Link). */
export function RowLink({ to, actions, children }: { to: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center justify-between px-4 py-3 hover:bg-slate-50">
      <Link to={to} className="flex-1 min-w-0 block">{children}</Link>
      {actions && <div className="ml-3 shrink-0" onClick={(e) => e.stopPropagation()}>{actions}</div>}
    </li>
  );
}
```
(Match the existing list-row padding/classes used in AdminUsers/Municipalities so the look is identical.)
- [ ] **Step 3 — multi-route harness option** (`web/src/test/renderWithProviders.tsx`): add support for mounting MORE than one route so a test can exercise cross-route navigation. Keep the existing single-`path` mode; add an optional `routes?: { path: string; element: ReactNode }[]` — when provided, render `<Routes>{routes.map(r => <Route key={r.path} path={r.path} element={r.element}/>)}</Routes>` instead of the single route. (`ui` is still accepted for the single-page case.) Don't break existing tests.
- [ ] **Step 4 (TDD) — a small harness test** proving multi-route nav works: a tiny two-route fixture (a "list" with a `RowLink` to `/x/1`, and a `:id` detail showing the id) → `renderWithProviders` with `routes: [...]`, click the row, assert the detail renders. (Or fold this proof into B-step verification.) `pnpm --filter web test` + `build` pass.
- [ ] **Step 5 — commit:** `feat(web): useListDetail hook + RowLink + multi-route test harness`.

## Phase C — page migrations

### Task C1: AdminPermitTypes — RowLink rows + Save→list + useListDetail + test

**Files:** `web/src/pages/AdminPermitTypes.tsx`, `web/src/pages/AdminPermitTypes.test.tsx`.
- [ ] **Step 1 — migrate:** replace the per-row **"edit" button** with a **`RowLink`** to `/admin/permit-types/${p.slug}` wrapping the row content; **move the existing per-row `delete` button into the `RowLink` `actions` slot** (it sits outside the Link + `stopPropagation`, so clicking delete doesn't navigate — keep it working). Adopt `useListDetail("/admin/permit-types", "slug")` for `key`/`returnToList`. In the save `onSuccess` (`:271-278`): **keep the `void load()` call**, and replace ONLY the `nav('/admin/permit-types/${returnedSlug}')` branch with **`returnToList()`** (Save → list; the URL-effect at `:108-133` closes the editor since the slug param is gone). Keep the breadcrumb, field validation, `usePageTitle`, the "New" blank-draft flow (unchanged).
- [ ] **Step 2 — test** (extend `AdminPermitTypes.test.tsx`, using the **multi-route** harness): mount `/admin/permit-types` + `/admin/permit-types/:slug`; MSW list + by-slug + POST. (a) Click a list `RowLink` → assert the editor opens (the item's name shows in the form / the breadcrumb). (b) **Save returns to the list:** fill a valid new type, POST 200 → assert the success flash AND that the **list view is shown** — assert the editor closed by checking the **"New permit type" button reappears** (`findByRole("button", {name:/new permit type/i})`) and the form is gone. (Asserting a *new data row* requires a **stateful** GET mock — return the created type after the POST, like `Municipalities.test.tsx`/`AdminUsers.test.tsx` do — only do that if you make the GET stateful; otherwise assert the editor-closed/list-shown state.) Keep the existing validation/409 assertions (adjust for the new nav).
- [ ] **Step 3** — `pnpm --filter web test` + `build` pass. Commit: `refactor(web): AdminPermitTypes row-click + save-returns-to-list (useListDetail/RowLink)`.

### Task C2: Municipalities — RowLink rows

**Files:** `web/src/pages/Municipalities.tsx`, `web/src/pages/Municipalities.test.tsx`.
- [ ] **Step 1 — migrate:** replace the list rows (the name `Link` + the "Manage →" link) with a single **`RowLink`** to `/admin/municipalities/${m.slug}` wrapping the row content (name + any sub-text). The inline "create municipality" form + the multi-section detail (`Municipality.tsx`, separate route) are unchanged. (Don't force `useListDetail` here — `RowLink` carries it; the spec notes the hook is marginal on this page.)
- [ ] **Step 2 — test** (extend `Municipalities.test.tsx`): after the list loads (apex render), assert a municipality row is a link to `/admin/municipalities/{slug}` (the `RowLink` `to`) — i.e. clicking it would navigate to the detail. (Full cross-route render is optional; asserting the link target is sufficient since Municipality is a separate route component.)
- [ ] **Step 3** — green. Commit: `refactor(web): Municipalities row-click via RowLink`.

### Task C3: AdminUsers list RowLink + new AdminUserDetail view + reactivate

**Files:** `web/src/pages/AdminUsers.tsx`, `web/src/pages/AdminUserDetail.tsx` (new), `web/src/App.tsx`, `web/src/pages/AdminUsers.test.tsx`.
- [ ] **Step 1 — `AdminUserDetail.tsx` (new view page):** route `/admin/users/:id`. `usePageTitle(user?.email ?? "Admin")` as the first hook. `<PageShell title backLink={{to:"/admin/users", label:"Admins"}}>`. Fetch the user via `GET /admin/users/{id}` on mount (`api.GET("/admin/users/{id}", { params:{ path:{ id }}})`; handle 404 → a not-found inline body, like Municipality's). Show email / status / verified. Actions via `apiCall`: **Deactivate** (when `status==="active"`) → `POST /admin/users/{id}/deactivate`; **Reactivate** (when `status==="deactivated"`) → `POST /admin/users/{id}/reactivate`; on success refetch the user (stay on the view), flash success. Use `ui` `Button`/`Card`.
- [ ] **Step 2 — `App.tsx`:** add `<Route path="/admin/users/:id" element={<RequireAdmin><AdminUserDetail/></RequireAdmin>}/>` (mirror the `/admin/users` guard). Keep `/admin/users`.
- [ ] **Step 3 — `AdminUsers.tsx` list:** replace the read-only `<li>` rows with **`RowLink`** to `/admin/users/${a.id}` wrapping the email/status content, with the existing **Deactivate** button as `actions` (so it still works inline without navigating). Keep the inline create-admin form on the list page.
- [ ] **Step 4 — test** (extend `AdminUsers.test.tsx`, multi-route harness): mount `/admin/users` + `/admin/users/:id`; MSW `GET /admin/users` (list incl. a deactivated user), `GET /admin/users/{id}` (the user), `POST /admin/users/{id}/reactivate`. (a) Click a user `RowLink` → assert the detail renders (the user's email shows). (b) On a **deactivated** user's detail, click **Reactivate** → assert `POST …/reactivate` fired + the status flips to active (refetch returns active) + a success flash.
- [ ] **Step 5** — `pnpm --filter web test` + `build` pass. Commit: `feat(web): AdminUsers row→view detail + reactivate (RowLink)`.

## Phase D — docs + ship

### Task D1: CLAUDE.md + full gate (controller ships)

- [ ] **Step 1 — CLAUDE.md:** (a) a brief web-conventions note: CRUD list→detail pages use the shared **`useListDetail`** + **`RowLink`** (full-row click → detail; back-to-list via `PageShell.backLink`/breadcrumb; single-form Save returns to the list, multi-section saves in place). (b) the auth section's admin-user mechanics gain **`GET /admin/users/{id}`** + **`POST /admin/users/{id}/reactivate`** (alongside deactivate; `RealmTenant`+`RoleAdmin`).
- [ ] **Step 2 — full gate:**
  ```
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  cd .. && pnpm --filter web test && pnpm --filter web build
  export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code
  ```
- [ ] **Step 3** — controller runs superpowers:finishing-a-development-branch: merge `master-detail` → master, push (backend + SPA rebuild, no migration), verify live on `harbormaster.boats` (health 200 + new bundle; `/api/v1/admin/users/{id}` unauth → 401).

## Definition of done (spec §11)
A shared `useListDetail` + `RowLink` define the master-detail behavior once. Clicking a row opens the item (permit-types/municipalities → edit; users → a view that fetches via `GET /admin/users/{id}`); every detail has back-to-list nav; single-form Save returns to the list (permit-types changed) while Municipality sub-forms save in place. AdminUsers gains a row→view detail with Deactivate/Reactivate backed by `POST /admin/users/{id}/reactivate`. Integration tests (multi-route harness) cover row-open / save-returns-to-list / reactivate; the backend endpoints are tested; the full gate passes. CLAUDE.md notes the convention.
