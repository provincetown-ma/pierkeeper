# Vessels — Phase 1b Implementation Plan (HM read surfaces)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the harbormaster read visibility into vessels — a flat **all-vessels table** (`/admin/vessels`), the **users directory** broadened to all tenant users (role filter + vessel counts), and each user's vessels on their detail page.

**Architecture:** Add a new `ListTenantUsers` query (role filter + a `LEFT JOIN` vessel count) consumed by the broadened `GET /admin/users` handler (the existing admins-only `ListTenantAdmins`/`auth.ListAdmins` stays untouched — the platform console depends on it). Add `vessels.Service.ListForTenant`/`ListForUser` (the former uses the pre-staged `ListVesselsForTenant` query) + admin read endpoints. Web: a new `AdminVessels` table page, a broadened `AdminUsers` directory (All/Admins/Boaters filter), and vessels on `AdminUserDetail`. All HM-read, no data-model change.

**Tech Stack:** Go (chi, pgx, sqlc), OpenAPI (oapi-codegen / openapi-typescript), React + Vite + TS + Tailwind + `@harbor/core`, Vitest+RTL+MSW.

**Spec:** `docs/superpowers/specs/2026-06-08-vessels-design.md` (Phase 1b, §6/§7/§9).

---

## Context for the implementer (read before starting)

