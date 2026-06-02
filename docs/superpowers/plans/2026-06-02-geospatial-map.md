# Geospatial Domain + Interactive Map Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the PostGIS spatial model + authoritative placement-validation engine, an admin map editor to define a harbor, and the public full-bleed map that renders it.

**Architecture:** Per-tenant PostGIS tables (RLS-forced, GiST-indexed, SRID 4326). Geometry never crosses the sqlc boundary as a Go type — queries read `ST_AsGeoJSON(geom)::text` and write `ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(...)),4326)`; the API exchanges GeoJSON. A `spatial` service assembles the `/map` payload (GeoJSON FeatureCollections) and enforces the ownership-visibility policy server-side. The web app renders with MapLibre GL JS; the admin editor adds Terra Draw.

**Tech Stack:** Go · chi · pgx · sqlc · golang-migrate · PostGIS 3.4 · oapi-codegen · React/Vite/TS · MapLibre GL JS · Terra Draw · OSM raster basemap.

**Spec:** `docs/superpowers/specs/2026-06-02-geospatial-map-design.md`

**Conventions (carry forward):** spec-first codegen; sqlc is the DB boundary; tenant-scoped queries run in `WithTenantTx` (RLS); server-side authz on every endpoint (`tenancy.RequireTenant` for public tenant reads, `auth.RequireAdmin` for admin writes); **update CLAUDE.md/README in the same change** (#12); commit per task with the `Co-Authored-By` trailer; integration tests use `HARBOR_TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable'` (dev Docker DB) or testcontainers.

**De-risked:** sqlc accepts `geometry(...)` columns; no type override needed as long as no query SELECTs a raw geometry column (always `ST_AsGeoJSON`). Radii/zoom are `double precision` → `float64`.

---

## File Structure

**backend/migrations/** (new) — `0011_harbor_settings`, `0012_harbor_boundary`, `0013_restricted_areas`, `0014_moorings`, `0015_claim_boxes` (each `.up.sql`/`.down.sql`; tenant-scoped, RLS forced, GiST). Add the `.up.sql` files to `sqlc.yaml` schema list.

**backend/queries/spatial.sql** (new) — all spatial queries (settings, boundary, restricted, moorings, claim boxes, approved-waters, validation, tenant-users-for-picker).

**backend/internal/spatial/** (new package)
- `geojson.go` — minimal GeoJSON types (`FeatureCollection`, `Feature`) + helpers.
- `service.go` — `Service`: `GetMap(ctx, tenantID, asAdmin)`, `Validate(ctx, tenantID, pointJSON)`, admin CRUD wrappers. Depends on `*db.Store`.
- `visibility.go` — applies `ownership_visibility` to mooring features.
- `service_test.go`, `validate_test.go` — integration tests (real PostGIS).

**backend/internal/api/** (modify)
- `gen.go` — regenerated from OpenAPI.
- `map_handlers.go` — `GetMap`, `ValidateMooring` (public, tenant-required).
- `harbor_admin_handlers.go` — admin settings/boundary/restricted/moorings/claim-boxes CRUD.
- `router.go` — mount the new routes under the right guards.
- `server.go` — `Server` gains `*spatial.Service`.
- `server_test.go` / new `map_e2e_test.go` — API e2e.

**backend/seed/seed.sql** (modify) — demo geometry for both towns.

**web/** — `package.json` (+ maplibre-gl, terra-draw); `web/src/map/{basemap.ts, geojson.ts, MapView.tsx, useMapData.ts}`; `web/src/pages/Harbor.tsx` (tenant root, full-bleed map + overlay), `web/src/pages/AdminHarbor.tsx` (editor); `web/src/App.tsx` (routes); remove the old `Home.tsx` map placeholder usage.

---

## Phase A — Spatial schema

### Task A1: Migrations

**Files:** create the ten migration files; modify `backend/sqlc.yaml`.

- [ ] **Step 1: `0011_harbor_settings.up.sql`**
```sql
CREATE TABLE harbor_settings (
    tenant_id                 uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    default_reserved_radius_m double precision NOT NULL DEFAULT 15,
    ownership_visibility      text NOT NULL DEFAULT 'occupancy_only'
        CHECK (ownership_visibility IN ('occupancy_only','owner_names_public','fully_hidden')),
    center_lng                double precision,
    center_lat                double precision,
    default_zoom              double precision NOT NULL DEFAULT 14,
    updated_at                timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE harbor_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE harbor_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON harbor_settings
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
`.down.sql`: `DROP TABLE IF EXISTS harbor_settings;`

- [ ] **Step 2: `0012_harbor_boundary.up.sql`**
```sql
CREATE TABLE harbor_boundary (
    tenant_id  uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    geom       geometry(MultiPolygon,4326) NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_harbor_boundary_geom ON harbor_boundary USING GIST (geom);
ALTER TABLE harbor_boundary ENABLE ROW LEVEL SECURITY;
ALTER TABLE harbor_boundary FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON harbor_boundary
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
`.down.sql`: `DROP TABLE IF EXISTS harbor_boundary;`

- [ ] **Step 3: `0013_restricted_areas.up.sql`**
```sql
CREATE TABLE restricted_areas (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name       text NOT NULL DEFAULT '',
    geom       geometry(Polygon,4326) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_restricted_areas_geom   ON restricted_areas USING GIST (geom);
CREATE INDEX idx_restricted_areas_tenant ON restricted_areas (tenant_id);
ALTER TABLE restricted_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE restricted_areas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON restricted_areas
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
`.down.sql`: `DROP TABLE IF EXISTS restricted_areas;`

- [ ] **Step 4: `0014_moorings.up.sql`**
```sql
CREATE TABLE moorings (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    geom              geometry(Point,4326) NOT NULL,
    reserved_radius_m double precision,
    status            text NOT NULL DEFAULT 'available'
        CHECK (status IN ('available','applied_for','assigned','inactive')),
    owner_user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
    label             text NOT NULL DEFAULT '',
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_moorings_geom   ON moorings USING GIST (geom);
CREATE INDEX idx_moorings_tenant ON moorings (tenant_id);
ALTER TABLE moorings ENABLE ROW LEVEL SECURITY;
ALTER TABLE moorings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON moorings
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
`.down.sql`: `DROP TABLE IF EXISTS moorings;`

- [ ] **Step 5: `0015_claim_boxes.up.sql`** (same shape as restricted_areas)
```sql
CREATE TABLE claim_boxes (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name       text NOT NULL DEFAULT '',
    geom       geometry(Polygon,4326) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_claim_boxes_geom   ON claim_boxes USING GIST (geom);
CREATE INDEX idx_claim_boxes_tenant ON claim_boxes (tenant_id);
ALTER TABLE claim_boxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_boxes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claim_boxes
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
`.down.sql`: `DROP TABLE IF EXISTS claim_boxes;`

- [ ] **Step 6:** add the five `.up.sql` files to `backend/sqlc.yaml` `schema:` (after 0010, in order).

- [ ] **Step 7: apply + verify**
```bash
cd backend && DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' go run ./cmd/migrate
psql 'postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' -tAc "SELECT tablename FROM pg_tables WHERE tablename IN ('harbor_settings','harbor_boundary','restricted_areas','moorings','claim_boxes') ORDER BY 1;"
```
Expected: all five tables listed.

- [ ] **Step 8: commit** `feat(db): spatial schema — harbor settings/boundary, restricted areas, moorings, claim boxes (RLS, GiST, SRID 4326)`

---

## Phase B — Spatial queries (sqlc)

### Task B1: queries

**Files:** create `backend/queries/spatial.sql`; regenerate.

- [ ] **Step 1: `backend/queries/spatial.sql`** — reads always `ST_AsGeoJSON(geom)::text`; writes via `ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)),4326)`. (`sqlc.arg(name)` gives nice Go param names.)
```sql
-- name: GetHarborSettings :one
SELECT default_reserved_radius_m, ownership_visibility, center_lng, center_lat, default_zoom
FROM harbor_settings WHERE tenant_id = $1;

-- name: UpsertHarborSettings :exec
INSERT INTO harbor_settings (tenant_id, default_reserved_radius_m, ownership_visibility, center_lng, center_lat, default_zoom, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, now())
ON CONFLICT (tenant_id) DO UPDATE SET
  default_reserved_radius_m = EXCLUDED.default_reserved_radius_m,
  ownership_visibility      = EXCLUDED.ownership_visibility,
  center_lng = EXCLUDED.center_lng, center_lat = EXCLUDED.center_lat,
  default_zoom = EXCLUDED.default_zoom, updated_at = now();

-- name: GetBoundaryGeoJSON :one
SELECT ST_AsGeoJSON(geom)::text AS geom_json FROM harbor_boundary WHERE tenant_id = $1;

-- name: UpsertBoundary :exec
INSERT INTO harbor_boundary (tenant_id, geom, updated_at)
VALUES ($1, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326)), now())
ON CONFLICT (tenant_id) DO UPDATE SET geom = EXCLUDED.geom, updated_at = now();

-- name: GetApprovedWatersGeoJSON :one
SELECT ST_AsGeoJSON(
  CASE WHEN (SELECT count(*) FROM restricted_areas) = 0
       THEN b.geom
       ELSE ST_Difference(b.geom, (SELECT ST_Union(geom) FROM restricted_areas))
  END)::text AS geom_json
FROM harbor_boundary b WHERE b.tenant_id = $1;

-- name: ListRestrictedAreas :many
SELECT id, name, ST_AsGeoJSON(geom)::text AS geom_json FROM restricted_areas ORDER BY created_at;
-- name: CreateRestrictedArea :one
INSERT INTO restricted_areas (tenant_id, name, geom)
VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326))
RETURNING id, name, ST_AsGeoJSON(geom)::text AS geom_json;
-- name: UpdateRestrictedArea :exec
UPDATE restricted_areas SET name = $2, geom = ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326) WHERE id = $1;
-- name: DeleteRestrictedArea :exec
DELETE FROM restricted_areas WHERE id = $1;

-- name: ListClaimBoxes :many
SELECT id, name, ST_AsGeoJSON(geom)::text AS geom_json FROM claim_boxes ORDER BY created_at;
-- name: CreateClaimBox :one
INSERT INTO claim_boxes (tenant_id, name, geom)
VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326))
RETURNING id, name, ST_AsGeoJSON(geom)::text AS geom_json;
-- name: UpdateClaimBox :exec
UPDATE claim_boxes SET name = $2, geom = ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326) WHERE id = $1;
-- name: DeleteClaimBox :exec
DELETE FROM claim_boxes WHERE id = $1;

-- name: ListMoorings :many
SELECT m.id, ST_AsGeoJSON(m.geom)::text AS geom_json, m.reserved_radius_m, m.status,
       m.owner_user_id, m.label, u.display_name AS owner_name, u.email AS owner_email
FROM moorings m LEFT JOIN users u ON u.id = m.owner_user_id
ORDER BY m.created_at;
-- name: CreateMooring :one
INSERT INTO moorings (tenant_id, geom, reserved_radius_m, status, owner_user_id, label)
VALUES ($1, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326), $2, $3, $4, $5)
RETURNING id, ST_AsGeoJSON(geom)::text AS geom_json, reserved_radius_m, status, owner_user_id, label;
-- name: UpdateMooring :exec
UPDATE moorings SET geom = ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326),
  reserved_radius_m = $2, status = $3, owner_user_id = $4, label = $5 WHERE id = $1;
-- name: DeleteMooring :exec
DELETE FROM moorings WHERE id = $1;

-- name: ValidateMooringPoint :one
WITH p AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(point)), 4326) AS geom),
     s AS (SELECT COALESCE(MAX(default_reserved_radius_m), 15) AS def FROM harbor_settings)
SELECT
  COALESCE((SELECT bool_or(ST_Covers(b.geom, p.geom))      FROM harbor_boundary b, p), false) AS inside_boundary,
  COALESCE((SELECT bool_or(ST_Intersects(r.geom, p.geom))  FROM restricted_areas r, p), false) AS in_restricted,
  COALESCE((SELECT bool_or(ST_DWithin(m.geom::geography, p.geom::geography,
            COALESCE(m.reserved_radius_m, (SELECT def FROM s)))) FROM moorings m, p), false) AS too_close;

-- name: ListTenantUsersForPicker :many
SELECT id, email, display_name FROM users WHERE status = 'active' ORDER BY email;
```
> All `List*`/`Get*`/`Validate*` rely on RLS for tenant scoping (run inside `WithTenantTx`). `ApprovedWaters` subqueries also run under RLS, so they only see this tenant's restricted areas.

- [ ] **Step 2: generate + build**
```bash
cd backend && sqlc generate && go build ./internal/db/... 2>&1 | head
```
Expected: `internal/db/gen` updated; `gen` compiles. Note generated row field names (e.g. `GeomJson`, `OwnerName *string`) for the service.

- [ ] **Step 3: commit** `feat(db): sqlc spatial queries (settings, boundary, restricted, moorings, claim boxes, approved-waters, validation)`

---

## Phase C — Validation engine + RLS tests (the spatial gate)

### Task C1: validation correctness (TDD, real PostGIS)

**Files:** create `backend/internal/spatial/validate_test.go`. (Tests drive the `Service.Validate` shape; minimal `Service` stub may be needed first — create `service.go` with just `NewService` + `Validate` in this task, expand later.)

- [ ] **Step 1: failing test** — helper seeds (as superuser) one tenant with a boundary (a square), one restricted area inside it, one mooring with a known radius; then builds a `spatial.Service` on the app (RLS) pool and asserts:
  - a point inside boundary, outside restricted, far from moorings → `valid=true`, no reasons.
  - a point in the restricted area → `valid=false`, reasons contains `in_restricted_area`.
  - a point outside the boundary → `valid=false`, `outside_harbor`.
  - a point ~5 m from the mooring (radius 15 m) → `valid=false`, `too_close_to_mooring`.
  - a point ~50 m from the mooring → not `too_close` (radius math is meters via geography).
  (Use small lat/long deltas; ~0.00005° ≈ 5 m, ~0.0005° ≈ 50 m at this latitude.)

- [ ] **Step 2: run → FAIL**

- [ ] **Step 3: implement `Service.Validate`** in `service.go`:
```go
type ValidationResult struct { Valid bool; Reasons []string }

func (s *Service) Validate(ctx context.Context, tenantID uuid.UUID, pointGeoJSON string) (ValidationResult, error) {
	var res ValidationResult
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		row, e := q.ValidateMooringPoint(ctx, pointGeoJSON)
		if e != nil { return e }
		if !row.InsideBoundary { res.Reasons = append(res.Reasons, "outside_harbor") }
		if row.InRestricted    { res.Reasons = append(res.Reasons, "in_restricted_area") }
		if row.TooClose        { res.Reasons = append(res.Reasons, "too_close_to_mooring") }
		res.Valid = len(res.Reasons) == 0
		return nil
	})
	return res, err
}
```

- [ ] **Step 4: run → PASS; commit** `feat(spatial): authoritative mooring-placement validation (PostGIS, meters)`

### Task C2: RLS isolation for spatial tables

**Files:** extend `backend/internal/db/isolation_test.go` (or a new `spatial_isolation_test.go` in `db_test`).

- [ ] **Step 1:** seed two tenants each with a mooring (as superuser). Scope to tenant A via `WithTenantTx`, run `ListMoorings` (no WHERE) → only A's mooring. Attempt to `CreateMooring` with tenant B's id while scoped to A → RLS `WITH CHECK` rejects. (Mirror the existing users isolation test.)
- [ ] **Step 2: run → PASS; commit** `test(spatial): RLS isolation across moorings (and spatial tables)`

---

## Phase D — Spatial service (GeoJSON assembly + visibility)

### Task D1: GeoJSON types + map assembly + visibility

**Files:** create `backend/internal/spatial/geojson.go`, `visibility.go`; expand `service.go`; create `service_test.go`.

- [ ] **Step 1: `geojson.go`** — minimal helpers:
```go
package spatial

import "encoding/json"

type Feature struct {
	Type       string          `json:"type"` // "Feature"
	Geometry   json.RawMessage `json:"geometry"`
	Properties map[string]any  `json:"properties"`
}
type FeatureCollection struct {
	Type     string    `json:"type"` // "FeatureCollection"
	Features []Feature `json:"features"`
}
func NewFC() FeatureCollection { return FeatureCollection{Type: "FeatureCollection", Features: []Feature{}} }
func feat(geomJSON string, props map[string]any) Feature {
	return Feature{Type: "Feature", Geometry: json.RawMessage(geomJSON), Properties: props}
}
// asMap converts any JSON-marshalable value to map[string]any (for the generated
// loosely-typed `object` response fields).
func asMap(v any) map[string]any {
	b, _ := json.Marshal(v); var m map[string]any; _ = json.Unmarshal(b, &m); return m
}
```

- [ ] **Step 2: `service.go` — `MapData` + `GetMap`.** `GetMap(ctx, tenantID, asAdmin)` runs one `WithTenantTx` and assembles: settings (with defaults when no row — center nil, zoom 14, radius 15, visibility occupancy_only), boundary geometry (or nil), approved-waters geometry (or nil), restricted/claimBoxes/moorings FeatureCollections. Mooring features carry properties `{id, status, reservedRadiusM, label}` plus owner fields **only** per visibility (Task D2). Returns a `MapData` struct (Go-side); the handler converts geometry/collections to map fields via `asMap`.

- [ ] **Step 3: `visibility.go`**
```go
package spatial

// applyVisibility decides what owner info a mooring feature exposes.
//   asAdmin: always include ownerUserId + ownerName.
//   else by policy: occupancy_only -> status only (occupied flag), no identity;
//                   owner_names_public -> ownerName when assigned; fully_hidden -> drop status too.
func ownerProps(asAdmin bool, policy, status string, ownerName *string, ownerID *string) map[string]any {
	p := map[string]any{}
	if asAdmin {
		p["status"] = status
		if ownerID != nil { p["ownerUserId"] = *ownerID }
		if ownerName != nil { p["ownerName"] = *ownerName }
		return p
	}
	switch policy {
	case "fully_hidden":
		// no status, no identity
	case "owner_names_public":
		p["status"] = status
		if status == "assigned" && ownerName != nil { p["ownerName"] = *ownerName }
	default: // occupancy_only
		p["occupied"] = status == "assigned"
		p["status"] = status
	}
	return p
}
```

- [ ] **Step 4: `service_test.go`** (integration): admin defines settings(occupancy_only) + boundary + a mooring assigned to a seeded user. Assert:
  - `GetMap(asAdmin=true)` → mooring feature has `ownerName`/`ownerUserId`.
  - `GetMap(asAdmin=false)` → mooring feature has `status`/`occupied` but **no** `ownerName`/`ownerUserId`.
  - boundary + approvedWaters present; restricted/claimBoxes are FeatureCollections.
  - **approved-waters excludes a restricted polygon:** add a restricted area that
    overlaps the boundary, then assert the returned `approvedWaters` geometry does not
    cover a point inside that restricted area (e.g. its area is smaller than the raw
    boundary, or a known interior point is not contained) — verifies the
    `ST_Difference` path.

- [ ] **Step 5: run → PASS; commit** `feat(spatial): /map assembly + server-side ownership-visibility policy`

### Task D2: admin CRUD service wrappers

**Files:** expand `service.go`.

- [ ] **Step 1:** thin `WithTenantTx` wrappers: `UpsertSettings`, `UpsertBoundary(geomJSON)`, `List/Create/Update/DeleteRestrictedArea`, `…ClaimBox`, `…Mooring`, `ListUsersForPicker`. Each returns the sqlc rows/ids (geometry as GeoJSON strings).
- [ ] **Step 2:** build; **commit** `feat(spatial): admin CRUD service wrappers`

---

## Phase E — OpenAPI + codegen

### Task E1: contract

**Files:** modify `openapi/openapi.yaml`; regenerate Go + TS.

- [ ] **Step 1:** add schemas — `MapSettings` (centerLng/centerLat nullable, defaultZoom, defaultReservedRadiusM, ownershipVisibility), `MapData` (settings + `boundary`/`approvedWaters` nullable `object`; `restrictedAreas`/`moorings`/`claimBoxes` as `object` = GeoJSON FeatureCollection), `ValidateRequest` (`point: object`), `ValidationResult` (`valid: bool`, `reasons: [string]`), `RestrictedAreaInput`/`ClaimBoxInput` (`name`, `geom: object`), `MooringInput` (`geom: object`, `reservedRadiusM` nullable, `status`, `ownerUserId` nullable, `label`), `SettingsInput`, `BoundaryInput` (`geom: object`), `Feature`-ish `object` reuse, `PickerUser` (`id`,`email`,`displayName`). Use `type: object` (free-form) for all GeoJSON values.
  Paths: `GET /map`, `POST /moorings/validate`; admin: `PUT /admin/harbor/settings`, `PUT /admin/harbor/boundary`, `GET/POST /admin/restricted-areas`, `PUT/DELETE /admin/restricted-areas/{id}`, same for `/admin/claim-boxes` and `/admin/moorings`, and `GET /admin/harbor/users` (picker).

- [ ] **Step 2: regenerate**
```bash
cd backend && go generate ./... 2>&1 | grep -v WARNING; go build ./internal/api/ 2>&1 | head
cd .. && pnpm gen:ts && pnpm --filter @harbor/core build
```
Expected: new strict types; TS updated. (Handlers unimplemented until Phase F.)

- [ ] **Step 3: commit** `feat(api): OpenAPI map + validate + harbor-admin endpoints; regen Go + TS`

---

## Phase F — Handlers + routes

### Task F1: public map + validate handlers

**Files:** create `backend/internal/api/map_handlers.go`; modify `server.go` (`Server` gains `spatial *spatial.Service`; update `NewServer`), `router.go`, `cmd/server/main.go` (build `spatial.NewService(store)`).

- [ ] **Step 1:** `GetMap` — `tenant := tenancy.FromContext` (guaranteed by `RequireTenant`); `asAdmin := identity is admin/super-admin`; `data := s.spatial.GetMap(ctx, tenant.ID, asAdmin)`; return `GetMap200JSONResponse` with geometry/collections as the generated `map[string]any` fields (use `spatial` `asMap`). `ValidateMooring` — marshal `req.Body.Point` to JSON string → `s.spatial.Validate` → `{valid, reasons}`.
- [ ] **Step 2:** wire routes in `router.go`: under the existing `RequireTenant` group add `r.Get("/map", …)` and `r.Post("/moorings/validate", …)`. Update `NewServer`/`main.go`/`server_test.go` constructor calls (now take `*spatial.Service`).
- [ ] **Step 3:** build; **commit** `feat(api): public /map + /moorings/validate (tenant-guarded, visibility enforced)`

### Task F2: harbor-admin handlers

**Files:** create `backend/internal/api/harbor_admin_handlers.go`.

- [ ] **Step 1:** implement settings/boundary/restricted/claim-box/mooring CRUD + users-picker handlers. All under `auth.RequireAdmin`; tenant from context; geometry passed through as JSON strings to the service. Mount routes in `router.go` under the existing admin group (or a new `/admin/harbor` + `/admin/restricted-areas` etc. group with `RequireAdmin`).
- [ ] **Step 2:** build; **commit** `feat(api): harbor admin CRUD handlers`

---

## Phase G — API e2e

### Task G1: map e2e

**Files:** create `backend/internal/api/map_e2e_test.go` (reuse the `setupAPI`/`client` harness from `auth_e2e_test.go`).

- [ ] **Step 1:** as an admin (logged in), `PUT /admin/harbor/settings`, `PUT /admin/harbor/boundary`, `POST /admin/moorings` (assigned to a seeded user). Then:
  - anonymous `GET /map` → boundary present; the mooring feature has `status` but **no** `ownerName`/`ownerUserId` (occupancy_only).
  - admin `GET /map` → same mooring feature includes `ownerName`/`ownerUserId`.
  - `POST /moorings/validate` with an in-boundary/clear point → `valid:true`; with a point in a restricted area → `valid:false` + reason.
  - `GET /map` on the apex (platform context) → 404.
- [ ] **Step 2: run full suite**
```bash
cd backend && HARBOR_TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' go test ./... -timeout 300s
```
Expected: all PASS.
- [ ] **Step 3: commit** `test(api): map e2e — admin defines geometry, public render, visibility, validate`

---

## Phase H — Seed demo geometry

### Task H1: seed both towns

**Files:** modify `backend/seed/seed.sql` (runs as superuser → RLS bypassed; can write all tenants).

- [ ] **Step 1:** for the existing seeded tenants — slugs **`ptown`** and **`gloucester`** (match `backend/seed/seed.sql`; do NOT use `glou`, that's only an in-test fixture name) — insert `harbor_settings` (center on the town, zoom 14), a `harbor_boundary` (MultiPolygon rectangle around the harbor), 1–2 `restricted_areas`, several `moorings` (some `assigned` to a seeded user, some `available`), and a `claim_box`. Resolve each `tenant_id` via `(SELECT id FROM tenants WHERE slug='ptown')` / `'gloucester'`. Use `ST_Multi(ST_GeomFromText('POLYGON((...))',4326))` for boundary and `ST_GeomFromText('POINT(lng lat)',4326)` for moorings. Provincetown ≈ (−70.182, 42.049), Gloucester ≈ (−70.667, 42.607). Make moorings respect each other's 15 m radius. `ON CONFLICT DO NOTHING` where keyed.
- [ ] **Step 2: re-seed + sanity**
```bash
psql 'postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' -f backend/seed/seed.sql
psql 'postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' -tAc "SELECT t.slug, count(m.*) FROM tenants t LEFT JOIN moorings m ON m.tenant_id=t.id GROUP BY t.slug;"
```
Expected: `ptown` + `gloucester` each have moorings.
- [ ] **Step 3: commit** `feat(seed): demo harbor geometry for Provincetown + Gloucester`

---

## Phase I — Web: public full-bleed map (the tenant root)

### Task I1: deps + basemap + MapView

**Files:** modify `web/package.json`; create `web/src/map/basemap.ts`, `web/src/map/useMapData.ts`, `web/src/map/MapView.tsx`.

- [ ] **Step 1:** add deps `maplibre-gl` and `terra-draw` (+ `@types` if needed). `pnpm install`. Import `maplibre-gl/dist/maplibre-gl.css` in `main.tsx`.
- [ ] **Step 2: `basemap.ts`** — a MapLibre style object using OSM raster tiles:
```ts
export const osmStyle = {
  version: 8,
  sources: { osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, attribution: "© OpenStreetMap" } },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
} as const;
```
- [ ] **Step 3: `useMapData.ts`** — hook calling `api.GET("/map")` (from `web/src/auth/csrf.ts`), returns `{ data, loading }`.
- [ ] **Step 4: `MapView.tsx`** — a component that mounts a MapLibre map (osmStyle), centers on `settings.centerLng/Lat/zoom` (fallback to a US-east default), and adds GeoJSON sources+layers: approved-waters (semi-transparent fill in brand color), boundary (line), restricted areas (red hatch/fill), claim boxes (dashed outline), moorings (circles colored by status/occupied). Re-adds sources when data changes. Clean up the map on unmount. Brand color via `useTenant`.
- [ ] **Step 5: typecheck**: `pnpm --filter web exec tsc -b`. **Commit** `feat(web): MapLibre basemap + map-data hook + MapView layers`

### Task I2: tenant root = full-bleed map + overlay

**Files:** create `web/src/pages/Harbor.tsx`; modify `web/src/App.tsx` (root `/` → `Harbor`); the old `Home.tsx` is replaced (its signed-in/sign-out + admin link move into the overlay).

- [ ] **Step 1: `Harbor.tsx`** — full-screen `MapView` with an absolutely-positioned overlay card: harbor name/logo; **logged-out →** Sign in / Create account + a disabled **"Get a mooring (coming soon)"** button; **logged-in →** "Signed in as …", Sign out, and (admin/super-admin) a "Manage harbor" link to `/admin/harbor`; a small legend. Uses `useAuth` + `useTenant`.
- [ ] **Step 2: `App.tsx`** — `"/"` → `<Harbor/>`. Keep `/login`, `/register`, `/set-password`, `/reset`, `/verify-email`, `/admin/users`. (Remove the `Home` import.)
- [ ] **Step 3:** `pnpm --filter web build`. **Commit** `feat(web): tenant root is the full-bleed harbor map with an action overlay`

---

## Phase J — Web: admin map editor

### Task J1: admin harbor editor

**Files:** create `web/src/pages/AdminHarbor.tsx`; modify `App.tsx` (add `/admin/harbor` under `RequireAdmin`).

- [ ] **Step 1: `AdminHarbor.tsx`** — MapLibre map + **Terra Draw** with polygon and point modes. Toolbar to choose what you're drawing (boundary / restricted / claim box / mooring). On finishing a feature, POST/PUT to the matching admin endpoint, then refetch. A side panel lists existing features with delete buttons, a **lat/long entry** form to add a mooring by coordinates, and per-mooring fields (reserved radius, status, owner picker from `GET /admin/harbor/users`). Settings form (center/zoom/visibility/default radius) → `PUT /admin/harbor/settings`. Show the live `/moorings/validate` result as a non-blocking note when placing a mooring.
- [ ] **Step 2: `App.tsx`** — add `/admin/harbor` wrapped in `<RequireAdmin>`.
- [ ] **Step 3:** `pnpm --filter web exec tsc -b && pnpm --filter web build`. **Commit** `feat(web): admin harbor map editor (Terra Draw + lat/long + CRUD)`

> Map UI is not unit-tested (jsdom lacks WebGL); rely on typecheck/build + manual verification. The backend carries the rigorous tests.

---

## Phase K — Docs + final gate

### Task K1: docs

**Files:** modify `CLAUDE.md`, `README.md`.

- [ ] **Step 1: `CLAUDE.md`** — add a "Geospatial / maps" section: the spatial tables + RLS/GiST/SRID 4326, the validation rule + reason codes, geometry-as-GeoJSON-over-sqlc convention, `/map` + visibility policy, the admin editor + public map routes, MapLibre/Terra Draw + OSM basemap (note prod tile provider). Move "Geospatial domain" + "Moorings UX (map view)" status in the roadmap (map view done; apply flow still pending). Note the tenant root is now the map.
- [ ] **Step 2: `README.md`** — a short "Harbor map" note: public map at the tenant root; admins define geometry at `/admin/harbor`.
- [ ] **Step 3: commit** `docs: geospatial + map (CLAUDE.md, README)`

### Task K2: full verification gate

- [ ] **Step 1: backend** `cd backend && go vet ./... && HARBOR_TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' go test ./... -timeout 300s` → all PASS.
- [ ] **Step 2: frontend** `pnpm --filter @harbor/core build && pnpm --filter web build` → clean.
- [ ] **Step 3: contract drift** — `cd backend && go generate ./... && git diff --exit-code internal/api/gen.go`; `pnpm gen:ts && git diff --exit-code packages/core/src/generated/schema.ts` → no diff.
- [ ] **Step 4: live smoke** — `harbor start`; open `http://provincetown.localhost:5173` → see the seeded Provincetown harbor map; sign in as an admin, open `/admin/harbor`, draw/move a feature, save, reload the root → change is reflected.
- [ ] **Step 5: finish** — invoke **superpowers:finishing-a-development-branch**.

---

## Done =
- Spatial tables exist (RLS/GiST/4326); the validation engine + reason codes are tested; RLS isolation across spatial tables holds.
- `GET /map` renders the harbor with server-enforced ownership visibility; `/moorings/validate` matches the engine.
- Admin editor defines geometry; the public tenant-root map renders it; both demo towns are seeded and visible.
- OpenAPI generates both ends with no drift; CLAUDE.md/README current.
