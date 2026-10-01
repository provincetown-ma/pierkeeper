# Inventory Slice 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the flat `permit_spots` list with a standalone inventory tree (groups and units with typed traits) that permit types sell from, and give residents a public "What's available" view.

**Architecture:** One RLS table `inventory_nodes` (parent link + stored `path uuid[]`), a per-root trait schema, and a link table to permit types. A new `internal/inventory` package owns the tree. The applications and permits packages switch from spots to units. A partial unique index enforces one active permit per unit. The web gets one shared `InventoryBrowser` used by `/available`, apply and issue, plus an admin builder.

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate, oapi-codegen strict), PostGIS, React + Vite + TS, Vitest + RTL + MSW, MapLibre.

**Spec:** `docs/superpowers/specs/2026-10-01-inventory-design.md` — read it first. Every rule in it applies.

**Project rules (CLAUDE.md, mandatory):** OpenAPI first, then `make generate` (both ends). SQL only in `backend/queries/` + `sqlc generate`. Every tenant table has RLS `ENABLE`+`FORCE`+`tenant_isolation`. Refusals return `ErrorResponse {message, field}`. Admin mutations write `admin_audit_log`. Every page calls `usePageTitle` first. Web tests are integration tests (MSW + RTL). Write comments and docs in Simplified Technical English. Update CLAUDE.md in the same change.

**Running tests on this Mac (Docker is broken):**
```bash
pg_ctl -D /opt/homebrew/var/postgresql@17 -o "-p 5433" -l /tmp/pg17.log start   # once
export HARBOR_TEST_DATABASE_URL=postgres://arelenglish@localhost:5433/postgres?sslmode=disable
cd backend && go test ./internal/<pkg>/... -run <Name> -timeout 600s
```
Codegen: `make generate` from the repo root (needs `oapi-codegen` v2.7.0 and `sqlc` v1.31.1 in `$(go env GOPATH)/bin`; install with `go install …@<version>` if missing). Web: `pnpm --filter web test -- <file>` and `pnpm --filter web build`.

**Build-green rule:** after Task 2, `go build ./...` and `go vet ./...` must pass at every commit. Task 1 adds only a migration and its test.

---

## File structure

**Backend — create**
- `backend/migrations/0079_inventory.up.sql` / `.down.sql` — tables, index, spot migration.
- `backend/internal/db/migrate_inventory_test.go` — up/down + data survival.
- `backend/queries/inventory.sql` — every inventory query.
- `backend/internal/inventory/service.go` — `Service`, DTOs, errors, read methods.
- `backend/internal/inventory/mutate.go` — create/bulk/duplicate/update/move/delete/traits.
- `backend/internal/inventory/tree.go` — pure helpers (path math, roll-up, path label, marker point choice).
- `backend/internal/inventory/tree_test.go` — unit tests for `tree.go`.
- `backend/internal/inventory/service_test.go` — DB-backed service tests.
- `backend/internal/api/inventory_handlers.go` — admin + public handlers.
- `backend/internal/api/inventory_e2e_test.go` — the slice e2e.
- `backend/internal/api/inventory_helpers_test.go` — `seedInventory` SQL helper for older e2e tests.

**Backend — modify**
- `backend/queries/granted_permits.sql`, `permit_types.sql`, `applications.sql` — spot → unit.
- `backend/internal/permits/service.go` — `Spots` → `InventoryNodeIDs`, capacity over the tree, apply read carries the tree.
- `backend/internal/applications/{service.go,permits.go,issue.go,permit_view.go,permits_read.go,expiration.go}` — spot → unit, `ErrUnitTaken`.
- `backend/internal/api/{permit_handlers.go,application_handlers.go,issue_handlers.go,router.go,server.go (NewServer)}`.
- `backend/cmd/server/main.go` — construct `inventory.Service`.
- `backend/internal/webui/embed.go` — `routeTable` entries.
- `openapi/openapi.yaml`.
- Existing e2e tests that build spots: `permit_apply_e2e_test.go`, `capacity_e2e_test.go`, `revoke_e2e_test.go`, `availability_e2e_test.go`, `apply_permit_types_e2e_test.go`, `permit_types_e2e_test.go`.

**Web — create**
- `web/src/inventory/tree.ts` + `tree.test.ts` — pure tree helpers.
- `web/src/inventory/InventoryBrowser.tsx` — the shared browser.
- `web/src/inventory/InventoryTreePicker.tsx` — checkbox tree for "Sells from".
- `web/src/pages/Available.tsx` + `Available.test.tsx`.
- `web/src/pages/AdminInventory.tsx` (list) + `web/src/pages/AdminInventoryTree.tsx` (builder) + `AdminInventory.test.tsx`.

**Web — modify**
- `web/src/map/PlacePicker.tsx` — polygons + count markers.
- `web/src/permitform/{usePermitChoice.ts,PermitChoice.tsx,ApplyQuickForm.tsx}`, `web/src/issue/IssuePermitPage.tsx`.
- `web/src/pages/AdminPermitTypes.tsx`, `web/src/map/PermitMapEditor.tsx` (drop spots mode).
- `web/src/pages/Harbor.tsx` + `web/src/map/layerToggles.ts` — "Available" layer.
- `web/src/nav/navLinks.ts`, `web/src/App.tsx`.
- Tests touching spots: `Apply.test.tsx`, `IssuePermitPage.test.tsx`, `AdminPermitTypes.test.tsx`, `Harbor.test.tsx`, MSW fixtures in `web/src/test/`.

---

### Task 1: Migration 0079

**Files:**
- Create: `backend/migrations/0079_inventory.up.sql`, `backend/migrations/0079_inventory.down.sql`
- Test: `backend/internal/db/migrate_inventory_test.go`

- [ ] **Step 1: Write the failing migration test**

Follow `migrate_message_reads_test.go` (`depthMigrator`, `testutil.RequirePostgis`). The test:
1. Migrates to 78. As superuser, inserts a tenant, a GL code, a `spots` permit type, two `permit_spots` rows (labels `"A1"` and `""`), a user (insert an identity then a `users` row — copy the minimal insert used in `migrate_unique_permit_number_test.go` or another permits migration test), and one **active** `permits` row on spot A1 plus one `permit_applications` row referencing spot 2 (copy the minimal required columns from an existing migration test that inserts permits/applications).
2. Migrates to 79. Asserts:
   - `inventory_nodes`, `inventory_trait_defs`, `permit_type_inventory` exist, each with `relforcerowsecurity` and a `tenant_isolation` policy.
   - One root group named after the type; two units whose **ids equal the old spot ids**; the blank-labeled one is named `"Spot 2"`; each unit's `path` = `[root, unit]`; `root_id` = root.
   - The type has `spatial_mode='inventory'` and one `permit_type_inventory` row to the root.
   - `permits.inventory_unit_id` = spot A1's id; the application's `inventory_unit_id` = spot 2's id.
   - `permit_spots` no longer exists.
   - An orphan case: a second permit type in mode `none` that still owns a `permit_spots` row referenced by an application migrates too (its spot becomes a unit under its own root, the application keeps the id, the type stays `none` and has no link).
   - Inserting a second active permit on the same unit fails with a unique violation (`permits_active_unit_key`).