- **Conventions (CLAUDE.md):** OpenAPI spec first → `make generate` regenerates both ends (#1); sqlc is the DB boundary (#2); tenant from context only (#4); app queries run in `WithTenantTx` (#5); DRY + consume generated `@harbor/core` types, no `as never` (#15); all code ships with tests (#17); keep CLAUDE.md current in the same change (#12).
- **The build gate (after each task):** `cd backend && go test ./... -timeout 360s` + `pnpm --filter web test` + `pnpm --filter web build` + `make generate` no-diff. Integration tests use `internal/testutil` (testcontainers or `HARBOR_TEST_DATABASE_URL`).
- **CRITICAL — do NOT touch `ListTenantAdmins` / `auth.ListAdmins`.** `auth.ListAdmins` (`internal/auth/service.go:316`) is consumed by the **super-admin municipality-detail** (`internal/api/platform_handlers.go:29`) and MUST stay admins-only. Phase 1b adds a SEPARATE `ListTenantUsers` query/method for the broadened HTTP endpoint.
- **The broadened endpoint keeps `operationId: listAdmins`** (additive `?role` param + optional `vesselCount` on `AdminUser`) — the handler `ListAdmins` (`admin_handlers.go:36`) is rewired to call `ListTenantUsers`; `targetTenant(ctx, id, slug)` (super-admin `?tenantSlug` resolution) is preserved.
- **Pre-staged query:** `ListVesselsForTenant` (`backend/queries/vessels.sql:38`) + its generated `ListVesselsForTenantRow` already exist (Phase 1a) — Phase 1b just adds the service method + handler that consume it. No new sqlc for the all-vessels read.
- **Tenant resolution for the new vessel-admin reads:** mirror `GetAdminUser` (`admin_handlers.go:88`) — restrict to a **tenant admin** (`id.Realm == auth.RealmTenant && id.Role == auth.RoleAdmin`, else 403) and use `id.TenantID`. (Super-admins manage via the platform console, not these tenant-scoped vessel reads.)
- **pgtype helpers** (`fromPgUUID`, `decodeFieldValues`) already exist in `internal/vessels/service.go` (Phase 1a) — reuse them.
- Reference skills: @superpowers:test-driven-development, @superpowers:subagent-driven-development.

---

## File Structure

| File | Responsibility | Task |
|------|----------------|------|
| `backend/queries/auth.sql` (Modify) | `ListTenantUsers` (role filter + vessel count) | 1 |
| `backend/internal/db/gen/*` (Generated) | `make sqlc` | 1 |
| `backend/internal/auth/service.go` (Modify) | `ListTenantUsers(ctx, tid, role)` | 2 |
| `backend/internal/vessels/service.go` (Modify) | `ListForTenant` (+ `TenantVessel` DTO) + `ListForUser` | 2 |
| `backend/internal/vessels/service_test.go` (Modify) | tests for the two new methods | 2 |
| `openapi/openapi.yaml` (Modify) | `AdminUser.vesselCount`; `?role` param; `AdminVessel` schema; `/admin/vessels` + `/admin/users/{id}/vessels` paths | 3 |
| `backend/internal/api/gen.go` + `packages/core/src/generated/schema.ts` (Generated) | `make generate` | 3 |
| `backend/internal/api/admin_handlers.go` (Modify) | broaden `ListAdmins`; add `GetAdminUserVessels` | 4 |
| `backend/internal/api/vessel_handlers.go` (Modify) | add `ListAdminVessels` + `adminVesselToAPI` | 4 |
| `backend/internal/api/router.go` (Modify) | wire `/admin/vessels` + `/admin/users/{id}/vessels` | 4 |
| `backend/internal/api/admin_vessels_e2e_test.go` (Create) | e2e: directory + counts + all-vessels + 403 | 4 |
| `web/src/pages/AdminVessels.tsx` (Create) | flat all-vessels table | 5 |
| `web/src/pages/AdminVessels.test.tsx` (Create) | integration test | 5 |
| `web/src/App.tsx` (Modify) | route `/admin/vessels` | 5 |
| `web/src/pages/Harbor.tsx` (Modify) | "All vessels" link; "Manage admins" → "Users" | 5, 6 |
| `web/src/pages/AdminUsers.tsx` (Modify) | directory: role filter + vessel count | 6 |
| `web/src/pages/AdminUserDetail.tsx` (Modify) | show the user's vessels | 6 |
| `web/src/pages/AdminUsers.test.tsx` (Modify) | filter + per-user vessels | 6 |
| `CLAUDE.md` (Modify) | document Phase 1b | 7 |

---

## Task 1: `ListTenantUsers` query

**Files:** Modify `backend/queries/auth.sql`; regenerate `backend/internal/db/gen/`.

- [ ] **Step 1: Add the query to `backend/queries/auth.sql`** (after `ListTenantAdmins`, which stays untouched):

```sql
-- name: ListTenantUsers :many
-- All tenant users (RLS-scoped), optionally filtered by role, with a vessel count.
-- role: 'all' (no filter), 'admin', or 'user'. The platform console keeps using the
-- admins-only ListTenantAdmins; this powers the broadened /admin/users directory.
SELECT u.id, u.email, u.role, u.status, u.email_verified_at, u.display_name, u.created_at,
       COALESCE(vc.cnt, 0)::int AS vessel_count
FROM users u
LEFT JOIN (SELECT user_id, count(*) AS cnt FROM vessels GROUP BY user_id) vc ON vc.user_id = u.id
WHERE (sqlc.arg(role)::text = 'all' OR u.role = sqlc.arg(role)::text)
ORDER BY u.created_at;
```

- [ ] **Step 2: Generate** — `cd /Users/arelenglish/Developer/harbor_master/backend && make sqlc` (or `$(go env GOPATH)/bin/sqlc generate`). Confirm a `ListTenantUsers(ctx, role string)` method + `ListTenantUsersRow` (with `VesselCount int32`) appear in `internal/db/gen/`.
- [ ] **Step 3: Compile** — `cd backend && go build ./...` → PASS.
- [ ] **Step 4: Commit** `backend/queries/auth.sql` + `backend/internal/db/gen/`:

```bash
git add backend/queries/auth.sql backend/internal/db/gen/
git commit -m "feat(vessels): ListTenantUsers query (role filter + vessel count)"
```

---

## Task 2: Service methods

**Files:** Modify `backend/internal/auth/service.go`, `backend/internal/vessels/service.go`, `backend/internal/vessels/service_test.go`.

- [ ] **Step 1: Add `auth.Service.ListTenantUsers`** (`internal/auth/service.go`, next to `ListAdmins` — do NOT modify `ListAdmins`):

```go
// ListTenantUsers lists a tenant's users (optionally filtered by role) with a vessel
// count, for the broadened admin users directory. RLS-scoped. role ∈ {all, admin, user}.
func (s *Service) ListTenantUsers(ctx context.Context, tenantID uuid.UUID, role string) ([]gen.ListTenantUsersRow, error) {
	var rows []gen.ListTenantUsersRow
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		r, e := q.ListTenantUsers(ctx, role)
		rows = r
		return e
	})
	return rows, err
}
```

- [ ] **Step 2: Add to `internal/vessels/service.go`** the `TenantVessel` DTO + `ListForTenant` + `ListForUser`:

```go
// TenantVessel is a vessel with its owner, for the HM all-vessels table.
type TenantVessel struct {
	ID                uuid.UUID
	UserID            uuid.UUID
	OwnerEmail        string
	OwnerName         *string
	VesselTypeID      uuid.UUID
	TypeName          string
	Name              string
	LengthFt          float64
	Commercial        bool
	InsurancePolicyID *uuid.UUID
	FieldValues       map[string]any
}

// ListForTenant lists EVERY vessel in the tenant (HM view), with owner info. RLS-scoped.
func (s *Service) ListForTenant(ctx context.Context, tid uuid.UUID) ([]TenantVessel, error) {
	var out []TenantVessel
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListVesselsForTenant(ctx)
		if e != nil {
			return e
		}
		for _, r := range rows {
			out = append(out, TenantVessel{
				ID: r.ID, UserID: r.UserID, OwnerEmail: r.OwnerEmail, OwnerName: r.OwnerName,
				VesselTypeID: r.VesselTypeID, TypeName: r.TypeName, Name: r.Name,
				LengthFt: r.LengthFt, Commercial: r.Commercial,
				InsurancePolicyID: fromPgUUID(r.InsurancePolicyID),
				FieldValues:       decodeFieldValues(r.FieldValues),
			})
		}
		return nil
	})
	return out, err
}

// ListForUser lists one user's vessels for the HM (any user in the tenant; RLS-scoped).
// Same query as ListMine but named for the admin-view caller (the route guards admin).
func (s *Service) ListForUser(ctx context.Context, tid, userID uuid.UUID) ([]Vessel, error) {
	return s.ListMine(ctx, tid, userID)
}
```

- [ ] **Step 3: Add tests** to `internal/vessels/service_test.go` (mirror the existing `TestService_*` setup — seed a tenant, two users, create vessels): `ListForTenant` returns ALL users' vessels with `OwnerEmail` populated (user A's + user B's); `ListForUser(B)` returns only B's; both RLS-scoped (a tenant-2 tx sees none). Reuse the existing fixture helpers in the file.

- [ ] **Step 4: Run** — `cd /Users/arelenglish/Developer/harbor_master/backend && go test ./internal/vessels/ ./internal/auth/ -timeout 300s` → PASS. `go build ./...`.

- [ ] **Step 5: Commit:**

```bash
git add backend/internal/auth/service.go backend/internal/vessels/service.go backend/internal/vessels/service_test.go
git commit -m "feat(vessels): service reads — ListTenantUsers, ListForTenant, ListForUser"
```

---

## Task 3: OpenAPI — schema + paths

**Files:** Modify `openapi/openapi.yaml`; regenerate.

- [ ] **Step 1: Add `vesselCount` to the `AdminUser` schema** (optional — NOT in `required`):

```yaml
    AdminUser:
      type: object
      required: [id, email, role, status, emailVerified]
      properties:
        id: { type: string, format: uuid }
        email: { type: string }
        role: { type: string }
        status: { type: string }
        displayName: { type: string, nullable: true }
        emailVerified: { type: boolean }
        vesselCount: { type: integer, description: "number of vessels this user owns (admin directory)" }
```

- [ ] **Step 2: Add the `?role` query param to `GET /admin/users`** (alongside the existing `tenantSlug` param):

```yaml
      - in: query
        name: role
        schema: { type: string, enum: [all, admin, user] }
        description: "filter the directory by role (default all)"
```

- [ ] **Step 3: Add the `AdminVessel` schema** (the all-vessels row with owner info):

```yaml
    AdminVessel:
      type: object
      required: [id, userId, ownerEmail, vesselTypeId, typeName, name, lengthFt, commercial, fieldValues]
      properties:
        id: { type: string, format: uuid }
        userId: { type: string, format: uuid }
        ownerEmail: { type: string }
        ownerName: { type: string, nullable: true }
        vesselTypeId: { type: string, format: uuid }
        typeName: { type: string }
        name: { type: string }
        lengthFt: { type: number }
        commercial: { type: boolean }
        insurancePolicyId: { type: string, format: uuid, nullable: true }
        fieldValues: { type: object, additionalProperties: true }
```

- [ ] **Step 4: Add the two paths** (mirror the existing admin GETs' response/error style — 401/403, and 404 for the user-vessels path):

```yaml
  /admin/vessels:
    get:
      operationId: listAdminVessels
      summary: Every vessel in the tenant, with owner (admin)
      responses:
        "200": { description: vessels, content: { application/json: { schema: { type: array, items: { $ref: "#/components/schemas/AdminVessel" } } } } }
        "401": { description: not authenticated }
        "403": { description: forbidden }
  /admin/users/{id}/vessels:
    get:
      operationId: getAdminUserVessels
      summary: One user's vessels (admin)
      parameters:
        - in: path
          name: id
          required: true
          schema: { type: string, format: uuid }
      responses:
        "200": { description: vessels, content: { application/json: { schema: { type: array, items: { $ref: "#/components/schemas/Vessel" } } } } }
        "401": { description: not authenticated }
        "403": { description: forbidden }
```

- [ ] **Step 5: Generate** — `cd /Users/arelenglish/Developer/harbor_master && PATH="$(go env GOPATH)/bin:$PATH" make generate`. The strict-server interface gains `ListAdminVessels` + `GetAdminUserVessels`; `ListAdminsParams` gains `Role`. Add stub handlers if the build requires `*Server` to satisfy the interface (Task 4 replaces them) — OR implement directly in Task 4 (this task only changes the spec + regenerates; if `go build` fails because the new methods are unimplemented, add the two stubs in `vessel_handlers.go`/`admin_handlers.go` returning `nil, errors.New("not implemented")` and note it). Run `cd backend && go build ./...`.
- [ ] **Step 6: Verify** — `make generate` again → no diff. `pnpm --filter web build` → PASS.
- [ ] **Step 7: Commit:**

```bash
git add openapi/openapi.yaml backend/internal/api/gen.go packages/core/src/generated/schema.ts backend/internal/api/
git commit -m "feat(vessels): OpenAPI — admin vessel reads + AdminUser.vesselCount + ?role"
```

---

## Task 4: Handlers + routes + e2e

**Files:** Modify `backend/internal/api/admin_handlers.go`, `backend/internal/api/vessel_handlers.go`, `backend/internal/api/router.go`; Create `backend/internal/api/admin_vessels_e2e_test.go`.

- [ ] **Step 1: Broaden the `ListAdmins` handler** (`admin_handlers.go`) to call `ListTenantUsers` with the role param + map `vesselCount`. Keep `targetTenant` + the 401/403 arms:

```go
func (s *Server) ListAdmins(ctx context.Context, req ListAdminsRequestObject) (ListAdminsResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return ListAdmins401Response{}, nil
	}
	tid, _, ok := s.targetTenant(ctx, id, req.Params.TenantSlug)
	if !ok {
		return ListAdmins403Response{}, nil
	}
	role := "all"
	if req.Params.Role != nil && string(*req.Params.Role) != "" {
		role = string(*req.Params.Role)
	}
	rows, err := s.auth.ListTenantUsers(ctx, tid, role)
	if err != nil {
		return nil, err
	}
	out := make([]AdminUser, 0, len(rows))
	for _, r := range rows {
		cnt := int(r.VesselCount)
		out = append(out, AdminUser{
			Id: r.ID, Email: r.Email, Role: r.Role, Status: r.Status,
			DisplayName: r.DisplayName, EmailVerified: r.EmailVerifiedAt.Valid,
			VesselCount: &cnt,
		})
	}
	return ListAdmins200JSONResponse(out), nil
}
```

- [ ] **Step 2: Add `GetAdminUserVessels`** (`admin_handlers.go`) — tenant-admin only (mirror `GetAdminUser`'s realm check):

```go
func (s *Server) GetAdminUserVessels(ctx context.Context, req GetAdminUserVesselsRequestObject) (GetAdminUserVesselsResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return GetAdminUserVessels401Response{}, nil
	}
	if id.Realm != auth.RealmTenant || id.Role != auth.RoleAdmin {
		return GetAdminUserVessels403Response{}, nil
	}
	vs, err := s.vessels.ListForUser(ctx, id.TenantID, req.Id)
	if err != nil {
		return nil, err
	}
	out := make([]Vessel, 0, len(vs))
	for _, v := range vs {
		out = append(out, vesselToAPI(v))
	}
	return GetAdminUserVessels200JSONResponse(out), nil
}
```

- [ ] **Step 3: Add `ListAdminVessels` + `adminVesselToAPI`** (`vessel_handlers.go`) — tenant-admin only:

```go
func (s *Server) ListAdminVessels(ctx context.Context, _ ListAdminVesselsRequestObject) (ListAdminVesselsResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return ListAdminVessels401Response{}, nil
	}
	if id.Realm != auth.RealmTenant || id.Role != auth.RoleAdmin {
		return ListAdminVessels403Response{}, nil
	}
	vs, err := s.vessels.ListForTenant(ctx, id.TenantID)
	if err != nil {
		return nil, err
	}
	out := make([]AdminVessel, 0, len(vs))
	for _, v := range vs {
		out = append(out, adminVesselToAPI(v))
	}
	return ListAdminVessels200JSONResponse(out), nil
}

func adminVesselToAPI(v vessels.TenantVessel) AdminVessel {
	out := AdminVessel{
		Id: v.ID, UserId: v.UserID, OwnerEmail: v.OwnerEmail, OwnerName: v.OwnerName,
		VesselTypeId: v.VesselTypeID, TypeName: v.TypeName, Name: v.Name,
		LengthFt: float32(v.LengthFt), Commercial: v.Commercial, FieldValues: v.FieldValues,
	}
	if out.FieldValues == nil {
		out.FieldValues = map[string]interface{}{}
	}
	if v.InsurancePolicyID != nil {
		idv := *v.InsurancePolicyID
		out.InsurancePolicyId = &idv
	}
	return out
}
```

(Remove any Task-3 stubs for these two methods.)

- [ ] **Step 4: Wire routes** in `router.go` inside the `r.Use(auth.RequireAdmin)` group (near the other `/admin/users` routes):

```go
	r.Get("/admin/vessels", si.ListAdminVessels)
	r.Get("/admin/users/{id}/vessels", si.GetAdminUserVessels)
```

- [ ] **Step 5: Write `backend/internal/api/admin_vessels_e2e_test.go`** (mirror `admin_user_detail_e2e_test.go` for the admin login + `vessels_e2e_test.go` for vessel creation): seed a tenant admin (super-admin creates + claim password + login) + a boater (register) who creates a vessel; assert `GET /admin/users` (no role) returns BOTH users with `vesselCount` (boater=1, admin=0); `GET /admin/users?role=user` returns only the boater; `GET /admin/users/{boaterId}/vessels` returns the boater's vessel; `GET /admin/vessels` returns the vessel with `ownerEmail`; a NON-admin (plain user) GET on `/admin/vessels` and `/admin/users/{id}/vessels` → 403; unauth → 401. (Use the existing test harness `setupAPI`/`setupMapAPI` — pick whichever seeds vessel types so the boater can create a vessel; `setupMapAPI` is used by `vessels_e2e_test.go`.)

- [ ] **Step 6: Run** — `cd /Users/arelenglish/Developer/harbor_master/backend && go test ./internal/api/ -run "AdminVessel|Vessel" -timeout 300s` → PASS, then the full gate `go test ./... -timeout 360s` (incl. the platform console tests — confirm the broadened `/admin/users` didn't regress the municipality-detail admins-only view).

- [ ] **Step 7: Commit:**

```bash
git add backend/internal/api/admin_handlers.go backend/internal/api/vessel_handlers.go backend/internal/api/router.go backend/internal/api/admin_vessels_e2e_test.go
git commit -m "feat(vessels): admin read handlers + routes (all-vessels, user vessels, directory) + e2e"
```

---

## Task 5: Web — AdminVessels table

**Files:** Create `web/src/pages/AdminVessels.tsx`, `web/src/pages/AdminVessels.test.tsx`; Modify `web/src/App.tsx`, `web/src/pages/Harbor.tsx`.

- [ ] **Step 1: Write the failing test** `web/src/pages/AdminVessels.test.tsx` (mirror `AdminPermitTypes.test.tsx`: MSW + `renderWithProviders`, `defaultMe` is a tenant admin): MSW `GET /admin/vessels` returns 2 rows (a commercial powerboat owned by "jane@x" + a kayak owned by "sam@x"). Render `<AdminVessels/>` at `/admin/vessels`; assert both owner emails + both type names + a "commercial" indicator on the powerboat row appear (after the loading state).

- [ ] **Step 2: Run** → FAIL (no AdminVessels).

- [ ] **Step 3: Write `web/src/pages/AdminVessels.tsx`** — `usePageTitle("All vessels")` FIRST hook; fetch `GET /admin/vessels` on mount; `PageShell` (title "All vessels", `backLink={{ to: "/", label: "Harbor" }}`, `maxWidth="max-w-4xl"`); a table/list of rows: owner (`ownerName || ownerEmail`) · `typeName` · `name` · `lengthFt` ft · a commercial badge when `commercial` · registration/town-permit from `fieldValues.registration_number`/`fieldValues.town_permit_number`. Loading + empty states. Consume `components["schemas"]["AdminVessel"]` from `@harbor/core`. (Use a simple responsive table or stacked rows; match the dense admin-list aesthetic.)

- [ ] **Step 4: Route + nav.** `App.tsx` uses JSX `<Route>` elements with **`RequireAdmin`** (NOT `AdminGuard` — that component doesn't exist). Import `AdminVessels` and add, mirroring the existing `/admin/users` route verbatim:
  ```tsx
  <Route path="/admin/vessels" element={<RequireAdmin><AdminVessels /></RequireAdmin>} />
  ```
  (Read the existing `/admin/users` `<Route>` in `App.tsx` and copy its exact structure/guard.) `Harbor.tsx`: add an admin overlay link `<Link to="/admin/vessels" className="block hover:underline" style={{ color: brand }}>All vessels</Link>` next to the "Permit types" link (match the surrounding `{isAdmin && (<Link …/>)}` blocks).

- [ ] **Step 5: Run** — `pnpm --filter web test -- AdminVessels` → PASS; `pnpm --filter web test` (full) → PASS; `pnpm --filter web build` → PASS.

- [ ] **Step 6: Commit:**

```bash
git add web/src/pages/AdminVessels.tsx web/src/pages/AdminVessels.test.tsx web/src/App.tsx web/src/pages/Harbor.tsx
git commit -m "feat(web): admin all-vessels table (/admin/vessels)"
```

---

## Task 6: Web — broaden AdminUsers directory + vessels on detail

**Files:** Modify `web/src/pages/AdminUsers.tsx`, `web/src/pages/AdminUserDetail.tsx`, `web/src/pages/AdminUsers.test.tsx`, `web/src/pages/Harbor.tsx`.

- [ ] **Step 1: Extend the test** `web/src/pages/AdminUsers.test.tsx`: add a test that the directory renders an **All / Admins / Boaters** filter; with the filter on "Boaters" the page calls `GET /admin/users?role=user` (assert via a MSW handler that captures the query, or that only the boater row shows); each row shows the `vesselCount`. Add a test for `AdminUserDetail` showing a user's vessels: MSW `GET /admin/users/{id}` (the user) + `GET /admin/users/{id}/vessels` (1 vessel) → the vessel's name/type renders.

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Broaden `AdminUsers.tsx`:** Note the page currently (a) defines a **hand-rolled local `type AdminUser`** that lacks `vesselCount`, and (b) gates `load()` behind `!isPlatform` with `query: isPlatform ? { tenantSlug } : {}`. So:
  - **Add `vesselCount?: number | null` to the local `AdminUser` type** (or, preferred per #15, re-point the page to `components["schemas"]["AdminUser"]` like `AdminUserDetail.tsx` already does).
  - Add a `role` filter state (`"all" | "admin" | "user"`, default `"all"`); **merge `role` into the query object on BOTH branches** (`query: { role, ...(isPlatform ? { tenantSlug } : {}) }`); add `role` (+ `tenantSlug`) to the `load` `useCallback` deps and a `useEffect` that re-fetches when `role` changes (the platform path still requires a `tenantSlug` before it loads — preserve that gating).
  - Render a small segmented filter (All / Admins / Boaters); add a vessel-count to each `RowLink` body (`{a.vesselCount ?? 0} vessel(s)`); keep the create-admin form + deactivate. Update `usePageTitle`/heading from "Manage admins" → "Users" (the page is now the directory; admin creation stays).

- [ ] **Step 4: Show vessels on `AdminUserDetail.tsx`:** after loading the user, fetch `GET /admin/users/{id}/vessels` and render the vessels as read-only cards (name · typeName · lengthFt ft · commercial badge · key fields) under the user's info; empty → "No vessels." Consume `components["schemas"]["Vessel"]`.

- [ ] **Step 5: Nav label.** `Harbor.tsx`: change the existing "Manage admins" link text → "Users" (same `/admin/users` target). (The "All vessels" link was added in Task 5.)

- [ ] **Step 6: Run** — `pnpm --filter web test` (full) → PASS; `pnpm --filter web build` → PASS.

- [ ] **Step 7: Commit:**

```bash
git add web/src/pages/AdminUsers.tsx web/src/pages/AdminUserDetail.tsx web/src/pages/AdminUsers.test.tsx web/src/pages/Harbor.tsx
git commit -m "feat(web): users directory (role filter + vessel counts) + vessels on user detail"
```

---

## Task 7: CLAUDE.md

**Files:** Modify `CLAUDE.md`.

- [ ] **Step 1:** Update the **"Vessels (built — Phase 1a)"** section → note Phase 1b is now built: the HM read surfaces — `GET /admin/vessels` (all-vessels table; new `vessels.ListForTenant` over the `ListVesselsForTenant` query), the broadened `GET /admin/users` (new `ListTenantUsers` query w/ `?role` filter + `vesselCount`; `ListTenantAdmins`/`auth.ListAdmins` stays admins-only for the platform console), `GET /admin/users/{id}/vessels`; web `AdminVessels` + the `AdminUsers` directory (All/Admins/Boaters filter) + vessels on `AdminUserDetail`; the Harbor overlay "All vessels" link + "Users". Update the Roadmap (Phase 1b done; Phase 2 configurator upcoming). Keep it terse, matching the file's style.
- [ ] **Step 2:** Sanity `cd backend && go build ./...` (no-op) + re-read the edited section for accuracy (every path/endpoint real).
- [ ] **Step 3: Commit:**

```bash
git add CLAUDE.md
git commit -m "docs: document vessels Phase 1b (HM read surfaces)"
```

---

## Final verification (before finishing the branch)

- [ ] `cd backend && go test ./... -timeout 360s` — all green (incl. the platform-console municipality-detail test — confirm the admins-only view is intact, and the isolation gate).
- [ ] `pnpm --filter web test` + `pnpm --filter web build` — green.
- [ ] `make generate` — no diff.
- [ ] Manual smoke (post-deploy, tenant host as an admin): `/admin/vessels` lists every vessel with owner; `/admin/users` shows the directory with the All/Admins/Boaters filter + vessel counts; a user's detail shows their vessels.

Then: @superpowers:finishing-a-development-branch (merge to master → push → Railway auto-deploys → verify on the **harbormaster.boats** custom domains).

> **Note:** Phase 1b adds NO migration (read-only over Phase 1a's tables), so no prod backfill is needed. **Phase 2** (the `/admin/vessel-types` configurator — editing the per-type field schema + custom fields/types) is the remaining slice.