3. `m.Steps(-1)`: `permit_spots` is back with both ids; `permits.permit_spot_id` restored; type is `spots` again.
4. `m.Steps(1)` re-applies cleanly.

- [ ] **Step 2: Run it — expect FAIL** (no migration 79).

`cd backend && go test ./internal/db/ -run TestInventoryMigration -timeout 600s`

- [ ] **Step 3: Write `0079_inventory.up.sql`**

```sql
-- Inventory: the places a permit can sell. A tree of any depth (groups and units). Only a
-- unit holds a permit. A permit type links to nodes and sells every active unit under them.
-- This migration also moves today's permit_spots into the tree, keeping their ids, so every
-- existing permit keeps its spot.

-- 1. Refuse if two active permits already share a spot (the new unique index needs one each).
DO $$
BEGIN
  IF EXISTS (SELECT permit_spot_id FROM permits
             WHERE status = 'active' AND permit_spot_id IS NOT NULL
             GROUP BY permit_spot_id HAVING COUNT(*) > 1) THEN
    RAISE EXCEPTION '0079: two active permits share one spot; revoke one before migrating';
  END IF;
END $$;

CREATE TABLE inventory_nodes (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    parent_id  uuid REFERENCES inventory_nodes(id) ON DELETE RESTRICT,
    root_id    uuid NOT NULL,
    path       uuid[] NOT NULL,
    kind       text NOT NULL CHECK (kind IN ('group','unit')),
    name       text NOT NULL,
    position   integer NOT NULL DEFAULT 0,
    active     boolean NOT NULL DEFAULT true,
    geom       geometry(Geometry,4326),
    traits     jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (parent_id IS NOT NULL OR kind = 'group')
);
CREATE INDEX idx_inventory_nodes_tenant ON inventory_nodes (tenant_id);
CREATE INDEX idx_inventory_nodes_parent ON inventory_nodes (parent_id);
CREATE INDEX idx_inventory_nodes_root   ON inventory_nodes (root_id);
CREATE INDEX idx_inventory_nodes_path   ON inventory_nodes USING GIN (path);
CREATE INDEX idx_inventory_nodes_geom   ON inventory_nodes USING GIST (geom);
ALTER TABLE inventory_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_nodes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventory_nodes
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE inventory_trait_defs (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    root_id    uuid NOT NULL REFERENCES inventory_nodes(id) ON DELETE CASCADE,
    key        text NOT NULL,
    label      text NOT NULL,
    field_type text NOT NULL CHECK (field_type IN ('text','number','select','boolean')),
    options    jsonb NOT NULL DEFAULT '[]'::jsonb,
    position   integer NOT NULL DEFAULT 0,
    UNIQUE (root_id, key)
);
CREATE INDEX idx_inventory_trait_defs_tenant ON inventory_trait_defs (tenant_id);
ALTER TABLE inventory_trait_defs ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_trait_defs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventory_trait_defs
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE permit_type_inventory (
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    permit_type_id uuid NOT NULL REFERENCES permit_types(id) ON DELETE CASCADE,
    node_id        uuid NOT NULL REFERENCES inventory_nodes(id) ON DELETE RESTRICT,
    PRIMARY KEY (permit_type_id, node_id)
);
CREATE INDEX idx_permit_type_inventory_tenant ON permit_type_inventory (tenant_id);
CREATE INDEX idx_permit_type_inventory_node   ON permit_type_inventory (node_id);
ALTER TABLE permit_type_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE permit_type_inventory FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON permit_type_inventory
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- 2. Move the spots into the tree: one root per spots type, one unit per spot (same id).
-- Every type that OWNS spots gets a root, whatever its mode: a type switched away from
-- spots can still have spot rows that permits point at (Update deleted spots only when a
-- spots list was sent). Only types in spots mode are linked and switched to inventory.
CREATE TEMP TABLE _roots ON COMMIT DROP AS
SELECT pt.id AS permit_type_id, pt.tenant_id, gen_random_uuid() AS root_id, pt.name,
       pt.spatial_mode
FROM permit_types pt
WHERE pt.spatial_mode = 'spots' OR EXISTS (SELECT 1 FROM permit_spots s WHERE s.permit_type_id = pt.id);

INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, position)
SELECT root_id, tenant_id, NULL, root_id, ARRAY[root_id], 'group', name, 0 FROM _roots;

INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, position, geom)
SELECT s.id, s.tenant_id, r.root_id, r.root_id, ARRAY[r.root_id, s.id], 'unit',
       CASE WHEN btrim(s.label) = '' THEN 'Spot ' || n.rn ELSE s.label END,
       n.rn, s.geom
FROM permit_spots s
JOIN _roots r ON r.permit_type_id = s.permit_type_id
JOIN (SELECT id, ROW_NUMBER() OVER (PARTITION BY permit_type_id ORDER BY created_at, id) AS rn
      FROM permit_spots) n ON n.id = s.id;

INSERT INTO permit_type_inventory (tenant_id, permit_type_id, node_id)
SELECT tenant_id, permit_type_id, root_id FROM _roots WHERE spatial_mode = 'spots';

-- 3. Repoint the two spot columns at the tree.
ALTER TABLE permits DROP CONSTRAINT IF EXISTS permits_permit_spot_id_fkey;
ALTER TABLE permit_applications DROP CONSTRAINT IF EXISTS permit_applications_permit_spot_id_fkey;
ALTER TABLE permits RENAME COLUMN permit_spot_id TO inventory_unit_id;
ALTER TABLE permit_applications RENAME COLUMN permit_spot_id TO inventory_unit_id;
-- Safety net: a reference to an id that did not become a unit cannot keep its FK.
UPDATE permits SET inventory_unit_id = NULL
 WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM inventory_nodes);
UPDATE permit_applications SET inventory_unit_id = NULL
 WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM inventory_nodes);
ALTER TABLE permits ADD CONSTRAINT permits_inventory_unit_id_fkey
    FOREIGN KEY (inventory_unit_id) REFERENCES inventory_nodes(id) ON DELETE SET NULL;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_inventory_unit_id_fkey
    FOREIGN KEY (inventory_unit_id) REFERENCES inventory_nodes(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX permits_active_unit_key ON permits (inventory_unit_id)
    WHERE status = 'active' AND inventory_unit_id IS NOT NULL;

-- 4. spots → inventory.
ALTER TABLE permit_types DROP CONSTRAINT permit_types_spatial_mode_check;
UPDATE permit_types SET spatial_mode = 'inventory' WHERE spatial_mode = 'spots';
ALTER TABLE permit_types ADD CONSTRAINT permit_types_spatial_mode_check
    CHECK (spatial_mode IN ('none','area','inventory','mooring'));

DROP TABLE permit_spots;
```

Before writing, confirm the real constraint names with `\d permits`, `\d permit_applications`, `\d permit_types` against a DB migrated to 78 (e.g. `psql $HARBOR_TEST_DATABASE_URL` after the test's first migrate, or grep 0024/0025). Adjust names if they differ. Copy `permit_spots`' exact definition (0024 lines 38–52) into the down file.

- [ ] **Step 4: Write `0079_inventory.down.sql`**

```sql
DO $$
BEGIN
  IF EXISTS (
    SELECT u.id FROM inventory_nodes u
    JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id]
    WHERE u.kind = 'unit'
    GROUP BY u.id HAVING COUNT(DISTINCT l.permit_type_id) > 1) THEN
    RAISE EXCEPTION '0079 down: a unit is sold by more than one permit type; permit_spots cannot express it';
  END IF;
END $$;

CREATE TABLE permit_spots ( /* exact copy of 0024's definition, incl. indexes + RLS + policy */ );

INSERT INTO permit_spots (id, tenant_id, permit_type_id, label, geom, created_at)
SELECT DISTINCT ON (u.id) u.id, u.tenant_id, l.permit_type_id, u.name,
       COALESCE(CASE WHEN GeometryType(u.geom) = 'POINT' THEN u.geom END,
                ST_PointOnSurface(u.geom),
                ST_SetSRID(ST_MakePoint(0,0),4326)),
       u.created_at
FROM inventory_nodes u
JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id]
WHERE u.kind = 'unit';

DROP INDEX permits_active_unit_key;
ALTER TABLE permits DROP CONSTRAINT permits_inventory_unit_id_fkey;
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_inventory_unit_id_fkey;
UPDATE permits SET inventory_unit_id = NULL
 WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM permit_spots);
UPDATE permit_applications SET inventory_unit_id = NULL
 WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM permit_spots);
ALTER TABLE permits RENAME COLUMN inventory_unit_id TO permit_spot_id;
ALTER TABLE permit_applications RENAME COLUMN inventory_unit_id TO permit_spot_id;
ALTER TABLE permits ADD CONSTRAINT permits_permit_spot_id_fkey
    FOREIGN KEY (permit_spot_id) REFERENCES permit_spots(id) ON DELETE SET NULL;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_permit_spot_id_fkey
    FOREIGN KEY (permit_spot_id) REFERENCES permit_spots(id) ON DELETE SET NULL;

ALTER TABLE permit_types DROP CONSTRAINT permit_types_spatial_mode_check;
UPDATE permit_types SET spatial_mode = 'spots' WHERE spatial_mode = 'inventory';
ALTER TABLE permit_types ADD CONSTRAINT permit_types_spatial_mode_check
    CHECK (spatial_mode IN ('none','area','spots','mooring'));

DROP TABLE permit_type_inventory;
DROP TABLE inventory_trait_defs;
DROP TABLE inventory_nodes;
```

Note: the `geom` copy in the down file uses `ST_PointOnSurface` for a polygon; the spec says "the root's centroid", and a point on the unit's own surface is the better choice. Keep it.

- [ ] **Step 5: Run the test — expect PASS.** Also run `go test ./internal/db/ -run TestIsolation -timeout 600s`.

- [ ] **Step 6: Commit**

```bash
git add backend/migrations/0079_inventory.* backend/internal/db/migrate_inventory_test.go
git commit -m "feat(inventory): migration 0079 moves spots into an inventory tree"
```

---

### Task 2: Backend switch-over (spots → units), build green

The goal: remove every reference to `permit_spots`/`permit_spot_id`/`spots` mode, keep every existing behavior, and add the link table to permit types. New inventory CRUD comes in Task 3; here older e2e tests create inventory with a SQL helper.

**Files:** the queries, Go and OpenAPI files listed under "Backend — modify", plus `backend/internal/api/inventory_helpers_test.go`.

- [ ] **Step 1: OpenAPI changes** (`openapi/openapi.yaml`)
- `PermitType.spatialMode` and `PermitTypeInput.spatialMode` enums: `spots` → `inventory`.
- `PermitType`: remove `spots`; add `inventoryNodeIds: array of uuid` (required in output).
- `PermitTypeInput`: remove `spots`; add optional `inventoryNodeIds`.
- Remove the `PermitSpot`/`PermitSpotInput` schemas if nothing else uses them.
- `ApplyRequest.permitSpotId` → `inventoryUnitId`; `IssueRequest.permitSpotId` → `inventoryUnitId`.
- `ApplyPermitType`: replace `spots` with `inventory: { traitDefs: InventoryTraitDef[], nodes: InventoryNode[] }` (`AvailableInventoryTree`). Define here (Task 3 reuses them):
  - `InventoryTraitDef { rootId, key, label, fieldType (text|number|select|boolean), options: string[], position }`
  - `InventoryNode { id, parentId (nullable), rootId, kind (group|unit), name, position, active, geom (nullable GeoJSON object), markerPoint (nullable [lng,lat]), traits (object), status (open|taken; unit only, nullable), openCount, totalCount, holder (nullable InventoryHolder) }`
  - `InventoryHolder { permitId, permitNumber, name, periodEnd (nullable date) }` — admin only.
- Run `make generate`. Expect Go compile errors; fix them in the next steps.

- [ ] **Step 2: Queries**

`backend/queries/inventory.sql` (new) — the queries this task needs (Task 3 adds the rest):

```sql
-- name: ListPermitTypeInventoryLinks :many
SELECT permit_type_id, node_id FROM permit_type_inventory ORDER BY permit_type_id;

-- name: DeletePermitTypeInventoryLinks :exec
DELETE FROM permit_type_inventory WHERE permit_type_id = $1;

-- name: InsertPermitTypeInventoryLink :exec
INSERT INTO permit_type_inventory (tenant_id, permit_type_id, node_id) VALUES ($1, $2, $3);

-- name: NodeExists :one
SELECT EXISTS(SELECT 1 FROM inventory_nodes WHERE id = $1)::boolean;

-- name: UnitSoldByType :one
-- True when the unit is an ACTIVE unit under one of the type's linked nodes (every ancestor active).
SELECT EXISTS(
  SELECT 1 FROM inventory_nodes u
  JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = sqlc.arg(permit_type_id)
  WHERE u.id = sqlc.arg(unit_id) AND u.kind = 'unit'
    AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND NOT a.active)
)::boolean;

-- name: UnitHasActivePermit :one
SELECT EXISTS(SELECT 1 FROM permits WHERE inventory_unit_id = $1 AND status = 'active')::boolean;

-- name: CountUnitsForType :one
-- Active units sold by the type (a unit under two linked nodes counts once).
SELECT COUNT(DISTINCT u.id) FROM inventory_nodes u
JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = $1
WHERE u.kind = 'unit'
  AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND NOT a.active);

-- name: CountTakenUnitsForType :one
SELECT COUNT(DISTINCT u.id) FROM inventory_nodes u
JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = $1
WHERE u.kind = 'unit'
  AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND NOT a.active)
  AND EXISTS (SELECT 1 FROM permits pm WHERE pm.inventory_unit_id = u.id AND pm.status = 'active');

-- name: NextAvailableUnit :one
SELECT u.id FROM inventory_nodes u
JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = $1
WHERE u.kind = 'unit'
  AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND NOT a.active)
  AND NOT EXISTS (SELECT 1 FROM permits pm WHERE pm.inventory_unit_id = u.id AND pm.status = 'active')
ORDER BY u.root_id, u.position, u.created_at
LIMIT 1;

-- name: UnitPathLabel :one
-- "Town Beach › Rack 3 › Slot 7" for a unit.
SELECT COALESCE(string_agg(a.name, ' › ' ORDER BY array_position(u.path, a.id)), '')::text
FROM inventory_nodes u JOIN inventory_nodes a ON a.id = ANY(u.path)
WHERE u.id = $1;
```

Rewrite the older queries:
- `granted_permits.sql`: every `permit_spot_id` → `inventory_unit_id`. Replace `LEFT JOIN permit_spots ps … COALESCE(ps.label,'') AS permit_spot_label` with a lateral path label:
  ```sql
  LEFT JOIN LATERAL (
    SELECT string_agg(a.name, ' › ' ORDER BY array_position(u.path, a.id)) AS label
    FROM inventory_nodes u JOIN inventory_nodes a ON a.id = ANY(u.path)
    WHERE u.id = pm.inventory_unit_id
  ) ul ON true
  ... COALESCE(ul.label, '')::text AS unit_label
  ```
  Delete `SpotHasActivePermit`, `CountSpotsForType`, `CountTakenSpotsForType` (replaced above).
- `permit_types.sql`: delete `ListPermitSpots`, `InsertPermitSpot`, `DeletePermitSpots`, `NextAvailableSpot`; update header comments.
- `applications.sql`: delete `GetPermitSpot`; rename `permit_spot_id` → `inventory_unit_id` in the insert, the select (line ~136) and `ListExpiringPermits`.
- Search for the generated name `PermitSpotLabel` consumers and rename to `UnitLabel`.

Run `make generate` (or `cd backend && sqlc generate`).

- [ ] **Step 3: Go — permits**

In `internal/permits/service.go`:
- Remove `Spot`, `SpotInput`, `ApplySpot`, `writeSpots`, the spots fields. Add `InventoryNodeIDs []uuid.UUID` to `PermitType` (json `inventoryNodeIds`), `CreateInput` and `UpdateInput` (`*[]uuid.UUID`, nil = unchanged).
- `List`/`permitByID`: build `byType` from `ListPermitTypeInventoryLinks` (empty slice, never nil).
- `Create`/`Update`: `writeInventoryLinks(ctx, q, tid, ptID, mode, ids)` — for mode `inventory`: require ≥1 id (`ErrInventoryRequired` → 400 `field: inventoryNodeIds`), check each with `NodeExists` (RLS-scoped; unknown → `ErrInventoryNodeUnknown` → 400), then delete + insert links. For other modes: delete links. **Links are replaced; nodes are never touched** (this fixes the delete-recreate defect).
- `computeCapacity`: inventory → `CountUnitsForType`/`CountTakenUnitsForType`.
- Validation: `inventory` capacity mode requires `spatial_mode='inventory'` (rename the old `spots` check). Every `"spots"` string → `"inventory"`.
- `ApplyPermitType`: replace `Spots` with `Inventory *AvailableTree` (nil for non-inventory types). For now set an empty tree `{TraitDefs: [], Nodes: []}` for inventory types so the build is green. Task 3 replaces it with the real tree in the same function.

- [ ] **Step 4: Go — applications**

- `spatialSpots = "spots"` → `spatialInventory = "inventory"`.
- `SubmitInput.PermitSpotID` → `InventoryUnitID`; `IssueInput` likewise; params field renames.
- Submit `case spatialInventory`: nil allowed only for a waitlist app; else `UnitSoldByType` (false → `ErrBadRequest`, wrap so the handler can set `field: inventoryUnitId` — see how other submit errors carry a field; if submit errors are bare, add `ErrUnitNotSold = errors.New("that spot is not sold by this permit")` and map it to 400 with field `inventoryUnitId`), then `UnitHasActivePermit` → `ErrSpotUnavailable`.
- Grant `case spatialInventory` (service.go ~1145): `NextAvailableUnit` replaces `NextAvailableSpot`; `UnitHasActivePermit` replaces `SpotHasActivePermit`.
- `grantPermit`: rename `spotID`→`unitID`, `PermitSpotID`→`InventoryUnitID`. Wrap the `CreatePermit` error: `pgerr.IsConstraint(err, "permits_active_unit_key")` → return `ErrSpotUnavailable` (keep `ErrPermitNumberTaken` for `permits_tenant_number_key`; `pgerr.IsConstraint` already exists).
- Rename `ErrSpotUnavailable`'s message to "that spot was just taken" but keep the variable name (fewer edits). Handlers: ensure the 409 body is `ErrorResponse{message: "That spot was just taken. Choose another.", field: "inventoryUnitId"}` on apply, grant and issue (application_handlers.go:101 + :1097, issue_handlers.go:80).
- `permit_view.go`, `permits_read.go`, `expiration.go`: column renames; `PermitLocation.Kind` stays `"spot"`; the label now comes from `unit_label`.

- [ ] **Step 5: Go — handlers + mapping**

Update `permitTypeToAPI`/`permitTypeFromAPI` (permit_handlers.go) for `inventoryNodeIds`; the capacity check at ~130 and `case "spots"` at ~221 → `inventory`; apply/issue request mapping renames. `go build ./... && go vet ./...` must pass.

- [ ] **Step 6: Test helper + fix older e2e tests**

`backend/internal/api/inventory_helpers_test.go`:
```go
// seedInventory inserts a root group and n units under it for a tenant, as the superuser
// (bypasses RLS). It returns the root id and the unit ids in order. Older e2e tests use it
// to build the places a permit type sells; the inventory API itself is tested in
// inventory_e2e_test.go.
func seedInventory(t *testing.T, superDSN string, tenantID uuid.UUID, rootName string, n int) (uuid.UUID, []uuid.UUID)
```
Insert the root (`path = ARRAY[root]`) then units (`path = ARRAY[root, unit]`, name `"Spot i"`, geom `ST_SetSRID(ST_MakePoint(-70.18, 42.05),4326)`).

Update each older test that created a type with `"spatialMode","spots","spots",[…]` to call `seedInventory` and pass `"spatialMode","inventory","inventoryNodeIds",[]string{root}`; read unit ids from the helper instead of `Spots[i].ID`; rename `permitSpotId` → `inventoryUnitId` in request bodies. Files: `permit_apply_e2e_test.go`, `capacity_e2e_test.go`, `revoke_e2e_test.go`, `availability_e2e_test.go`, `apply_permit_types_e2e_test.go`, `permit_types_e2e_test.go`, `issue_e2e_test.go` (grep `spots`, `permitSpotId`, `Spots`). Assertions about available spots on the apply read move to `inventory.nodes` units with `status == "open"` — but Task 2 leaves the tree empty, so **temporarily** assert only counts (`available`, `soldOut`) there and add the unit-level assertions in Task 3.

Add one new test in `permit_types_e2e_test.go`: **saving a permit type twice keeps a granted permit linked to its unit** (grant on unit 1, PUT the type with the same `inventoryNodeIds`, read `/admin/permits` → `spotLabel` still set; the unit still counts taken). This is the regression test for the old defect.

Add: **an `inventory` type with no node ids → 400** with `field: inventoryNodeIds`.

- [ ] **Step 7: Minimal web fixes so the web build stays green**

`make generate` regenerated the TS types, so `pnpm --filter web build` now fails in six files. Make the smallest change that compiles and keeps current tests meaningful (Tasks 6 and 8 replace these parts properly):
- `usePermitChoice.ts`, `PermitChoice.tsx`, `ApplyQuickForm.tsx`, `IssuePermitPage.tsx`: rename `spotId`→`unitId`, `permitSpotId`→`inventoryUnitId`, `"spots"`→`"inventory"`. Build the unit list from `type.inventory?.nodes.filter(n => n.kind === "unit" && n.status === "open")` (empty until Task 3) in the existing `<select>`; keep `spotPlaces` from those nodes' `markerPoint`.
- `AdminPermitTypes.tsx`, `PermitMapEditor.tsx`: remove the spots mode and its editor; `SpatialMode` = `"none" | "area" | "inventory" | "mooring"`; the `inventory` radio and its node picker come in Task 8. For now an existing inventory type shows the note "Sells places from inventory." and its save sends `inventoryNodeIds` unchanged.
- Update the MSW fixtures and the affected tests (`Apply.test.tsx`, `IssuePermitPage.test.tsx`, `AdminPermitTypes.test.tsx`, `Harbor.test.tsx`) to the renamed fields; delete spots-editor tests.
- `pnpm --filter web test && pnpm --filter web build` green.

- [ ] **Step 8: Run the backend suite**

`cd backend && go test ./... -timeout 1500s` — all packages green.

- [ ] **Step 9: Commit**

```bash
git commit -am "feat(inventory): permit types sell from inventory units, not spots"
```
(Include the generated files and the new helper.)

---

### Task 3: `internal/inventory` service + admin and public API

**Files:** `backend/queries/inventory.sql` (extend), `backend/internal/inventory/{service.go,mutate.go,tree.go,tree_test.go,service_test.go}`, `backend/internal/api/inventory_handlers.go`, `backend/internal/api/inventory_e2e_test.go`, `openapi/openapi.yaml`, `backend/internal/api/router.go`, the `NewServer` signature, `backend/cmd/server/main.go`, every e2e setup that calls `NewServer` (`setupAPI`, `setupMapAPI` — grep `NewServer(`).

- [ ] **Step 1: Pure helpers first (TDD) — `tree.go`**

```go
// Node is one inventory node as the service sees it.
type Node struct {
	ID, RootID        uuid.UUID
	ParentID          *uuid.UUID
	Path              []uuid.UUID
	Kind              string // group | unit
	Name              string
	Position          int
	Active            bool
	GeomJSON          string // "" = no shape
	Traits            map[string]any
	Taken             bool // unit with an active permit
	Holder            *Holder
	OpenCount, TotalCount int
	MarkerPoint       *[2]float64
}

// RollUp sets OpenCount/TotalCount on every node: each ACTIVE unit under only active
// ancestors counts 1 toward itself and every ancestor; it is open when not taken.
// Retired nodes report 0/0.
func RollUp(nodes []Node)

// PathLabel joins the names along a node's path: "Town Beach › Rack 3 › Slot 7".
func PathLabel(byID map[uuid.UUID]Node, n Node) string

// IsDescendant reports whether candidate sits under (or is) node.
func IsDescendant(node, candidate Node) bool

// RebasePath returns the new path for a node in a moved subtree: the moved node's new
// parent path, then the part of the old path from the moved node down.
func RebasePath(oldPath []uuid.UUID, movedID uuid.UUID, newParentPath []uuid.UUID) []uuid.UUID

// Prune keeps only the given nodes' subtrees plus their ancestors (so a pruned tree
// still has its roots), and drops retired nodes when publicOnly is set.
func Prune(nodes []Node, linked []uuid.UUID, publicOnly bool) []Node
```
Write `tree_test.go` cases for each function (roll-up with a retired group, a taken unit, an empty group; rebase of a 3-deep subtree; prune of an overlapping link set where a unit appears once). Run `go test ./internal/inventory/ -run Test -timeout 120s` — FAIL, then implement, then PASS. Commit.

`MarkerPoint` is computed in SQL (next step), not in Go.

- [ ] **Step 2: Queries (extend `inventory.sql`)**

```sql
-- name: ListInventoryNodes :many
-- Every node of the tenant with its taken flag and admin holder detail. Small trees (hundreds
-- of units); one read builds the whole picture.
SELECT n.id, n.parent_id, n.root_id, n.path, n.kind, n.name, n.position, n.active,
       COALESCE(ST_AsGeoJSON(n.geom), '')::text AS geom_json,
       COALESCE(ST_AsGeoJSON(
         COALESCE(ST_PointOnSurface(n.geom),
                  (SELECT ST_Centroid(ST_Collect(d.geom)) FROM inventory_nodes d
                   WHERE d.path @> ARRAY[n.id] AND d.geom IS NOT NULL))), '')::text AS marker_json,
       n.traits,
       pm.id AS permit_id, COALESCE(pm.permit_number,'')::text AS permit_number,
       pm.period_end, COALESCE(NULLIF(i.display_name,''), u.email, '')::text AS holder_name
FROM inventory_nodes n
LEFT JOIN permits pm ON pm.inventory_unit_id = n.id AND pm.status = 'active'
LEFT JOIN users u ON u.id = pm.holder_user_id
LEFT JOIN identities i ON i.id = u.identity_id
ORDER BY n.root_id, array_length(n.path,1), n.position, n.name;
```
(`users.display_name` was dropped in 0054; the name lives on `identities`. Match `ListPermitsForTenant`'s holder-name expression if it differs.)

Also: `GetInventoryNode :one`, `InsertInventoryNode :one` (returns id; takes `root_id`, `path` as `sqlc.arg`, geom via `ST_SetSRID(ST_GeomFromGeoJSON(NULLIF(sqlc.arg(geom),'')),4326)`), `UpdateInventoryNode :exec` (COALESCE partials for name/position/active/traits; geom: `CASE WHEN sqlc.arg(clear_geom)::bool THEN NULL WHEN sqlc.narg(geom)::text IS NOT NULL THEN ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(geom)),4326) ELSE geom END`), `SetSubtreeActive :exec` (`UPDATE … SET active=$2 WHERE path @> ARRAY[$1::uuid]`), `MoveSubtree :exec`:
```sql
-- Rewrite path + root_id for the moved node and every descendant in one statement.
UPDATE inventory_nodes SET
  path = sqlc.arg(new_parent_path)::uuid[] || path[array_position(path, sqlc.arg(node_id)::uuid):],
  root_id = sqlc.arg(new_root_id),
  parent_id = CASE WHEN id = sqlc.arg(node_id) THEN sqlc.arg(new_parent_id)::uuid ELSE parent_id END
WHERE path @> ARRAY[sqlc.arg(node_id)::uuid];
```
`SubtreeInUse :one` (any permit or application references a unit in the subtree, or any link points to a node in it), `DeleteSubtree :exec` (delete deepest first: `DELETE … WHERE path @> ARRAY[$1] ` — the self-FK is RESTRICT, so delete in order of `array_length(path,1) DESC`; do it in Go by listing ids, or use a single `DELETE` — Postgres checks RESTRICT at statement end for rows deleted in the same statement, so one `DELETE … WHERE path @> ARRAY[$1]` works; verify in the service test), `ListTraitDefs :many` (by root, or all), `DeleteTraitDefs :exec` (by root), `InsertTraitDef :exec`, `TraitKeyInUse :one` (`EXISTS units under root WHERE traits ? $key`), `CountChildren :one`, `MaxChildPosition :one`, `ListLinkedTypesForNode :many` (permit types linked to the node or an ancestor; for the admin detail). Run `sqlc generate`.

- [ ] **Step 3: Service (`service.go`, `mutate.go`)**

```go
var (
	ErrNotFound      = errors.New("inventory node not found")
	ErrInvalid       = errors.New("invalid inventory input") // wrapped by *FieldError
	ErrInUse         = errors.New("in use")                  // delete → retire instead
	ErrTraitInUse    = errors.New("trait in use")
)
// FieldError names the input that was wrong (convention #9).
type FieldError struct{ Field, Message string; Err error }
```
Methods (all `WithTenantTx`):
- `ListRoots(ctx, tid) ([]Node, error)` — roots with roll-up counts.
- `Tree(ctx, tid, rootID, forAdmin bool) (Tree, error)` — `Tree{Root Node; TraitDefs []TraitDef; Nodes []Node; LinkedTypes map[uuid.UUID][]TypeRef}`; holders stripped when `!forAdmin`.
- `Available(ctx, tid, permitTypeID *uuid.UUID) ([]TypeTree, error)` — for each active `inventory` permit type (or the one asked for): `Prune(all, links[type], true)`, roll up over the pruned set (a unit linked twice counts once), holders stripped, trait defs of the roots present. Also export `AvailableForType(ctx, q, typeID)` taking a `*gen.Queries` so `permits.assembleApplyPermitType` can call it inside its own tx — **permits must not import a package that imports permits**; `inventory` imports only `db`, `gen`, `fields`. Then replace Task 2's empty tree in `permits` with this call.
- `CreateRoot(ctx, tid, actor, name)`; `CreateNode(ctx, tid, actor, NodeInput{ParentID, Kind, Name, GeomJSON, Traits})` — parent must be a group (`FieldError{"parentId", "Units cannot contain other places."}`), name required (`"name"`), traits validated against the root's defs with `fields.ValidateFieldValues` (build `[]fields.FieldDef` from defs, none required; unknown keys → `FieldError{"traits", "Unknown trait: X"}`), position = max+1.
- `BulkCreateUnits(ctx, tid, actor, BulkInput{ParentID, Prefix, Start, Count, Traits})` — 1 ≤ count ≤ 500 (`"count"`), names `Prefix + strconv.Itoa(Start+i)`.
- `Duplicate(ctx, tid, actor, nodeID, newName)` — not a root? allowed for any group; copies the subtree with new ids, preserving relative structure, traits, geom, active; the copy goes right after the source among siblings.
- `UpdateNode(ctx, tid, actor, id, UpdateInput{Name *string; Position *int; GeomJSON *string; ClearGeom bool; Traits *map[string]any; Active *bool; ParentID *uuid.UUID})` — a move checks: new parent exists, is a group, `!IsDescendant(node, newParent)`; a move to another root re-validates every unit's traits in the subtree against the new root's defs (fail → `FieldError{"parentId", "…traits do not fit…"}`); a root cannot move (`"parentId"`). `Active` on a group calls `SetSubtreeActive`; restoring a node under a retired ancestor → `FieldError{"active", "Restore its parent first."}`.
- `DeleteNode(ctx, tid, actor, id)` — `SubtreeInUse` → `ErrInUse`.
- `SaveTraitDefs(ctx, tid, actor, rootID, defs)` — keys `^[a-z0-9_]+$`, unique, labels required, select needs ≥1 option; a removed key with `TraitKeyInUse` → `ErrTraitInUse` wrapped in `FieldError{"traitDefs", "Units still use the trait \"Level\". Clear it from them first."}`.
- `actor` is `Actor{UserID *uuid.UUID /* membership id; nil for a super-admin without one */; Email string}`, built in the handler the way the messages handlers build it. Every mutation inserts an `admin_audit_log` row in the same tx with the existing insert query in `queries/messages.sql` (reuse it; move it to a shared file only if sqlc requires) (actions `inventory.root.create`, `inventory.node.create`, `inventory.node.bulk`, `inventory.node.duplicate`, `inventory.node.update`, `inventory.node.delete`, `inventory.traits.save`; detail = the input JSON).

`service_test.go` (DB-backed, pattern: any existing service test using `testutil` + `db.NewStore`, e.g. `internal/profile`): create root → traits (Level select) → two racks via create + duplicate → bulk 12 units with `Level=ground` → move a unit to the other rack (path rewritten) → move a rack under its own unit (refused) → retire a rack (counts drop) → delete a used node (ErrInUse; insert a permit row as superuser) → delete an unused node (gone) → remove a used trait key (ErrTraitInUse) → bad trait value (FieldError traits).

- [ ] **Step 4: OpenAPI + handlers**

Add to `openapi.yaml` (tags `inventory`), using the schemas from Task 2:
- `GET /admin/inventory` → `InventoryRoot[]` (`{id, name, active, openCount, totalCount}`).
- `POST /admin/inventory` body `{name}` → 200 `InventoryRoot`; 400 `ErrorResponse`.
- `GET /admin/inventory/{rootId}` → `InventoryTree {root: InventoryNode, traitDefs: InventoryTraitDef[], nodes: InventoryNode[], linkedTypes: {nodeId, permitTypeId, permitTypeName}[]}`; 404.
- `PUT /admin/inventory/{rootId}/traits` body `{traitDefs: InventoryTraitDefInput[]}` → `InventoryTree`; 400/409 `ErrorResponse`.
- `POST /admin/inventory/nodes` body `InventoryNodeInput {parentId, kind, name, geom?, traits?}` → `InventoryNode`.
- `POST /admin/inventory/nodes/bulk` body `{parentId, prefix, start, count, traits?}` → `InventoryNode[]`.
- `POST /admin/inventory/nodes/{id}/duplicate` body `{name}` → `InventoryNode`.
- `PATCH /admin/inventory/nodes/{id}` body `InventoryNodeUpdate {name?, position?, geom?, clearGeom?, traits?, active?, parentId?}` → `InventoryNode`.
- `DELETE /admin/inventory/nodes/{id}` → 204; 409 `ErrorResponse`.
- `GET /inventory/available?permitTypeId=` (public) → `AvailableInventory[] {permitTypeId, permitTypeName, slug, traitDefs, nodes}`.

`make generate`. Handlers in `inventory_handlers.go` map `*FieldError` → 400 `{message, field}`, `ErrNotFound` → 404, `ErrInUse` → 409 "This place has permits or applications. Retire it instead.", `ErrTraitInUse` → 409. Admin routes inside the `RequireAdmin` group; the public route in the tenant group with auth optional (copy how `GET /apply/permit-types` is wired). Add `inventory *inventory.Service` to `Server` and `NewServer`; construct it in `main.go` and in every test setup.

- [ ] **Step 5: e2e (`inventory_e2e_test.go`)**

Using the API only (an admin session as in other e2e tests):
1. `POST /admin/inventory {name:"Town Beach"}`; `PUT …/traits` Level select [ground, middle, top].
2. Create group "Rack 1" under the root; bulk 12 units "Slot 1".."Slot 12" with Level ground for 1–4; duplicate Rack 1 as "Rack 2". `GET /admin/inventory/{root}`: 24 units, counts 24/24.
3. Create permit types A ("Kayak rack — resident") linked to the root and B ("Kayak rack — visitor") linked to Rack 2, both `spatialMode:"inventory", capacityMode:"inventory"`.
4. A resident applies to A for Rack 2 · Slot 1 (`inventoryUnitId`); the admin grants with a permit number. `GET /inventory/available`: type A root `openCount` 23; type B (Rack 2 pruned) 11; the unit is `taken`; **no `holder` key anywhere** in the public JSON (assert on the raw body: `!strings.Contains(body, "holder\":{")` or decode and check nil).
5. A second resident applies to B for the same unit → 409 `field: inventoryUnitId`.
6. The unique index path: insert directly (superuser) a second ACTIVE permit on an already-taken unit → unique violation (proves the DB guard). Separately, in `internal/applications`, add a service-level test that calls the grant with a unit that has an active permit inserted after the pre-check could run — simplest: a unit test of the error mapping (a fake `*pgconn.PgError{Code:"23505", ConstraintName:"permits_active_unit_key"}` maps to `ErrSpotUnavailable`) by extracting the mapping into `mapCreatePermitErr(err) error`.
7. Retire Rack 1 → type A counts drop by 12; `GET /inventory/available` omits Rack 1. Restore it.
8. `DELETE` the granted unit → 409; `DELETE` an unused unit → 204.
9. The admin tree shows the holder on the granted unit (`permitNumber`, name).
10. Non-admin → 403 on every admin route; anonymous `GET /inventory/available` → 200; apex → 404.
11. Audit: `admin_audit_log` has rows for each mutation (superuser query).

Also update Task 2's temporary assertions in `apply_permit_types_e2e_test.go` / `availability_e2e_test.go` to check `inventory.nodes` units with `status:"open"`.

- [ ] **Step 6: Run** `cd backend && go test ./... -timeout 1500s` — all green.

- [ ] **Step 7: Commit** `feat(inventory): build and browse inventory trees (admin + public API)`

---

### Task 4: Web — types, tree helpers, PlacePicker

**Files:** `web/src/inventory/tree.ts`, `tree.test.ts`, `web/src/map/PlacePicker.tsx`.

- [ ] **Step 1:** `pnpm gen:ts` already ran in `make generate`; confirm `packages/core/src/generated/schema.ts` has `InventoryNode`, `AvailableInventory`, `InventoryTree`. Export convenience aliases from `@harbor/core` the same way other schema types are re-exported (check `packages/core/src/index.ts`).

- [ ] **Step 2: Write `tree.test.ts` first** for:
```ts
export type TreeNode = InventoryNode & { children: TreeNode[] };
export function buildTree(nodes: InventoryNode[]): TreeNode[];            // roots, children by position then name
export function childrenOf(nodes: InventoryNode[], parentId: string | null): InventoryNode[];
export function pathTo(nodes: InventoryNode[], id: string): InventoryNode[]; // root..node, for breadcrumbs
export function pathLabel(nodes: InventoryNode[], id: string): string;   // "Town Beach › Rack 3 › Slot 7"
export type TraitFilter = Record<string, string | number | boolean>;
export function unitMatches(unit: InventoryNode, filter: TraitFilter): boolean;
// Counts recomputed client-side under a filter: open/total per node over ACTIVE units only.
export function countsUnder(nodes: InventoryNode[], filter: TraitFilter): Map<string, { open: number; total: number }>;
export function filterableTraits(defs: InventoryTraitDef[], rootIds: string[]): InventoryTraitDef[]; // spec rule: at type level, keys every root defines with the same type
```
Run `pnpm --filter web test -- src/inventory/tree.test.ts` → FAIL; implement → PASS.

- [ ] **Step 3: PlacePicker** — extend `Place` to `{ id; label; lng; lat; available; count?: string; polygon?: GeoJSON.Polygon | GeoJSON.MultiPolygon }`. A place with `polygon` draws a fill + outline layer (green when available, gray otherwise) and still gets a marker at `lng/lat`; a place with `count` renders the marker as a small pill with the count text instead of a dot. Keep everything else unchanged (moorings use it). Click on polygon or marker → `onSelect(id)`. This is the jsdom carve-out; existing PlacePicker tests must still pass.

- [ ] **Step 4: Commit** `feat(web): inventory tree helpers; PlacePicker draws areas and counts`

---

### Task 5: Web — InventoryBrowser + `/available` + harbor map layer

**Files:** `web/src/inventory/InventoryBrowser.tsx`, `web/src/pages/Available.tsx`, `Available.test.tsx`, `web/src/App.tsx`, `web/src/nav/navLinks.ts`, `backend/internal/webui/embed.go`, `web/src/pages/Harbor.tsx`, `web/src/map/layerToggles.ts`, MSW handlers in `web/src/test/`.

- [ ] **Step 1: Write `Available.test.tsx` first** (MSW serves `GET /api/v1/inventory/available` with a beach → 2 racks → units, one taken, Level traits):
- Shows "What's available", a chip per permit type, and "Rack 1 · 3 of 4 open".
- Clicking "Rack 1" drills down (breadcrumb "Town Beach › Rack 1"), lists units with "Level: ground" and "Open"/"Taken".
- Choosing the Level filter "ground" changes the counts.
- An open unit's "Apply for this" link has `href="/apply/{slug}?unit={id}"`; a taken unit has no link.
- No holder names appear.
- `usePageTitle` → `document.title` starts with "What's available".

- [ ] **Step 2: `InventoryBrowser`** props:
```ts
{
  nodes: InventoryNode[]; traitDefs: InventoryTraitDef[];
  mode: "public" | "apply" | "admin";
  mapData?: MapData | null; brand: string;
  selectedUnitId?: string; onSelectUnit?: (id: string) => void;
  unitAction?: (unit: InventoryNode) => React.ReactNode; // "Apply for this" on /available
}
```
Layout: breadcrumb, a filter row (one `<select>` per filterable trait, "Any" default; booleans as Yes/No/Any), a list of the current level's children (groups: name + "N of M open", button to drill in; units: name, traits as "Label: value" chips, status pill, a radio when `onSelectUnit` is set and the unit is open, `unitAction`), and a `PlacePicker` of the current level's children (`count` = "N/M" for groups; `available` = open>0 or unit open). Admin mode also shows the holder name on taken units. Clicking a group on the map drills in. Use `countsUnder` for counts. Keep it under ~250 lines; split `BrowserList` into its own file if it grows.

- [ ] **Step 3: `Available.tsx`** — `usePageTitle("What's available")`, fetch `/inventory/available` via `apiCall`, permit-type chips (one selected; "All" not needed — the first type selected by default), `InventoryBrowser mode="public"` with `unitAction` = `<Link to={`/apply/${slug}?unit=${id}`}>Apply for this</Link>` for open units. Empty state: "Nothing to show yet." Route `/available` in `App.tsx`; `RESIDENT_LINKS` gets `{ to: "/available", label: "Available" }` between Map and Apply; `routeTable` in `internal/webui/embed.go` gets `/available` → "What's available" (+ update its test if it enumerates routes).

- [ ] **Step 4: Harbor map layer** — in `layerToggles.ts` add a group "Available" (present when the map page has inventory data; pure + unit-tested like the other groups; default on for the public map, off for an admin). `Harbor.tsx` fetches `/inventory/available` once, and renders a MapLibre symbol/circle layer `inventory-groups` of top-level groups (roots, or the top linked node when a root is pruned) with `markerPoint` and text "Rack 1 · 3 open". jsdom carve-out for rendering; the toggle presence logic is unit-tested.

- [ ] **Step 5:** `pnpm --filter web test` and `pnpm --filter web build` green. Commit `feat(web): What's available — browse open places`.

---

### Task 6: Web — apply and issue use the browser

**Files:** `web/src/permitform/{usePermitChoice.ts,PermitChoice.tsx,ApplyQuickForm.tsx}`, `web/src/pages/Apply.tsx`, `web/src/issue/IssuePermitPage.tsx`, their tests, MSW fixtures.

- [ ] **Step 1: Tests first** — `Apply.test.tsx`: an inventory type renders the browser; picking Rack 1 › Slot 2 and submitting posts `inventoryUnitId`; `/apply/kayak?unit={id}` preselects that unit (shows "Town Beach › Rack 1 › Slot 2" as chosen). `IssuePermitPage.test.tsx`: the browser shows a taken unit as "Taken" and not selectable; issue posts `inventoryUnitId`. (The issue page reads the public apply read, which carries no holders; that is accepted.) Update any fixture using `spots`/`permitSpotId`.
- [ ] **Step 2:** `usePermitChoice`: `spotId` → `unitId`, `spotPlaces` removed, `selection()` sends `inventoryUnitId` when `spatialMode === "inventory"`; read `?unit=` (via a new optional `initialUnitId` option passed by `Apply.tsx` from `useSearchParams`). `missing()` for a non-waitlist inventory type with no unit: "Choose a spot." `PermitChoice`: replace the spots block with `<InventoryBrowser mode={mode==="admin"?"admin":"apply"} nodes={t.inventory.nodes} traitDefs={t.inventory.traitDefs} selectedUnitId={c.unitId} onSelectUnit={c.setUnitId} mapData={c.mapData} brand={brand}/>` plus the chosen unit's `pathLabel`. Keep "No spots are free right now." when the type's open count is 0 and not waitlist. Issue page: it reads `/apply/permit-types` (no holders), so admin mode shows "Taken" only; do not add an endpoint.
- [ ] **Step 3:** tests + build green. Commit `feat(web): apply and issue pick a place from the inventory tree`.

---

### Task 7: Web — admin inventory builder

**Files:** `web/src/pages/AdminInventory.tsx`, `web/src/pages/AdminInventoryTree.tsx`, `AdminInventory.test.tsx`, `App.tsx`, `navLinks.ts` (`ADMIN_GROUPS` Setup: "Inventory" → `/admin/inventory`), `internal/webui/embed.go` (`/admin/inventory` "Inventory", `/admin/inventory/:rootId` collapses to "Inventory").

- [ ] **Step 1: Tests first** (MSW for every admin inventory route):
- List page: roots with "N of M open"; "New inventory" → name → POST → navigates to the tree.
- Tree page: shows the tree; "Add units" on Rack 1 with prefix "Slot ", start 1, count 12 → POST bulk with that body; the tree reloads.
- "Duplicate" on Rack 1 with name "Rack 2" → POST duplicate.
- Selecting a unit shows its traits form (`DynamicField` from trait defs) and a disabled Save until changed (`SaveButton`); saving PATCHes `{traits}`.
- "Retire" on a taken unit first shows a warning naming the holder and end date; confirming PATCHes `{active:false}`.
- "Delete" answered 409 shows the server message in a flash.
- Traits tab: add a select trait "Level" with options → PUT traits; a 409 shows the message at the trait list (`useFormErrors`).
- "Move to…" opens a select of groups (excluding the node's own subtree) → PATCH `{parentId}`.
- `usePageTitle("Inventory")`.

- [ ] **Step 2: Implement.** `AdminInventoryTree` (~split into `InventoryTreeList.tsx` for the left tree and `InventoryNodePanel.tsx` for the right panel if it passes ~300 lines): left = expandable tree (`buildTree`), each row with a small `ActionMenu` (Add group · Add units · Duplicate · Move to… · Retire/Restore · Delete); right = selected node panel: name (inline), traits (`DynamicField` per def, unit only), map shape editing with `useMapEditor` configured as a single feature (`geometry: "point"` for a unit, `"polygon"` or point for a group — offer a "Shape: point / area" toggle), a holder link `/admin/permits/{permitNumber||permitId}` for a taken unit, and the linked permit types. Tabs (`ui/Tabs`): "Places" · "Traits". Breadcrumb "Inventory / {root name}" (convention #14).
- [ ] **Step 3:** tests + build green. Commit `feat(web): admin inventory builder`.

---

### Task 8: Web — permit-type builder "Sells from"

**Files:** `web/src/inventory/InventoryTreePicker.tsx`, `web/src/pages/AdminPermitTypes.tsx`, `web/src/map/PermitMapEditor.tsx`, `AdminPermitTypes.test.tsx`.

- [ ] **Step 1: Tests first:** choosing "Places from inventory" mode shows a checkbox tree (loaded from `GET /admin/inventory` + each `GET /admin/inventory/{rootId}` on expand, or all roots on open — pick the simpler: fetch every root's tree when the mode is selected); checking "Town Beach" and saving PUTs `spatialMode:"inventory", inventoryNodeIds:[root]`; saving with none checked shows the field error from a 400 `field: inventoryNodeIds`; the list row reads "· sells from 1 place group". Remove spots-mode tests.
- [ ] **Step 2:** `SpatialMode` = `"none" | "area" | "inventory" | "mooring"`; label "Places from inventory"; capacity "inventory" option label "One per place". Drop `spots` from the draft and from `PermitMapEditor` (keep its `area` mode). Unchecking a node with active permits: show a warning line "N active permits stay valid; new sales stop." — compute N from the trees' `holder`s under that node.
- [ ] **Step 3:** tests + build green. Commit `feat(web): permit types choose the inventory they sell`.

---

### Task 9: CLAUDE.md, full gate, push

- [ ] **Step 1:** CLAUDE.md: add an "Inventory (built; migration 0079, `internal/inventory`, `web/src/inventory/`)" section after "Permit types" summarizing the model, the API, the rules (retire vs delete, move, traits, unique index, no public holder), the pages, and the tests. Update every place that mentions `permit_spots`, `spots` mode, `SpotHasActivePermit`, `NextAvailableSpot`, `CountSpotsForType`, `permitSpotId`, `ApplySpot`: "Permit types", "Capacity-driven waitlists", "Applications / lifecycle" (generic submit, grant, revoke + auto-assign), "Issue a permit", architecture tree (`internal/inventory`), convention #20 resident bar links (Map · Available · Apply · My permits) and admin Setup group (Inventory). Mark slice 1 delivered in the Roadmap and list slices 2–4 from the spec.
- [ ] **Step 2: Full gate**
```bash
cd backend && go test ./... -timeout 1500s
cd .. && pnpm --filter web test && pnpm --filter web build
```
All green. Report real output.
- [ ] **Step 3:** Commit `docs: CLAUDE.md — inventory`; `git push origin staging`.
