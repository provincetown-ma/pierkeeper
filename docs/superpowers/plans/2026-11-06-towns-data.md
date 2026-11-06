# Towns data (phase a of the town map) — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put every New England town (1,603 Census county subdivisions) in the database as platform data, keep it current through `/migrate`, serve it as GeoJSON at `GET /api/v1/towns`, and let a super admin link a municipality to its town and set the town's website in the console.

**Architecture:** A developer runs `scripts/towns/build.sh` once. It turns the Census TIGER/Line 2024 county subdivisions into `backend/internal/towns/new-england.geojson.gz` (committed, 1.7 MB). The file is embedded in the Go binary. `/migrate` calls `towns.SyncURL` after the migrations and before the preview seed: it compares the file's SHA-256 with the one in `towns_import` and, when they differ, upserts every town in one transaction. `GET /towns` is hand-mounted: it builds one FeatureCollection in SQL, keeps it (and a gzip copy) in memory for one minute and sends `Cache-Control: public, max-age=300`. The console uses `GET /admin/towns?q=` and `PUT /admin/tenants/{id}/town`, both audited through the existing `platform.audit`.

**Spec:** `docs/superpowers/specs/2026-11-06-town-map-and-landing-design.md`, section 1 and "Delivery (a)". Issue #150 (the landing map; this PR only refers to it). Phases (b) and (c) are NOT in this plan.

**Tech stack:** Go 1.27, chi, sqlc 1.31.1, oapi-codegen 2.8.1, golang-migrate, PostGIS 3 (tests), mapshaper 0.7.96 (dev tool), React 19, openapi-fetch, Vitest + RTL + MSW.

**Rules that apply to every task** (AGENTS.md):
- Work in the worktree `/Users/arelenglish/.config/superpowers/worktrees/harbor_master/town-map` on the branch `town-map`. Every command below runs from that directory unless it starts with `cd backend`. The branch goes into `staging` later through one pull request (task 11). Never commit on `staging` or `master` here.
- Stage your own paths by name (`git add <paths>`). Never `git add -A` or `git commit -a`.
- Every change ships its tests in the same commit. Coverage never goes down. Never skip or delete a test.
- OpenAPI first (`openapi/openapi.yaml`), then `make generate`. SQL only in `backend/queries/`, then `sqlc generate`. Every new up migration is listed in `backend/sqlc.yaml`. A schema change is a migration, then `make schema`, and you commit `backend/internal/db/schema.sql`.
- Write comments, docs and commit messages in Simplified Technical English: short sentences, active voice, one word for one meaning ("town" is the Census place; "municipality" is the customer).
- Backend commands need the local PostGIS server and the Go tools. Docker is not available. Every backend command in this plan starts with `HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH"`. Shell state does not carry between agent commands, so keep the prefix on each command.
- Web tests: `pnpm --filter web exec vitest run <path>`. Type check: `pnpm --filter web exec tsc --noEmit -p .`.
- Before the push (task 11): commit, then run `scripts/check.sh` on the clean tree. Never `--no-verify`.
- Every commit message ends with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Phases:** 1 schema (task 1) · 2 the data file (task 2) · 3 the import (tasks 3–5) · 4 the API (tasks 6–8) · 5 the console page (task 9) · 6 docs and release to review (tasks 10–11).

---

## Decisions (with the reasons)

1. **The data.** TIGER/Line 2024 county subdivisions for CT (09), ME (23), MA (25), NH (33), RI (44), VT (50), without the 13 rows with `COUSUBFP = 00000`. Measured on 2026-11-06 with mapshaper 0.7.96 and `-simplify interval=10`: **1,603 towns** (CT 169, MA 351, ME 529, NH 259, RI 39, VT 256), 6.2 MB of GeoJSON, **1,686,309 bytes** gzipped. Two runs gave the same bytes (`gzip -n` drops the name and the time). Only one polygon was invalid; the import runs `ST_MakeValid` on every polygon.
2. **The demo GEOIDs** come from the Census file itself (`ogrinfo` on `tl_2024_25_cousub.shp`): Provincetown **2500155500** (Barnstable County 001, COUSUBFP 55500), Gloucester **2500926150** (Essex County 009, COUSUBFP 26150). The fixture towns: Truro **2500170605**, Wellfleet **2500174385**. The water check passes: the simplified Provincetown polygon contains the harbor point (lng -70.175, lat 42.035), and the Gloucester polygon contains (lng -70.67, lat 42.59).
3. **mapshaper is an exact-pinned root dev dependency** (`"mapshaper": "0.7.96"`, released 2026-10-22, more than two weeks old). The lockfile then pins its whole dependency tree, and `pnpm audit` checks it (`npm audit` of 0.7.96 alone: 0 vulnerabilities). `pnpm dlx` would download a different, unpinned tree on each run. The cost: the Railway web build installs it too (build stage only; not in the runtime image).
4. **The foreign key is plain:** `tenants.town_geoid text UNIQUE REFERENCES towns (geoid) ON DELETE SET NULL`. The column is new and empty, so validation is instant and `NOT VALID` gains nothing. `DEFERRABLE` does not help either: the import, the seed and the console run in separate transactions. The order is safe because `/migrate` runs `towns.SyncURL` before `previewdb.Seed`, and the seed sets `town_geoid` only `WHERE EXISTS (SELECT 1 FROM towns ...)`. Tests use the three-town fixture, which has Provincetown and not Gloucester, so one test proves both branches.
5. **`towns.Sync(ctx, db Beginner, fsys fs.FS, name string) (Result, error)`** in `backend/internal/towns`, plus `SyncURL(ctx, databaseURL)` for `cmd/migrate`. `Beginner` is `interface{ Begin(ctx) (pgx.Tx, error) }`, so `*pgx.Conn` and `*pgxpool.Pool` both work. `Read(fsys, name)` decodes and checks the file before any database work. The import upserts in batches of 200 through one sqlc query. sqlc 1.31.1 refuses `unnest(a, b, c, d)` in `FROM` ("function unnest(unknown, unknown, unknown, unknown) does not exist"), so the query zips four `unnest(...)` calls in a subquery's select list. Tested with sqlc and on PostGIS before writing this plan. Sync never deletes a town that leaves the file (it would unlink a municipality through `ON DELETE SET NULL`).
6. **`display_geom` = `ST_Multi(ST_SimplifyPreserveTopology(geom, 0.001))`**, computed in the upsert. The `GET /towns` body with 5 decimals is about 1.04 MB of JSON. The server keeps a gzip copy and sends it when the client accepts gzip (no other API response needs this today, so it stays inside this handler).
7. **`GET /towns` is in the contract and hand-mounted.** `listTowns` goes into `exclude-operation-ids` in `backend/oapi-codegen.yaml` (as the upload endpoints do), so the Go server has no stub, and the TypeScript client still gets the path. The SQL builds the whole FeatureCollection as text (`TownsFeatureCollection`), so the server never decodes it. The response shape follows `MapData`: a loose object (`additionalProperties: true`).
8. **The console uses one dedicated endpoint, `PUT /admin/tenants/{id}/town`**, as `PUT /admin/tenants/{id}/location` does. `UpdateMunicipalityRequest` uses "absent = keep" for every field, so it cannot express "remove the link". Body: `townGeoid` (required, nullable; null removes the link) and `website` (optional; absent or null keeps the town's website, `""` clears it, otherwise an `http` or `https` address with a host, at most 300 characters). The website is ignored when `townGeoid` is null. Answers: 200 with `MunicipalityDetail` (which gains `town`), 400 (`townGeoid` unknown, `website` invalid), 404, 409 (another municipality links the town). Audit actions: `tenant.town` and `tenant.town.remove`.
9. **The search is `GET /admin/towns?q=`** (super admin): `q` trimmed, commas removed, at least 2 characters, matched with `ILIKE` against `name || ' ' || state` ("Provincetown, MA" works), at most 20 rows, each with `municipalitySlug` when a municipality links it.
10. **`harbor_app` gets only SELECT and UPDATE on `towns`, and nothing on `towns_import`.** Migration 0005's default privileges grant all four rights, so the migration revokes INSERT and DELETE on `towns` and all on `towns_import`. Only `/migrate` (the owner) imports.
11. **Adding a column to `tenants` changes four generated return types.** sqlc returns the `Tenant` model only when a query selects every column. `ListTenants`, `GetTenantByID`, `CreateTenant` and `UpdateTenant` list six columns by name, so task 1 adds `town_geoid` to each one. Without that, `platform.Service` and `compliance` stop compiling.

## Spec points that turned out different against the code

- "FK DEFERRABLE ... added NOT VALID or after the first import": neither is needed (decision 4).
- "The order of the migration, the seed and the import does not matter": true only because the seed checks that the town exists. The seed runs once per preview database, so a seed that runs before the import would leave the link empty for good. `/migrate` imports first.
- `towns.Sync(ctx, db)`: the signature is `Sync(ctx, db, fsys, name)` plus `SyncURL(ctx, url)` (decision 5).
- "about 1,500 towns": the file holds 1,603.
- The spec does not say how to clear a website or remove a link: decision 8.

## File structure

| Path | Change | Responsibility |
|---|---|---|
| `backend/migrations/0108_towns.up.sql`, `.down.sql` | create | `towns`, `towns_import`, `tenants.town_geoid`, the rights of `harbor_app` |
| `backend/internal/db/migrate_0108_test.go` | create | up, down, keys, rights |
| `backend/sqlc.yaml` | modify | list 0108 |
| `backend/queries/platform.sql` | modify | `town_geoid` in the four tenant queries |
| `backend/queries/towns.sql` | create | import, GeoJSON, search, link, website |
| `backend/internal/db/schema.sql`, `backend/internal/db/gen/*` | regenerate | |
| `package.json`, `pnpm-lock.yaml` | modify | mapshaper 0.7.96 |
| `scripts/towns/build.sh` | create | builds the data file |
| `backend/internal/towns/new-england.geojson.gz` | create (generated, committed) | every town |
| `backend/internal/towns/testdata/three-towns.geojson.gz` | create (generated, committed) | Provincetown, Truro, Wellfleet |
| `backend/internal/towns/towns.go` | create | `Data`, `FileName`, `Read`, `Sync`, `SyncURL` |
| `backend/internal/towns/towns_test.go`, `sync_test.go` | create | |
| `backend/cmd/migrate/main.go` | modify | call `towns.SyncURL` before the seed |
| `backend/seed/seed.sql` | modify | link the demo municipalities |
| `backend/internal/previewdb/seed_integration_test.go` | modify | the seed links the demo towns |
| `openapi/openapi.yaml`, `backend/oapi-codegen.yaml` | modify | three paths, three schemas, `MunicipalityDetail.town` |
| `backend/internal/api/towns_handlers.go` | create | cache, `handleTowns`, `SearchTowns`, `SetTenantTown` |
| `backend/internal/api/towns_cache_internal_test.go`, `towns_e2e_test.go` | create | |
| `backend/internal/api/router.go`, `server.go`, `platform_handlers.go` | modify | mount, cache field, `town` in the detail |
| `backend/internal/platform/towns.go`, `towns_test.go` | create | `SearchTowns`, `Town`, `SetTown` |
| `backend/internal/platform/service.go` | modify | the feed sentences |
| `web/src/pages/MunicipalityTown.tsx` | create | the "Town on the map" card |
| `web/src/pages/Municipality.tsx`, `Municipality.test.tsx` | modify | mount the card; tests |
| `docs/architecture/maps.md`, `platform-console.md`, `deployment.md`, `overview.md` | modify | convention 12 |

---

## Phase 1 — the schema

### Task 1: migration 0108 (towns, towns_import, tenants.town_geoid)

**Files:**
- Create: `backend/migrations/0108_towns.up.sql`, `backend/migrations/0108_towns.down.sql`
- Create: `backend/internal/db/migrate_0108_test.go`
- Modify: `backend/sqlc.yaml` (after line 110, `- "migrations/0107_provincetown_slug.up.sql"`)
- Modify: `backend/queries/platform.sql` (lines 5–23)
- Regenerate: `backend/internal/db/gen/models.go`, `backend/internal/db/gen/platform.sql.go`, `backend/internal/db/schema.sql`

- [ ] **Step 1: Write the failing test**

```go
// backend/internal/db/migrate_0108_test.go
package db_test

import (
	"context"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

const square0108 = `ST_Multi(ST_MakeEnvelope(-70.25, 42.0, -70.1, 42.1, 4326))`

// Migration 0108 adds the towns (platform data), the one-row import record and the link from
// a municipality to its town. harbor_app reads the towns and sets a website, and nothing else.
func TestMigration0108Towns(t *testing.T) {
	ctx := context.Background()
	dsn := testutil.RequirePostgis(t)
	m, closeM := depthMigrator(t, dsn)
	defer closeM()
	if err := m.Migrate(108); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 108: %v", err)
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	exec := func(sql string) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}

	exec(`INSERT INTO towns (geoid, name, state, geom, display_geom)
		VALUES ('2500155500', 'Provincetown', 'MA', ` + square0108 + `, ` + square0108 + `)`)
	exec(`INSERT INTO tenants (slug, name, town_geoid) VALUES ('provincetown', 'P', '2500155500'), ('truro', 'T', NULL)`)

	// One town has at most one municipality.
	if _, err := pool.Exec(ctx, `UPDATE tenants SET town_geoid = '2500155500' WHERE slug = 'truro'`); err == nil ||
		!strings.Contains(err.Error(), "tenants_town_geoid_key") {
		t.Fatalf("a second link must fail on tenants_town_geoid_key: %v", err)
	}
	// A municipality cannot point at a town that does not exist.
	if _, err := pool.Exec(ctx, `UPDATE tenants SET town_geoid = '2599999999' WHERE slug = 'truro'`); err == nil {
		t.Fatal("a link to a missing town must fail")
	}
	// The checks refuse a short geoid and a state outside New England.
	for _, bad := range []string{`('25001', 'X', 'MA')`, `('3600100000', 'Albany', 'NY')`} {
		if _, err := pool.Exec(ctx, `INSERT INTO towns (geoid, name, state, geom, display_geom)
			SELECT v.geoid, v.name, v.state, `+square0108+`, `+square0108+`
			FROM (VALUES `+bad+`) AS v (geoid, name, state)`); err == nil {
			t.Fatalf("towns accepted %s", bad)
		}
	}

	// harbor_app: SELECT and UPDATE on towns. Nothing on towns_import.
	for priv, want := range map[string]bool{"SELECT": true, "UPDATE": true, "INSERT": false, "DELETE": false} {
		var got bool
		if err := pool.QueryRow(ctx, `SELECT has_table_privilege('harbor_app', 'towns', $1)`, priv).Scan(&got); err != nil || got != want {
			t.Fatalf("harbor_app %s on towns = %v (%v), want %v", priv, got, err, want)
		}
	}
	var importRight bool
	if err := pool.QueryRow(ctx, `SELECT has_table_privilege('harbor_app', 'towns_import', 'SELECT')
		OR has_table_privilege('harbor_app', 'towns_import', 'INSERT')
		OR has_table_privilege('harbor_app', 'towns_import', 'UPDATE')`).Scan(&importRight); err != nil || importRight {
		t.Fatalf("harbor_app must have no right on towns_import (%v)", err)
	}

	// towns_import holds one row only.
	exec(`INSERT INTO towns_import (sha256, town_count) VALUES ('a', 1)`)
	if _, err := pool.Exec(ctx, `INSERT INTO towns_import (id, sha256, town_count) VALUES (false, 'b', 1)`); err == nil {
		t.Fatal("towns_import accepted a second row")
	}

	// Deleting a town removes the link and keeps the municipality.
	exec(`DELETE FROM towns WHERE geoid = '2500155500'`)
	var link *string
	if err := pool.QueryRow(ctx, `SELECT town_geoid FROM tenants WHERE slug = 'provincetown'`).Scan(&link); err != nil || link != nil {
		t.Fatalf("after the delete, town_geoid = %v (%v), want NULL", link, err)
	}

	// Down removes the two tables and the column. Up again works.
	if err := m.Steps(-1); err != nil {
		t.Fatalf("0108 down: %v", err)
	}
	var towns, imports, column bool
	if err := pool.QueryRow(ctx, `SELECT to_regclass('public.towns') IS NOT NULL,
		to_regclass('public.towns_import') IS NOT NULL,
		EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'tenants' AND column_name = 'town_geoid')`).
		Scan(&towns, &imports, &column); err != nil || towns || imports || column {
		t.Fatalf("after down: towns %v, towns_import %v, town_geoid %v (%v)", towns, imports, column, err)
	}
	if err := m.Steps(1); err != nil {
		t.Fatalf("0108 up again: %v", err)
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/db/ -run TestMigration0108Towns -count=1`
Expected: FAIL at `migrate to 108:` (no migration 108 exists yet).

- [ ] **Step 3: Write the migration**

```sql
-- backend/migrations/0108_towns.up.sql
-- Every New England town, as platform data like tenants: no tenant_id, no row-level
-- security. internal/towns imports the rows from a committed Census file during /migrate.
-- The town map reads display_geom. The town-waters fence (piece 4) reads geom.
CREATE TABLE towns (
  geoid        text PRIMARY KEY CHECK (geoid ~ '^[0-9]{10}$'), -- the Census county-subdivision id
  name         text NOT NULL CHECK (name <> ''),
  state        text NOT NULL CHECK (state IN ('CT', 'RI', 'MA', 'NH', 'VT', 'ME')),
  geom         geometry(MultiPolygon, 4326) NOT NULL, -- the TIGER/Line polygon, water included
  display_geom geometry(MultiPolygon, 4326) NOT NULL, -- geom, simplified for the region map
  website      text,                                  -- set in the console; the import never changes it
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX towns_geom_gist ON towns USING gist (geom);
CREATE INDEX towns_display_geom_gist ON towns USING gist (display_geom);

-- One row: the SHA-256 of the data file that towns.Sync imported last. An unchanged file is
-- not imported again.
CREATE TABLE towns_import (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  sha256      text NOT NULL,
  town_count  integer NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now()
);

-- The server (harbor_app) reads the towns and sets a town's website. Only /migrate (the
-- owner) imports. The default privileges of 0005 grant every right, so take the others back.
REVOKE INSERT, DELETE ON towns FROM harbor_app;
REVOKE ALL ON towns_import FROM harbor_app;

-- A municipality points at its town; one town has at most one municipality. The column is
-- new and empty, so a plain foreign key validates at once (no NOT VALID, no DEFERRABLE).
ALTER TABLE tenants ADD COLUMN town_geoid text UNIQUE REFERENCES towns (geoid) ON DELETE SET NULL;
```

```sql
-- backend/migrations/0108_towns.down.sql
ALTER TABLE tenants DROP COLUMN IF EXISTS town_geoid;
DROP TABLE IF EXISTS towns_import;
DROP TABLE IF EXISTS towns;
```

- [ ] **Step 4: Run the test**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/db/ -run TestMigration0108Towns -count=1`
Expected: `ok  	github.com/arelenglish/harbor_master/backend/internal/db`.

- [ ] **Step 5: List the migration for sqlc and keep the `Tenant` model on the platform queries**

In `backend/sqlc.yaml`, after the line `      - "migrations/0107_provincetown_slug.up.sql"`, add:

```yaml
      - "migrations/0108_towns.up.sql"
```

In `backend/queries/platform.sql`, add `town_geoid` to the four tenant queries (decision 11). The four blocks become:

```sql
-- name: ListTenants :many
SELECT id, slug, name, primary_color, logo_url, created_at, town_geoid FROM tenants ORDER BY created_at DESC;

-- name: GetTenantByID :one
SELECT id, slug, name, primary_color, logo_url, created_at, town_geoid
FROM tenants WHERE id = $1;

-- name: CreateTenant :one
INSERT INTO tenants (slug, name, primary_color, logo_url)
VALUES ($1, $2, $3, sqlc.narg('logo_url'))
RETURNING id, slug, name, primary_color, logo_url, created_at, town_geoid;

-- name: UpdateTenant :one
UPDATE tenants SET
  name          = COALESCE(sqlc.narg('name'), name),
  primary_color = COALESCE(sqlc.narg('primary_color'), primary_color),
  logo_url      = COALESCE(sqlc.narg('logo_url'), logo_url)
WHERE id = $1
RETURNING id, slug, name, primary_color, logo_url, created_at, town_geoid;
```

Run: `cd backend && PATH="$HOME/go/bin:$PATH" sqlc generate && grep -n 'TownGeoid' internal/db/gen/models.go && grep -n ') (Tenant, error)\|) (\[\]Tenant, error)' internal/db/gen/platform.sql.go && go build ./...`
Expected: `TownGeoid    *string` in the `Tenant` struct; four lines (`CreateTenant`, `GetTenantByID`, `ListTenants`, `UpdateTenant`) that still return `Tenant`; `go build` prints nothing. `models.go` also gains the `Town` and `TownsImport` structs.

- [ ] **Step 6: Write the schema file**

Run: `HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" make schema`
Expected: a line `wrote internal/db/schema.sql: <n> facts` and `ok`.

Run: `grep -n 'towns' backend/internal/db/schema.sql | head -20`
Expected: lines that include `grant harbor_app towns SELECT,UPDATE`, `table tenants column town_geoid text`, `table tenants constraint tenants_town_geoid_fkey FOREIGN KEY (town_geoid) REFERENCES towns(geoid) ON DELETE SET NULL`, `table towns column display_geom geometry(MultiPolygon,4326) not null`. No `grant harbor_app towns_import` line.

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/db/ -run 'TestMigration0108Towns|TestSchemaFile' -count=1`
Expected: `ok`.

- [ ] **Step 7: Commit**

```bash
git add backend/migrations/0108_towns.up.sql backend/migrations/0108_towns.down.sql \
  backend/internal/db/migrate_0108_test.go backend/sqlc.yaml backend/queries/platform.sql \
  backend/internal/db/gen/models.go backend/internal/db/gen/platform.sql.go backend/internal/db/schema.sql
git commit -m "$(cat <<'EOF'
feat(towns): add the towns table and the link from a municipality

Migration 0108 adds towns (platform data, no row-level security),
towns_import (one row: the hash of the last import) and
tenants.town_geoid (unique, ON DELETE SET NULL). harbor_app can read
the towns and set a website, and nothing else.

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

## Phase 2 — the data file

### Task 2: the build script, the committed file and the test fixture

> **Amended after review (2026-11-06):** mapshaper is NOT a project dependency. The build script calls it as
> `pnpm dlx mapshaper@0.7.96` (the version the planner verified with no audit findings), so nothing is added to
> `package.json`, the lockfile or `pnpm-workspace.yaml`, the web image build does not change, and its native
> optional dependencies are never built. Ignore any step below that adds it to `package.json` or the lockfile.
> Migration 0108 also grants explicitly: `GRANT SELECT, UPDATE ON towns TO harbor_app;` (do not rely on the
> default privileges of migration 0005).

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`
- Create: `scripts/towns/build.sh`
- Create (generated): `backend/internal/towns/new-england.geojson.gz`, `backend/internal/towns/testdata/three-towns.geojson.gz`

- [ ] **Step 1: Add mapshaper, pinned exactly**

Run: `pnpm add -D -w --save-exact mapshaper@0.7.96`
Expected: `package.json` `devDependencies` has `"mapshaper": "0.7.96"`. If pnpm lists ignored build scripts for a mapshaper dependency, do not allow them: mapshaper is plain JavaScript and runs without them.

Run: `node_modules/.bin/mapshaper -v && pnpm audit --audit-level high`
Expected: `0.7.96`, then `No known vulnerabilities found` (or only low and moderate advisories). A high or critical advisory: add a patched `overrides` entry in `pnpm-workspace.yaml` within the same major version, as the file's comment says, and run the audit again.

- [ ] **Step 2: Write the script**

```bash
#!/usr/bin/env bash
# build.sh: builds backend/internal/towns/new-england.geojson.gz, the boundary of every New
# England town, from the Census TIGER/Line county subdivisions.
#
# Run it by hand when the Census publishes a new year (change `year`), check the result, and
# commit the file. The next deploy imports it: /migrate compares the file's SHA-256 with the
# last import (internal/towns). The script needs the network, curl, unzip, gzip, jq and the
# pinned mapshaper (`pnpm install`).
#
#   scripts/towns/build.sh
#
# What it does:
#   1. Downloads the county subdivisions of CT (09), ME (23), MA (25), NH (33), RI (44) and
#      VT (50). These files are not clipped at the shore, so a coastal town covers its waters.
#   2. Drops the rows with COUSUBFP 00000 ("county subdivision not defined": open water).
#   3. Keeps three properties: geoid (10 digits), name and state (two letters).
#   4. Simplifies to about 10 m and writes GeoJSON with 5 decimals (about 1 m).
#   5. Compresses with `gzip -n` (no name, no time), so the same input gives the same bytes.
# The file must stay under 5 MB. On 2026-11-06 it held 1,603 towns in 1,686,309 bytes.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
out="$root/backend/internal/towns/new-england.geojson.gz"
mapshaper="$root/node_modules/.bin/mapshaper"
year=2024

if [ ! -x "$mapshaper" ]; then
  echo "build: mapshaper is missing. Run 'pnpm install' first." >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

shps=()
for fips in 09 23 25 33 44 50; do
  zip="$work/tl_${year}_${fips}_cousub.zip"
  curl -fsSL -o "$zip" "https://www2.census.gov/geo/tiger/TIGER${year}/COUSUB/tl_${year}_${fips}_cousub.zip"
  mkdir "$work/$fips"
  unzip -q "$zip" -d "$work/$fips"
  shps+=("$work/$fips/tl_${year}_${fips}_cousub.shp")
done

"$mapshaper" -i "${shps[@]}" combine-files \
  -merge-layers force name=towns \
  -filter 'COUSUBFP != "00000"' \
  -each 'geoid = GEOID, name = NAME, state = STATEFP == "09" ? "CT" : STATEFP == "23" ? "ME" : STATEFP == "25" ? "MA" : STATEFP == "33" ? "NH" : STATEFP == "44" ? "RI" : "VT"' \
  -filter-fields geoid,name,state \
  -proj wgs84 \
  -simplify interval=10 keep-shapes \
  -o format=geojson precision=0.00001 "$work/new-england.geojson"

gzip -9 -n -c "$work/new-england.geojson" > "$out"
size=$(wc -c < "$out" | tr -d ' ')
count=$(gzip -dc "$out" | jq '.features | length')
echo "build: wrote $out: $count towns, $size bytes"
if [ "$size" -ge 5000000 ]; then
  echo "build: the file is 5 MB or more. Raise the simplify interval and run again." >&2
  exit 1
fi
```

Run: `chmod +x scripts/towns/build.sh && mkdir -p backend/internal/towns/testdata`

- [ ] **Step 3: Run the script (needs the network)**

Run: `scripts/towns/build.sh`
Expected (last line): `build: wrote .../backend/internal/towns/new-england.geojson.gz: 1603 towns, 1686309 bytes`. A different byte count from another gzip build is acceptable; the count must be 1603 and the size under 5,000,000.

- [ ] **Step 4: Check the file**

Run: `gzip -dc backend/internal/towns/new-england.geojson.gz | jq -c '[.features[].properties.state] | group_by(.) | map({(.[0]): length}) | add'`
Expected: `{"CT":169,"MA":351,"ME":529,"NH":259,"RI":39,"VT":256}`

Run: `gzip -dc backend/internal/towns/new-england.geojson.gz | jq -c '.features[] | select(.properties.geoid == "2500155500" or .properties.geoid == "2500926150") | .properties'`
Expected:
```
{"geoid":"2500926150","name":"Gloucester","state":"MA"}
{"geoid":"2500155500","name":"Provincetown","state":"MA"}
```
(The order can differ.) The water check (the harbor point inside the polygon) runs as a test in task 4, `TestSyncImportsANewFile` and `TestSyncURLImportsTheEmbeddedFile`.

- [ ] **Step 5: Make the three-town fixture**

Run:
```bash
gzip -dc backend/internal/towns/new-england.geojson.gz \
  | jq -c '{type: "FeatureCollection", features: [.features[] | select(.properties.geoid == "2500155500" or .properties.geoid == "2500170605" or .properties.geoid == "2500174385")]}' \
  | gzip -9 -n > backend/internal/towns/testdata/three-towns.geojson.gz
gzip -dc backend/internal/towns/testdata/three-towns.geojson.gz | jq -c '[.features[].properties.name] | sort'
```
Expected: `["Provincetown","Truro","Wellfleet"]`

- [ ] **Step 6: Commit**

```bash
git add package.json pnpm-lock.yaml scripts/towns/build.sh \
  backend/internal/towns/new-england.geojson.gz backend/internal/towns/testdata/three-towns.geojson.gz
git commit -m "$(cat <<'EOF'
feat(towns): add the build script and the New England towns file

scripts/towns/build.sh turns the Census TIGER/Line 2024 county
subdivisions of the six states into one gzip GeoJSON file: 1,603
towns, 1.7 MB. mapshaper 0.7.96 is an exact-pinned dev dependency.
The test fixture holds Provincetown, Truro and Wellfleet.

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

## Phase 3 — the import

### Task 3: `towns.Read` and the embedded file

**Files:**
- Create: `backend/internal/towns/towns.go` (the `Read` part; task 4 adds `Sync`)
- Create: `backend/internal/towns/towns_test.go`

- [ ] **Step 1: Write the failing test**

```go
// backend/internal/towns/towns_test.go
package towns_test

import (
	"bytes"
	"compress/gzip"
	"context"
	"io/fs"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/arelenglish/harbor_master/backend/internal/towns"
)

// gz compresses s.
func gz(t *testing.T, s string) []byte {
	t.Helper()
	var b bytes.Buffer
	w := gzip.NewWriter(&b)
	if _, err := w.Write([]byte(s)); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

const square = `{"type":"Polygon","coordinates":[[[-70.2,42.0],[-70.1,42.0],[-70.1,42.1],[-70.2,42.1],[-70.2,42.0]]]}`

func feature(geoid, name, state string) string {
	return `{"type":"Feature","properties":{"geoid":"` + geoid + `","name":"` + name + `","state":"` + state + `"},"geometry":` + square + `}`
}

func collection(features ...string) string {
	return `{"type":"FeatureCollection","features":[` + strings.Join(features, ",") + `]}`
}

// The embedded file holds every New England town: six states, about 1,600 towns, the two
// demo towns, in less than 5 MB.
func TestEmbeddedFile(t *testing.T) {
	info, err := fs.Stat(towns.Data, towns.FileName)
	if err != nil {
		t.Fatal(err)
	}
	if info.Size() >= 5_000_000 {
		t.Fatalf("%s is %d bytes; it must stay under 5 MB", towns.FileName, info.Size())
	}
	f, err := towns.Read(towns.Data, towns.FileName)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(f.Towns); n < 1500 || n > 1700 {
		t.Fatalf("%d towns, want about 1,600", n)
	}
	states := map[string]int{}
	byGeoid := map[string]towns.Town{}
	for _, tw := range f.Towns {
		states[tw.State]++
		byGeoid[tw.Geoid] = tw
	}
	if len(states) != 6 {
		t.Fatalf("states %v, want the six New England states", states)
	}
	for geoid, name := range map[string]string{"2500155500": "Provincetown", "2500926150": "Gloucester"} {
		if tw := byGeoid[geoid]; tw.Name != name || tw.State != "MA" {
			t.Fatalf("%s = %+v, want %s, MA", geoid, tw, name)
		}
	}
	if len(f.SHA256) != 64 {
		t.Fatalf("sha256 %q", f.SHA256)
	}
}

// Read refuses a file that is not a clean list of New England towns. Sync reads first, so it
// refuses the same files before it touches a database (nil here).
func TestReadRefusesABadFile(t *testing.T) {
	cases := map[string][]byte{
		"not gzip":          []byte("plain text"),
		"not GeoJSON":       gz(t, "[1, 2"),
		"not a collection":  gz(t, `{"type":"Feature"}`),
		"no towns":          gz(t, collection()),
		"a short geoid":     gz(t, collection(feature("25001", "Provincetown", "MA"))),
		"a state elsewhere": gz(t, collection(feature("3600100000", "Albany", "NY"))),
		"no name":           gz(t, collection(feature("2500155500", " ", "MA"))),
		"a geoid twice":     gz(t, collection(feature("2500155500", "Provincetown", "MA"), feature("2500155500", "Provincetown", "MA"))),
		"no geometry":       gz(t, collection(`{"type":"Feature","properties":{"geoid":"2500155500","name":"Provincetown","state":"MA"},"geometry":null}`)),
	}
	for name, data := range cases {
		fsys := fstest.MapFS{"towns.geojson.gz": {Data: data}}
		if _, err := towns.Read(fsys, "towns.geojson.gz"); err == nil {
			t.Errorf("%s: Read accepted the file", name)
		}
		if _, err := towns.Sync(context.Background(), nil, fsys, "towns.geojson.gz"); err == nil {
			t.Errorf("%s: Sync accepted the file", name)
		}
	}
	if _, err := towns.Read(fstest.MapFS{}, "missing.geojson.gz"); err == nil {
		t.Error("Read accepted a missing file")
	}
	good := fstest.MapFS{"one.geojson.gz": {Data: gz(t, collection(feature("2500155500", "Provincetown", "MA")))}}
	if f, err := towns.Read(good, "one.geojson.gz"); err != nil || len(f.Towns) != 1 || f.Towns[0].Name != "Provincetown" {
		t.Fatalf("Read of one good town: %+v %v", f, err)
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && PATH="$HOME/go/bin:$PATH" go test ./internal/towns/ -run 'TestEmbeddedFile|TestReadRefusesABadFile' -count=1`
Expected: FAIL to build: `no non-test Go files` (or `undefined: towns.Data`).

- [ ] **Step 3: Write `Read` and the embedded file, and a first `Sync` that only reads**

`Sync` must exist for the test to build. Write the whole file now as below; task 4 replaces the body of `Sync` and adds `SyncURL`.

```go
// backend/internal/towns/towns.go

// Package towns holds every New England town (the Census county subdivisions) as platform
// data. scripts/towns/build.sh writes new-england.geojson.gz; the file is committed and
// embedded here. /migrate calls SyncURL after the migrations: an unchanged file does nothing,
// a new file is upserted in one transaction. The import never changes a town's website and
// never deletes a town, so every tenants.town_geoid link stays.
package towns

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
)

// FileName is the name of the embedded data file.
const FileName = "new-england.geojson.gz"

// Data holds the embedded data file.
//
//go:embed new-england.geojson.gz
var Data embed.FS

const (
	maxJSON  = 64 << 20 // the decompressed file is about 6 MB
	maxTowns = 10000    // New England has about 1,600
)

var geoidRe = regexp.MustCompile(`^[0-9]{10}$`)

var newEngland = map[string]bool{"CT": true, "RI": true, "MA": true, "NH": true, "VT": true, "ME": true}

// Town is one town of the data file.
type Town struct {
	Geoid    string
	Name     string
	State    string
	Geometry json.RawMessage // a GeoJSON Polygon or MultiPolygon in WGS 84
}

// File is a decoded data file and the SHA-256 of its bytes (the compressed file).
type File struct {
	SHA256 string
	Towns  []Town
}

// Read decodes and checks a data file. Each feature needs a 10-digit geoid, a name, a New
// England state and a geometry; a geoid may occur only once.
func Read(fsys fs.FS, name string) (File, error) {
	raw, err := fs.ReadFile(fsys, name)
	if err != nil {
		return File{}, fmt.Errorf("towns: read %s: %w", name, err)
	}
	sum := sha256.Sum256(raw)
	zr, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		return File{}, fmt.Errorf("towns: %s is not gzip: %w", name, err)
	}
	defer zr.Close()
	var fc struct {
		Type     string `json:"type"`
		Features []struct {
			Properties struct {
				Geoid string `json:"geoid"`
				Name  string `json:"name"`
				State string `json:"state"`
			} `json:"properties"`
			Geometry json.RawMessage `json:"geometry"`
		} `json:"features"`
	}
	if err := json.NewDecoder(io.LimitReader(zr, maxJSON)).Decode(&fc); err != nil {
		return File{}, fmt.Errorf("towns: %s is not GeoJSON: %w", name, err)
	}
	if fc.Type != "FeatureCollection" || len(fc.Features) == 0 {
		return File{}, fmt.Errorf("towns: %s is not a FeatureCollection with towns", name)
	}
	if len(fc.Features) > maxTowns {
		return File{}, fmt.Errorf("towns: %s has %d features; the limit is %d", name, len(fc.Features), maxTowns)
	}
	out := File{SHA256: hex.EncodeToString(sum[:]), Towns: make([]Town, 0, len(fc.Features))}
	seen := make(map[string]bool, len(fc.Features))
	for i, f := range fc.Features {
		p := f.Properties
		switch {
		case !geoidRe.MatchString(p.Geoid):
			return File{}, fmt.Errorf("towns: %s: feature %d: the geoid %q is not 10 digits", name, i, p.Geoid)
		case strings.TrimSpace(p.Name) == "":
			return File{}, fmt.Errorf("towns: %s: feature %d (%s) has no name", name, i, p.Geoid)
		case !newEngland[p.State]:
			return File{}, fmt.Errorf("towns: %s: feature %d (%s): %q is not a New England state", name, i, p.Geoid, p.State)
		case len(f.Geometry) == 0 || string(f.Geometry) == "null":
			return File{}, fmt.Errorf("towns: %s: feature %d (%s) has no geometry", name, i, p.Geoid)
		case seen[p.Geoid]:
			return File{}, fmt.Errorf("towns: %s: the geoid %s occurs twice", name, p.Geoid)
		}
		seen[p.Geoid] = true
		out.Towns = append(out.Towns, Town{Geoid: p.Geoid, Name: p.Name, State: p.State, Geometry: f.Geometry})
	}
	return out, nil
}

// Beginner starts a transaction: *pgx.Conn and *pgxpool.Pool both do.
type Beginner interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

// Result says what Sync did.
type Result struct {
	Changed bool   // true when Sync imported the file; false when the file was imported before
	Towns   int    // the number of towns in the file
	SHA256  string // the SHA-256 of the file
}

// Sync imports a data file. Task 4 adds the database part.
func Sync(ctx context.Context, db Beginner, fsys fs.FS, name string) (Result, error) {
	f, err := Read(fsys, name)
	if err != nil {
		return Result{}, err
	}
	return Result{Towns: len(f.Towns), SHA256: f.SHA256}, nil
}
```

- [ ] **Step 4: Run the tests**

Run: `cd backend && PATH="$HOME/go/bin:$PATH" go test ./internal/towns/ -run 'TestEmbeddedFile|TestReadRefusesABadFile' -count=1 && gofmt -l ./internal/towns && go vet ./internal/towns`
Expected: `ok  	github.com/arelenglish/harbor_master/backend/internal/towns`; `gofmt` and `vet` print nothing.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/towns/towns.go backend/internal/towns/towns_test.go
git commit -m "$(cat <<'EOF'
feat(towns): read and check the embedded towns file

towns.Read decodes the gzip GeoJSON and refuses a feature without a
10-digit geoid, a name, a New England state or a geometry, and a geoid
that occurs twice.

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

### Task 4: `towns.Sync` and `SyncURL` (the database part)

**Files:**
- Create: `backend/queries/towns.sql`
- Regenerate: `backend/internal/db/gen/towns.sql.go`
- Modify: `backend/internal/towns/towns.go` (replace `Sync`, add `SyncURL`)
- Create: `backend/internal/towns/sync_test.go`

- [ ] **Step 1: Write the failing test**

```go
// backend/internal/towns/sync_test.go
package towns_test

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"os"
	"testing"
	"testing/fstest"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/internal/towns"
)

const fixture = "three-towns.geojson.gz" // Provincetown, Truro and Wellfleet (testdata)

// The harbor of Provincetown: open water, inside the town's Census polygon.
const ptownHarbor = `ST_SetSRID(ST_MakePoint(-70.175, 42.035), 4326)`

// migrated returns a pool on a new, migrated database with no towns, and its URL.
func migrated(t *testing.T) (*pgxpool.Pool, string) {
	t.Helper()
	dsn := testutil.RequirePostgis(t)
	if err := db.RunMigrations(dsn); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	pool, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool, dsn
}

func TestSyncImportsANewFile(t *testing.T) {
	ctx := context.Background()
	pool, _ := migrated(t)
	res, err := towns.Sync(ctx, pool, os.DirFS("testdata"), fixture)
	if err != nil {
		t.Fatal(err)
	}
	if !res.Changed || res.Towns != 3 || len(res.SHA256) != 64 {
		t.Fatalf("result %+v", res)
	}
	var names string
	var simplified bool
	if err := pool.QueryRow(ctx, `SELECT string_agg(name, ',' ORDER BY name),
		bool_and(ST_Equals(display_geom, ST_Multi(ST_SimplifyPreserveTopology(geom, 0.001)))) FROM towns`).
		Scan(&names, &simplified); err != nil {
		t.Fatal(err)
	}
	if names != "Provincetown,Truro,Wellfleet" || !simplified {
		t.Fatalf("towns %q; display_geom is the simplified geom: %v", names, simplified)
	}
	var stored string
	if err := pool.QueryRow(ctx, `SELECT sha256 FROM towns_import`).Scan(&stored); err != nil || stored != res.SHA256 {
		t.Fatalf("stored hash %q (%v), want %q", stored, err, res.SHA256)
	}
	// The Census polygon is not clipped at the shore: Provincetown covers its harbor.
	var water bool
	if err := pool.QueryRow(ctx, `SELECT ST_Contains(geom, `+ptownHarbor+`) FROM towns WHERE geoid = '2500155500'`).
		Scan(&water); err != nil || !water {
		t.Fatalf("Provincetown must cover its harbor water (%v)", err)
	}
}

func TestSyncSkipsTheSameFile(t *testing.T) {
	ctx := context.Background()
	pool, _ := migrated(t)
	if _, err := towns.Sync(ctx, pool, os.DirFS("testdata"), fixture); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE towns SET updated_at = '2026-01-01'`); err != nil {
		t.Fatal(err)
	}
	res, err := towns.Sync(ctx, pool, os.DirFS("testdata"), fixture)
	if err != nil || res.Changed {
		t.Fatalf("second Sync: %+v %v; want no change", res, err)
	}
	var touched int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM towns WHERE updated_at <> '2026-01-01'`).Scan(&touched); err != nil || touched != 0 {
		t.Fatalf("%d towns changed (%v); an unchanged file must change nothing", touched, err)
	}
}

// renamed is the fixture with one town's name changed: a new file, with a new hash.
func renamed(t *testing.T, from, to string) fstest.MapFS {
	t.Helper()
	raw, err := os.ReadFile("testdata/" + fixture)
	if err != nil {
		t.Fatal(err)
	}
	zr, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	var fc map[string]any
	if err := json.Unmarshal(plain, &fc); err != nil {
		t.Fatal(err)
	}
	for _, f := range fc["features"].([]any) {
		p := f.(map[string]any)["properties"].(map[string]any)
		if p["name"] == from {
			p["name"] = to
		}
	}
	out, err := json.Marshal(fc)
	if err != nil {
		t.Fatal(err)
	}
	return fstest.MapFS{"changed.geojson.gz": {Data: gz(t, string(out))}}
}

// A new file updates the towns and keeps every website and every municipality's link.
func TestSyncKeepsWebsitesAndLinks(t *testing.T) {
	ctx := context.Background()
	pool, _ := migrated(t)
	first, err := towns.Sync(ctx, pool, os.DirFS("testdata"), fixture)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE towns SET website = 'https://www.provincetown-ma.gov' WHERE geoid = '2500155500'`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO tenants (slug, name, town_geoid) VALUES ('provincetown', 'Provincetown Harbor', '2500155500')`); err != nil {
		t.Fatal(err)
	}

	res, err := towns.Sync(ctx, pool, renamed(t, "Truro", "Truro Town"), "changed.geojson.gz")
	if err != nil || !res.Changed || res.SHA256 == first.SHA256 {
		t.Fatalf("Sync of a new file: %+v %v", res, err)
	}
	var truro, website, link string
	if err := pool.QueryRow(ctx, `SELECT
		(SELECT name FROM towns WHERE geoid = '2500170605'),
		(SELECT website FROM towns WHERE geoid = '2500155500'),
		(SELECT town_geoid FROM tenants WHERE slug = 'provincetown')`).Scan(&truro, &website, &link); err != nil {
		t.Fatal(err)
	}
	if truro != "Truro Town" || website != "https://www.provincetown-ma.gov" || link != "2500155500" {
		t.Fatalf("truro %q, website %q, link %q", truro, website, link)
	}
}

// SyncURL imports the embedded file once: every New England town, coastal towns with water.
func TestSyncURLImportsTheEmbeddedFile(t *testing.T) {
	ctx := context.Background()
	pool, dsn := migrated(t)
	res, err := towns.SyncURL(ctx, dsn)
	if err != nil || !res.Changed || res.Towns < 1500 {
		t.Fatalf("SyncURL: %+v %v", res, err)
	}
	var n int
	var ptown, gloucester bool
	if err := pool.QueryRow(ctx, `SELECT count(*),
		bool_or(geoid = '2500155500' AND ST_Contains(geom, `+ptownHarbor+`)),
		bool_or(geoid = '2500926150' AND ST_Contains(geom, ST_SetSRID(ST_MakePoint(-70.67, 42.59), 4326)))
		FROM towns`).Scan(&n, &ptown, &gloucester); err != nil {
		t.Fatal(err)
	}
	if n != res.Towns || !ptown || !gloucester {
		t.Fatalf("%d towns (want %d); Provincetown harbor %v; Gloucester harbor %v", n, res.Towns, ptown, gloucester)
	}
	again, err := towns.SyncURL(ctx, dsn)
	if err != nil || again.Changed {
		t.Fatalf("second SyncURL: %+v %v; want no change", again, err)
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/towns/ -run 'TestSync' -count=1`
Expected: FAIL to build: `undefined: towns.SyncURL`.

- [ ] **Step 3: Write the import queries**

```sql
-- backend/queries/towns.sql
-- The New England towns (internal/towns): platform data, no row-level security. Run on the
-- plain pool (store.Queries) or in the import transaction. Geometry never crosses the sqlc
-- boundary as a Go type: writes take GeoJSON text, reads give GeoJSON text.

-- name: GetTownsImportHash :one
SELECT sha256 FROM towns_import WHERE id;

-- name: SetTownsImportHash :exec
INSERT INTO towns_import (id, sha256, town_count, imported_at)
VALUES (true, sqlc.arg(sha256), sqlc.arg(town_count), now())
ON CONFLICT (id) DO UPDATE SET
  sha256 = EXCLUDED.sha256, town_count = EXCLUDED.town_count, imported_at = now();

-- name: UpsertTowns :exec
-- One batch of the import. The four arrays have one entry per town, in the same order.
-- sqlc does not know unnest() with several arrays, so the subquery zips four unnest() calls.
-- The upsert never changes website.
INSERT INTO towns (geoid, name, state, geom, display_geom)
SELECT u.geoid, u.name, u.state, g.geom, ST_Multi(ST_SimplifyPreserveTopology(g.geom, 0.001))
FROM (
  SELECT unnest(sqlc.arg(geoids)::text[]) AS geoid,
         unnest(sqlc.arg(names)::text[]) AS name,
         unnest(sqlc.arg(states)::text[]) AS state,
         unnest(sqlc.arg(geoms)::text[]) AS geom_json
) AS u
CROSS JOIN LATERAL (
  SELECT ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(u.geom_json), 4326)), 3)) AS geom
) AS g
ON CONFLICT (geoid) DO UPDATE SET
  name = EXCLUDED.name, state = EXCLUDED.state, geom = EXCLUDED.geom,
  display_geom = EXCLUDED.display_geom, updated_at = now();
```

Run: `cd backend && PATH="$HOME/go/bin:$PATH" sqlc generate && grep -n 'type UpsertTownsParams' -A5 internal/db/gen/towns.sql.go`
Expected:
```
type UpsertTownsParams struct {
	Geoids []string `json:"geoids"`
	Names  []string `json:"names"`
	States []string `json:"states"`
	Geoms  []string `json:"geoms"`
}
```

- [ ] **Step 4: Write `Sync` and `SyncURL`**

In `backend/internal/towns/towns.go`, add `"errors"` and `"github.com/arelenglish/harbor_master/backend/internal/db/gen"` to the imports, add the constant below `maxTowns`, and replace the whole `Sync` function (from `// Sync imports a data file. Task 4 adds the database part.` to its closing brace) with:

```go
// batchSize is the number of towns in one upsert statement (about 1 MB of GeoJSON).
const batchSize = 200

// Sync imports a data file into the towns table, in one transaction. When the file's
// SHA-256 equals the last import (towns_import), it changes nothing. Otherwise it upserts
// every town by geoid (name, state, geom, display_geom) and stores the new hash. It never
// changes a website and never deletes a town.
func Sync(ctx context.Context, db Beginner, fsys fs.FS, name string) (Result, error) {
	f, err := Read(fsys, name)
	if err != nil {
		return Result{}, err
	}
	res := Result{Towns: len(f.Towns), SHA256: f.SHA256}
	err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		q := gen.New(tx)
		last, err := q.GetTownsImportHash(ctx)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("read the last import: %w", err)
		}
		if last == f.SHA256 {
			return nil
		}
		for start := 0; start < len(f.Towns); start += batchSize {
			batch := f.Towns[start:min(start+batchSize, len(f.Towns))]
			p := gen.UpsertTownsParams{
				Geoids: make([]string, 0, len(batch)),
				Names:  make([]string, 0, len(batch)),
				States: make([]string, 0, len(batch)),
				Geoms:  make([]string, 0, len(batch)),
			}
			for _, t := range batch {
				p.Geoids = append(p.Geoids, t.Geoid)
				p.Names = append(p.Names, t.Name)
				p.States = append(p.States, t.State)
				p.Geoms = append(p.Geoms, string(t.Geometry))
			}
			if err := q.UpsertTowns(ctx, p); err != nil {
				return fmt.Errorf("upsert towns %d to %d: %w", start+1, start+len(batch), err)
			}
		}
		res.Changed = true
		return q.SetTownsImportHash(ctx, gen.SetTownsImportHashParams{
			Sha256:    f.SHA256,
			TownCount: int32(len(f.Towns)), // #nosec G115 -- Read refuses more than maxTowns (10000) towns
		})
	})
	if err != nil {
		return Result{}, fmt.Errorf("towns: import %s: %w", name, err)
	}
	return res, nil
}

// SyncURL connects to databaseURL (the owner, as /migrate does) and imports the embedded file.
func SyncURL(ctx context.Context, databaseURL string) (Result, error) {
	conn, err := pgx.Connect(ctx, databaseURL)
	if err != nil {
		return Result{}, fmt.Errorf("towns: connect: %w", err)
	}
	defer conn.Close(ctx)
	return Sync(ctx, conn, Data, FileName)
}
```

- [ ] **Step 5: Run the tests**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/towns/ -count=1 && gofmt -l ./internal/towns && go vet ./internal/towns`
Expected: `ok  	github.com/arelenglish/harbor_master/backend/internal/towns` (the full import takes a few seconds); `gofmt` and `vet` print nothing.

- [ ] **Step 6: Commit**

```bash
git add backend/queries/towns.sql backend/internal/db/gen/towns.sql.go \
  backend/internal/towns/towns.go backend/internal/towns/sync_test.go
git commit -m "$(cat <<'EOF'
feat(towns): import the towns file when it changes

towns.Sync compares the file's SHA-256 with towns_import and, when
they differ, upserts every town in batches of 200 in one transaction.
It computes display_geom and never changes a website or a link.
SyncURL imports the embedded file for /migrate.

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

### Task 5: `/migrate` imports the towns; the demo seed links its municipalities

**Files:**
- Modify: `backend/cmd/migrate/main.go` (between the password rotation block and the `previewdb.Seed` call)
- Modify: `backend/seed/seed.sql` (after line 5, the end of the `INSERT INTO tenants` statement)
- Modify: `backend/internal/previewdb/seed_integration_test.go` (add one test and two imports)

- [ ] **Step 1: Write the failing test**

Add `"os"` to the imports of `backend/internal/previewdb/seed_integration_test.go`, and `"github.com/arelenglish/harbor_master/backend/internal/towns"` to the module imports. Add at the end of the file:

```go
// TestSeedLinksTheDemoTowns: /migrate imports the towns before the seed, and the seed links
// each demo municipality to its town when that town is in the database. The three-town
// fixture has Provincetown and not Gloucester, so Gloucester stays unlinked.
func TestSeedLinksTheDemoTowns(t *testing.T) {
	ctx := context.Background()
	target := testutil.RequirePostgis(t)
	if err := db.RunMigrations(target); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	pool, err := pgxpool.New(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := towns.Sync(ctx, pool, os.DirFS("../towns/testdata"), "three-towns.geojson.gz"); err != nil {
		t.Fatalf("import the towns: %v", err)
	}
	if _, err := previewdb.Seed(ctx, previewdb.Config{TargetURL: target, EnvironmentName: "harbor-master-pr-7"}); err != nil {
		t.Fatalf("Seed: %v", err)
	}
	var links string
	if err := pool.QueryRow(ctx, `SELECT string_agg(slug || '=' || COALESCE(town_geoid, ''), ',' ORDER BY slug) FROM tenants`).Scan(&links); err != nil {
		t.Fatal(err)
	}
	if links != "gloucester=,provincetown=2500155500" {
		t.Fatalf("links %q, want gloucester unlinked and provincetown=2500155500", links)
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/previewdb/ -run TestSeedLinksTheDemoTowns -count=1`
Expected: FAIL with `links "gloucester=,provincetown=", want gloucester unlinked and provincetown=2500155500`.

- [ ] **Step 3: Link the demo municipalities in the seed**

In `backend/seed/seed.sql`, after the statement that ends with `ON CONFLICT (slug) DO NOTHING;` (line 5), add:

```sql

-- Link the demo municipalities to their Census towns (internal/towns). /migrate imports the
-- towns before the preview seed. A database without the towns (for example `make seed` on a
-- database where /migrate never ran) keeps the link empty: the foreign key needs the town.
UPDATE tenants t SET town_geoid = v.geoid
FROM (VALUES ('provincetown', '2500155500'), ('gloucester', '2500926150')) AS v (slug, geoid)
WHERE t.slug = v.slug
  AND t.town_geoid IS NULL
  AND EXISTS (SELECT 1 FROM towns WHERE towns.geoid = v.geoid);
```

- [ ] **Step 4: Import the towns in `/migrate`**

In `backend/cmd/migrate/main.go`, add the import `"github.com/arelenglish/harbor_master/backend/internal/towns"`. Then, after the closing brace of the `if pw := os.Getenv("HARBOR_APP_DB_PASSWORD"); pw != "" { ... }` block and before the comment `// A Railway PR environment starts with an empty database.`, add:

```go
	// Every New England town (internal/towns). The import runs only when the embedded file
	// changed since the last deploy. It runs before the preview seed, which links the demo
	// municipalities to their towns. A failed import stops the deploy.
	tr, err := towns.SyncURL(ctx, url)
	if err != nil {
		log.Fatalf("towns import failed, the deploy stops: %v", err)
	}
	if tr.Changed {
		log.Printf("towns: imported %d towns (sha256 %s)", tr.Towns, tr.SHA256[:12])
	} else {
		log.Printf("towns: the data file did not change (%d towns); nothing to import", tr.Towns)
	}
```

- [ ] **Step 5: Run the tests**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/previewdb/ -count=1 && go build -o /dev/null ./cmd/migrate && go vet ./cmd/migrate`
Expected: `ok  	github.com/arelenglish/harbor_master/backend/internal/previewdb` (the existing `TestSeedLoadsTheDemoDataOnce` also passes: with no towns, the seed leaves the links empty). `go build` and `go vet` print nothing.

- [ ] **Step 6: Commit**

```bash
git add backend/cmd/migrate/main.go backend/seed/seed.sql backend/internal/previewdb/seed_integration_test.go
git commit -m "$(cat <<'EOF'
feat(towns): import the towns in /migrate and link the demo towns

/migrate calls towns.SyncURL after the migrations and before the
preview seed. The seed links provincetown and gloucester to their
Census towns when the towns are in the database.

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

## Phase 4 — the API

### Task 6: `GET /towns` (public GeoJSON, cached, gzip)

**Files:**
- Modify: `openapi/openapi.yaml` (a path after `/auth/known-municipalities`; a schema after `UpdateMunicipalityRequest`)
- Modify: `backend/oapi-codegen.yaml` (`exclude-operation-ids`)
- Modify: `backend/queries/towns.sql` (append)
- Create: `backend/internal/api/towns_handlers.go`
- Create: `backend/internal/api/towns_cache_internal_test.go`
- Create: `backend/internal/api/towns_e2e_test.go`
- Modify: `backend/internal/api/server.go` (the `Server` struct, after the `tileCache` field; `NewServer`)
- Modify: `backend/internal/api/router.go` (after `r.Get("/auth/known-municipalities", si.ListKnownMunicipalities)`)
- Regenerate: `backend/internal/api/gen.go`, `backend/internal/db/gen/towns.sql.go`, `packages/core/src/generated/schema.ts`

- [ ] **Step 1: Write the failing tests**

```go
// backend/internal/api/towns_cache_internal_test.go
package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"net/http/httptest"
	"testing"
	"time"
)

func TestTownsCacheBuildsAtMostOncePerMinute(t *testing.T) {
	ctx := context.Background()
	c := newTownsCache(time.Minute)
	now := time.Date(2026, 11, 6, 12, 0, 0, 0, time.UTC)
	c.now = func() time.Time { return now }
	builds := 0
	build := func(context.Context) (string, error) {
		builds++
		return `{"type":"FeatureCollection","features":[]}`, nil
	}

	body, gz, err := c.get(ctx, build)
	if err != nil || builds != 1 {
		t.Fatalf("first get: builds=%d err=%v", builds, err)
	}
	zr, err := gzip.NewReader(bytes.NewReader(gz))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(zr)
	if err != nil || !bytes.Equal(plain, body) {
		t.Fatalf("the gzip copy is %q (%v), want %q", plain, err, body)
	}

	now = now.Add(59 * time.Second)
	if _, _, err := c.get(ctx, build); err != nil || builds != 1 {
		t.Fatalf("within the minute: builds=%d err=%v", builds, err)
	}
	now = now.Add(2 * time.Second)
	if _, _, err := c.get(ctx, build); err != nil || builds != 2 {
		t.Fatalf("after the minute: builds=%d err=%v", builds, err)
	}
	c.clear()
	if _, _, err := c.get(ctx, build); err != nil || builds != 3 {
		t.Fatalf("after clear: builds=%d err=%v", builds, err)
	}

	// A failed build is not kept: the next request tries again.
	c.clear()
	down := errors.New("database down")
	if _, _, err := c.get(ctx, func(context.Context) (string, error) { return "", down }); !errors.Is(err, down) {
		t.Fatalf("failed build: %v", err)
	}
	if _, _, err := c.get(ctx, build); err != nil || builds != 4 {
		t.Fatalf("after a failed build: builds=%d err=%v", builds, err)
	}
}

func TestAcceptsGzip(t *testing.T) {
	for enc, want := range map[string]bool{
		"gzip, deflate, br":    true,
		"br;q=1.0, gzip;q=0.8": true,
		"identity":             false,
		"":                     false,
		"x-gzip":               false,
	} {
		r := httptest.NewRequest("GET", "/api/v1/towns", nil)
		r.Header.Set("Accept-Encoding", enc)
		if got := acceptsGzip(r); got != want {
			t.Errorf("%q: %v, want %v", enc, got, want)
		}
	}
}
```

```go
// backend/internal/api/towns_e2e_test.go
package api_test

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/towns"
)

// importTowns loads the three-town fixture of internal/towns (Provincetown, Truro and
// Wellfleet) and returns a superuser pool for checks.
func importTowns(t *testing.T, e *env) *pgxpool.Pool {
	t.Helper()
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := towns.Sync(ctx, pool, os.DirFS("../towns/testdata"), "three-towns.geojson.gz"); err != nil {
		t.Fatalf("import the towns: %v", err)
	}
	return pool
}

type townsBody struct {
	Type     string `json:"type"`
	Features []struct {
		ID       string `json:"id"`
		Geometry struct {
			Type string `json:"type"`
		} `json:"geometry"`
		Properties map[string]any `json:"properties"`
	} `json:"features"`
}

// props returns the properties of one town, by geoid.
func (b townsBody) props(t *testing.T, geoid string) map[string]any {
	t.Helper()
	for _, f := range b.Features {
		if f.ID == geoid {
			return f.Properties
		}
	}
	t.Fatalf("town %s is missing", geoid)
	return nil
}

// GET /towns answers at the root and in a town: GeoJSON, gzip when the client accepts it,
// and a five-minute browser cache. A town that no municipality links has no slug.
func TestTownsGeoJSON(t *testing.T) {
	e := setupAPI(t)
	importTowns(t, e)
	for _, town := range []string{"", "ptown"} {
		r := e.client(t, town).get("/api/v1/towns")
		if r.StatusCode != 200 {
			t.Fatalf("%q: GET /towns = %d", town, r.StatusCode)
		}
		if got := r.Header.Get("Cache-Control"); got != "public, max-age=300" {
			t.Fatalf("%q: Cache-Control = %q", town, got)
		}
		if !r.Uncompressed {
			t.Fatalf("%q: the client accepts gzip, so the body must be gzip", town)
		}
		var b townsBody
		decode(t, r, &b)
		if b.Type != "FeatureCollection" || len(b.Features) != 3 {
			t.Fatalf("%q: %s with %d features", town, b.Type, len(b.Features))
		}
		for _, f := range b.Features {
			if f.Geometry.Type != "MultiPolygon" {
				t.Fatalf("%s: geometry %s", f.ID, f.Geometry.Type)
			}
		}
		p := b.props(t, "2500155500")
		if p["name"] != "Provincetown" || p["state"] != "MA" || p["geoid"] != "2500155500" {
			t.Fatalf("Provincetown: %v", p)
		}
		if _, linked := p["slug"]; linked {
			t.Fatalf("an unlinked town has a slug: %v", p)
		}
	}

	// A client that does not accept gzip gets plain JSON.
	c := e.client(t, "")
	c.header("Accept-Encoding", "identity")
	r := c.get("/api/v1/towns")
	if r.StatusCode != 200 || r.Header.Get("Content-Encoding") != "" {
		t.Fatalf("identity: %d, Content-Encoding %q", r.StatusCode, r.Header.Get("Content-Encoding"))
	}
	var b townsBody
	decode(t, r, &b)
	if len(b.Features) != 3 {
		t.Fatalf("identity: %d features", len(b.Features))
	}
}
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/api/ -run 'TestTownsCache|TestAcceptsGzip|TestTownsGeoJSON' -count=1`
Expected: FAIL to build: `undefined: newTownsCache`.

- [ ] **Step 3: Add the contract**

In `openapi/openapi.yaml`, after the `/auth/known-municipalities:` block (its last line is the `"200": { description: municipalities, ... KnownMunicipality ... }` line), add:

```yaml
  /towns:
    get:
      operationId: listTowns
      summary: Every New England town as GeoJSON, for the map of the region (public; the root and any town)
      description: >
        A FeatureCollection of the simplified boundary (display_geom) of every town, from the
        Census county subdivisions (internal/towns). Each feature's id is the geoid. Its
        properties are geoid, name and state, and website when the town has one. A town that a
        municipality links also has slug, municipality (the municipality's name) and color
        (its brand color). The server keeps the body in memory for one minute and sends
        Cache-Control public, max-age=300. Hand-mounted (handleTowns; excluded from the
        generated Go server), so it can send the cached bytes gzip-compressed.
      responses:
        "200": { description: towns, content: { application/json: { schema: { $ref: "#/components/schemas/TownCollection" } } } }
```

After the `UpdateMunicipalityRequest:` schema (its last line is `logoUrl: { type: string }`), add:

```yaml
    TownCollection:
      type: object
      additionalProperties: true
      description: "A GeoJSON FeatureCollection of towns. Feature id = geoid; properties: geoid, name, state, website?, slug?, municipality?, color?"
```

In `backend/oapi-codegen.yaml`, change the last line to:

```yaml
  exclude-operation-ids: [uploadAdminCustomerDocument, stageVesselPhotoDraft, stageAdminVesselPhotoDraft, listTowns]
```

- [ ] **Step 4: Add the query**

Append to `backend/queries/towns.sql`:

```sql

-- name: TownsFeatureCollection :one
-- The body of GET /towns, built in one statement. json_strip_nulls drops website, slug,
-- municipality and color when they are empty. 5 decimals is about 1 m.
SELECT json_build_object(
  'type', 'FeatureCollection',
  'features', COALESCE(json_agg(json_build_object(
    'type', 'Feature',
    'id', t.geoid,
    'geometry', ST_AsGeoJSON(t.display_geom, 5)::json,
    'properties', json_strip_nulls(json_build_object(
      'geoid', t.geoid, 'name', t.name, 'state', t.state, 'website', t.website,
      'slug', m.slug, 'municipality', m.name, 'color', m.primary_color))
  ) ORDER BY t.geoid), '[]'::json)
)::text AS body
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid;
```

Run: `PATH="$HOME/go/bin:$PATH" make generate && grep -n 'func (q \*Queries) TownsFeatureCollection' backend/internal/db/gen/towns.sql.go && grep -c 'ListTowns' backend/internal/api/gen.go; grep -n '"/towns"' packages/core/src/generated/schema.ts`
Expected: the `TownsFeatureCollection(ctx context.Context) (string, error)` line; `0` (the Go server has no `ListTowns`); one `"/towns": {` line in the TypeScript schema.

- [ ] **Step 5: Write the handler and the cache**

```go
// backend/internal/api/towns_handlers.go
package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5/middleware"
)

// GET /towns: every New England town as GeoJSON, for the map of the region. The body is the
// same for every visitor. It changes only at a deploy (internal/towns) or when the console
// links a town, so the server builds it at most once a minute and keeps a gzip copy. The
// body is about 1 MB of JSON.

// townsCache holds the last body of GET /towns and its gzip copy.
type townsCache struct {
	mu   sync.Mutex
	ttl  time.Duration
	now  func() time.Time
	at   time.Time
	body []byte
	gz   []byte
}

func newTownsCache(ttl time.Duration) *townsCache {
	return &townsCache{ttl: ttl, now: time.Now}
}

// get returns the body and its gzip copy. It calls build when the cache is empty or older
// than ttl, and it does not keep a failed build. The lock makes concurrent requests wait for
// one build instead of each running the query.
func (c *townsCache) get(ctx context.Context, build func(context.Context) (string, error)) ([]byte, []byte, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.body != nil && c.now().Sub(c.at) < c.ttl {
		return c.body, c.gz, nil
	}
	s, err := build(ctx)
	if err != nil {
		return nil, nil, err
	}
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err != nil {
		return nil, nil, err
	}
	if _, err := zw.Write([]byte(s)); err != nil {
		return nil, nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, nil, err
	}
	c.body, c.gz, c.at = []byte(s), buf.Bytes(), c.now()
	return c.body, c.gz, nil
}

// clear drops the cached body, so the next request reads the towns again.
func (c *townsCache) clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.body, c.gz = nil, nil
}

// acceptsGzip reports whether the request's Accept-Encoding names gzip.
func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		if name, _, _ := strings.Cut(part, ";"); strings.TrimSpace(name) == "gzip" {
			return true
		}
	}
	return false
}

// handleTowns serves GET /towns. Public, at the root and in any town: the body does not
// depend on the town. Hand-mounted, because the generated strict server cannot send the
// cached bytes and their gzip copy.
func (s *Server) handleTowns(w http.ResponseWriter, r *http.Request) {
	body, gz, err := s.townsCache.get(r.Context(), s.store.Queries().TownsFeatureCollection)
	if err != nil {
		log.Printf("api: req=%s towns: %v", middleware.GetReqID(r.Context()), err)
		writeAPIError(w, http.StatusInternalServerError,
			"Something went wrong on our end. The harbormaster's team has been notified.")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "application/json")
	h.Set("Cache-Control", "public, max-age=300")
	h.Add("Vary", "Accept-Encoding")
	out := body
	if acceptsGzip(r) {
		h.Set("Content-Encoding", "gzip")
		out = gz
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(out)
}
```

In `backend/internal/api/server.go`, add this field to the `Server` struct after the `tileCache *tileCache` line:

```go
	// townsCache keeps the body of GET /towns for one minute (towns_handlers.go).
	townsCache *townsCache
```

In `NewServer`, change `tileCache: newTileCache(128 << 20),` to `tileCache: newTileCache(128 << 20), townsCache: newTownsCache(time.Minute),`.

In `backend/internal/api/router.go`, after the line `r.Get("/auth/known-municipalities", si.ListKnownMunicipalities)`, add:

```go

		// Every New England town as GeoJSON, for the map of the region (public; the root and
		// any town). Hand-mounted: a cached, precompressed body (towns_handlers.go).
		r.Get("/towns", server.handleTowns)
```

- [ ] **Step 6: Run the tests**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/api/ -run 'TestTownsCache|TestAcceptsGzip|TestTownsGeoJSON' -count=1 && gofmt -l ./internal/api && go vet ./internal/api`
Expected: `ok  	github.com/arelenglish/harbor_master/backend/internal/api`; `gofmt` and `vet` print nothing.

- [ ] **Step 7: Commit**

```bash
git add openapi/openapi.yaml backend/oapi-codegen.yaml backend/queries/towns.sql \
  backend/internal/db/gen/towns.sql.go backend/internal/api/gen.go packages/core/src/generated/schema.ts \
  backend/internal/api/towns_handlers.go backend/internal/api/towns_cache_internal_test.go \
  backend/internal/api/towns_e2e_test.go backend/internal/api/server.go backend/internal/api/router.go
git commit -m "$(cat <<'EOF'
feat(towns): serve every town as GeoJSON at GET /api/v1/towns

The body is one FeatureCollection built in SQL. The server keeps it
and a gzip copy for one minute and sends Cache-Control public,
max-age=300. A town that a municipality links carries its slug, name
and brand color.

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

### Task 7: the platform service — search, read and link a town

**Files:**
- Modify: `backend/queries/towns.sql` (append)
- Regenerate: `backend/internal/db/gen/towns.sql.go`
- Create: `backend/internal/platform/towns.go`
- Create: `backend/internal/platform/towns_test.go`
- Modify: `backend/internal/platform/service.go` (`municipalitySentence`, at the end of the file)

- [ ] **Step 1: Write the failing test**

The checks that need no database. Task 8 tests the database path end to end.

```go
// backend/internal/platform/towns_test.go
package platform_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/platform"
)

// SetTown refuses a website that is not an http or https address, and a geoid that is not 10
// digits, before any database work. The service needs no store.
func TestSetTownRefusesBadInput(t *testing.T) {
	ctx := context.Background()
	svc := platform.NewService(nil, nil, nil, nil)
	geoid := "2500155500"
	for _, w := range []string{"ftp://provincetown.org", "www.provincetown-ma.gov", "https://", "https://x.org/" + strings.Repeat("a", 300)} {
		if _, err := svc.SetTown(ctx, platform.Actor{}, uuid.New(), platform.TownParams{TownGeoid: &geoid, Website: &w}); !errors.Is(err, platform.ErrInvalidWebsite) {
			t.Fatalf("website %q: err=%v, want ErrInvalidWebsite", w, err)
		}
	}
	for _, g := range []string{"25001", "250015550x", "25001555001"} {
		if _, err := svc.SetTown(ctx, platform.Actor{}, uuid.New(), platform.TownParams{TownGeoid: &g}); !errors.Is(err, platform.ErrTownNotFound) {
			t.Fatalf("geoid %q: err=%v, want ErrTownNotFound", g, err)
		}
	}
}

// SearchTowns needs 2 characters after it removes commas and spaces.
func TestSearchTownsNeedsTwoCharacters(t *testing.T) {
	svc := platform.NewService(nil, nil, nil, nil)
	for _, q := range []string{"", " ", "p", " ,p, "} {
		if _, err := svc.SearchTowns(context.Background(), q); !errors.Is(err, platform.ErrShortQuery) {
			t.Fatalf("query %q: err=%v, want ErrShortQuery", q, err)
		}
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && PATH="$HOME/go/bin:$PATH" go test ./internal/platform/ -run 'TestSetTownRefusesBadInput|TestSearchTownsNeedsTwoCharacters' -count=1`
Expected: FAIL to build: `undefined: platform.TownParams`.

- [ ] **Step 3: Add the queries**

Append to `backend/queries/towns.sql`:

```sql

-- name: SearchTowns :many
-- The console's town search. pattern is the query with LIKE's \ % _ escaped.
SELECT t.geoid, t.name, t.state, t.website, m.slug AS municipality_slug
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
WHERE (t.name || ' ' || t.state) ILIKE '%' || sqlc.arg(pattern)::text || '%'
ORDER BY t.name, t.state
LIMIT 20;

-- name: GetTown :one
SELECT t.geoid, t.name, t.state, t.website, m.slug AS municipality_slug
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
WHERE t.geoid = $1;

-- name: SetTenantTown :exec
UPDATE tenants SET town_geoid = sqlc.narg(town_geoid) WHERE id = $1;

-- name: SetTownWebsite :exec
UPDATE towns SET website = sqlc.narg(website), updated_at = now() WHERE geoid = $1;
```

Run: `cd backend && PATH="$HOME/go/bin:$PATH" sqlc generate && grep -n 'func (q \*Queries) SearchTowns\|func (q \*Queries) GetTown(\|MunicipalitySlug' internal/db/gen/towns.sql.go`
Expected: `SearchTowns(ctx context.Context, pattern string) ([]SearchTownsRow, error)`, `GetTown(ctx context.Context, geoid string) (GetTownRow, error)`, and two `MunicipalitySlug *string` fields.

- [ ] **Step 4: Write the service**

```go
// backend/internal/platform/towns.go
package platform

import (
	"context"
	"errors"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/pgerr"
)

// The console links a municipality to its town on the map of New England. The towns are
// platform data (internal/towns), like tenants: plain pool, no WithTenantTx.

var (
	ErrTownNotFound   = errors.New("no town has that id")
	ErrTownTaken      = errors.New("another municipality is linked to that town")
	ErrInvalidWebsite = errors.New("the website is not an http or https address")
	ErrShortQuery     = errors.New("the search needs at least 2 characters")
)

var geoidRe = regexp.MustCompile(`^[0-9]{10}$`)

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// SearchTowns finds at most 20 towns whose "name state" contains the query, for example
// "provincetown" or "Provincetown, MA". Commas and repeated spaces do not count.
func (s *Service) SearchTowns(ctx context.Context, query string) ([]gen.SearchTownsRow, error) {
	q := strings.Join(strings.Fields(strings.ReplaceAll(query, ",", " ")), " ")
	if utf8.RuneCountInString(q) < 2 {
		return nil, ErrShortQuery
	}
	if r := []rune(q); len(r) > 100 {
		q = string(r[:100])
	}
	return s.store.Queries().SearchTowns(ctx, likeEscaper.Replace(q))
}

// Town returns one town and the slug of the municipality that links it, if one does.
func (s *Service) Town(ctx context.Context, geoid string) (gen.GetTownRow, error) {
	t, err := s.store.Queries().GetTown(ctx, geoid)
	if errors.Is(err, pgx.ErrNoRows) {
		return gen.GetTownRow{}, ErrTownNotFound
	}
	return t, err
}

// TownParams is a change to a municipality's town.
type TownParams struct {
	// TownGeoid is the Census id of the town. Nil or empty removes the link.
	TownGeoid *string
	// Website is the town's own site, stored on the town. Nil keeps it; "" clears it. The
	// service ignores it when TownGeoid is nil or empty.
	Website *string
}

// SetTown links a municipality to its town on the map, or removes the link, and sets the
// town's website. One town has at most one municipality. Audited: tenant.town or
// tenant.town.remove.
func (s *Service) SetTown(ctx context.Context, actor Actor, id uuid.UUID, p TownParams) (gen.Tenant, error) {
	var geoid *string
	if p.TownGeoid != nil {
		if g := strings.TrimSpace(*p.TownGeoid); g != "" {
			if !geoidRe.MatchString(g) {
				return gen.Tenant{}, ErrTownNotFound
			}
			geoid = &g
		}
	}
	setWebsite := geoid != nil && p.Website != nil
	var website *string
	if setWebsite {
		w, err := normalizeWebsite(*p.Website)
		if err != nil {
			return gen.Tenant{}, err
		}
		website = w
	}

	var out gen.Tenant
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		t, err := q.GetTenantByID(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		action := "tenant.town.remove"
		detail := map[string]any{"townGeoid": geoid}
		if geoid != nil {
			town, err := q.GetTown(ctx, *geoid)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrTownNotFound
			}
			if err != nil {
				return err
			}
			if town.MunicipalitySlug != nil && *town.MunicipalitySlug != t.Slug {
				return ErrTownTaken
			}
			action = "tenant.town"
			detail["town"] = town.Name + ", " + town.State
		}
		if err := q.SetTenantTown(ctx, gen.SetTenantTownParams{ID: id, TownGeoid: geoid}); err != nil {
			return err
		}
		if setWebsite {
			if err := q.SetTownWebsite(ctx, gen.SetTownWebsiteParams{Geoid: *geoid, Website: website}); err != nil {
				return err
			}
			detail["website"] = website
		}
		if out, err = q.GetTenantByID(ctx, id); err != nil {
			return err
		}
		return audit(ctx, q, actor, action, &id, detail)
	})
	if pgerr.IsUniqueViolation(err) {
		return gen.Tenant{}, ErrTownTaken // two consoles linked the same town at the same time
	}
	if err != nil {
		return gen.Tenant{}, err
	}
	return out, nil
}

// normalizeWebsite trims a website. "" means no website (nil). Any other value must be an
// http or https address with a host, at most 300 characters.
func normalizeWebsite(raw string) (*string, error) {
	w := strings.TrimSpace(raw)
	if w == "" {
		return nil, nil
	}
	u, err := url.Parse(w)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || len(w) > 300 {
		return nil, ErrInvalidWebsite
	}
	return &w, nil
}
```

In `backend/internal/platform/service.go`, in `municipalitySentence`, add two cases after the `case "tenant.location":` case:

```go
	case "tenant.town":
		return "linked the municipality to its town on the map"
	case "tenant.town.remove":
		return "removed the link between the municipality and its town on the map"
```

- [ ] **Step 5: Run the tests**

Run: `cd backend && PATH="$HOME/go/bin:$PATH" go test ./internal/platform/ -run 'TestSetTownRefusesBadInput|TestSearchTownsNeedsTwoCharacters|TestCreateRefusesReservedSlug' -count=1 && gofmt -l ./internal/platform && go vet ./internal/platform`
Expected: `ok  	github.com/arelenglish/harbor_master/backend/internal/platform`; `gofmt` and `vet` print nothing.

- [ ] **Step 6: Commit**

```bash
git add backend/queries/towns.sql backend/internal/db/gen/towns.sql.go \
  backend/internal/platform/towns.go backend/internal/platform/towns_test.go backend/internal/platform/service.go
git commit -m "$(cat <<'EOF'
feat(platform): search the towns and link a municipality to its town

SetTown links a municipality to one Census town (one municipality per
town), removes the link, and sets the town's website. Each change is
audited and goes in the municipality's feed.

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

### Task 8: the console API — `GET /admin/towns`, `PUT /admin/tenants/{id}/town`, `MunicipalityDetail.town`

**Files:**
- Modify: `openapi/openapi.yaml` (two paths after `/admin/tenants/{id}/location`; two schemas after `TownCollection`; `MunicipalityDetail.town`)
- Modify: `backend/internal/api/towns_handlers.go` (append the two handlers)
- Modify: `backend/internal/api/platform_handlers.go` (`buildDetail`, lines 22–48)
- Modify: `backend/internal/api/router.go` (after `r.Put("/admin/tenants/{id}/location", si.SetTenantLocation)`)
- Modify: `backend/internal/api/towns_e2e_test.go` (append)
- Regenerate: `backend/internal/api/gen.go`, `packages/core/src/generated/schema.ts`

- [ ] **Step 1: Write the failing test**

Add `"strings"` and `"github.com/google/uuid"` to the imports of `backend/internal/api/towns_e2e_test.go`, and append:

```go
type townRef struct {
	Geoid            string  `json:"geoid"`
	Name             string  `json:"name"`
	State            string  `json:"state"`
	Website          *string `json:"website"`
	MunicipalitySlug *string `json:"municipalitySlug"`
}

type refusalBody struct {
	Message string `json:"message"`
	Field   string `json:"field"`
}

// The console searches the towns, links a municipality to one (audited, in the feed, on the
// map at once), refuses a second municipality, an unknown town and a bad website, and removes
// the link without losing the website.
func TestConsoleLinksATown(t *testing.T) {
	ctx := context.Background()
	e := setupAPI(t)
	pool := importTowns(t, e)
	sa := e.superAdmin(t)
	ptown := "/api/v1/admin/tenants/" + e.tenantA.String() + "/town"
	latestFeed := func() string {
		t.Helper()
		var summary string
		if err := pool.QueryRow(ctx, `SELECT summary FROM activity_feed
			WHERE tenant_id = $1 AND kind = 'setup.municipality' ORDER BY id DESC LIMIT 1`, e.tenantA).Scan(&summary); err != nil {
			t.Fatal(err)
		}
		return summary
	}

	// Search by "name, state". A short query is refused on the field q.
	var found []townRef
	decodeStatus(t, sa.get("/api/v1/admin/towns?q=Provincetown%2C+MA"), 200, &found)
	if len(found) != 1 || found[0].Geoid != "2500155500" || found[0].MunicipalitySlug != nil {
		t.Fatalf("search: %+v", found)
	}
	var refusal refusalBody
	decodeStatus(t, sa.get("/api/v1/admin/towns?q=p"), 400, &refusal)
	if refusal.Field != "q" {
		t.Fatalf("short query: %+v", refusal)
	}

	// Link Provincetown with its website.
	var d struct {
		Town *townRef `json:"town"`
	}
	decodeStatus(t, sa.put(ptown, obj("townGeoid", "2500155500", "website", "https://www.provincetown-ma.gov")), 200, &d)
	if d.Town == nil || d.Town.Name != "Provincetown" || d.Town.Website == nil || *d.Town.Website != "https://www.provincetown-ma.gov" {
		t.Fatalf("detail town: %+v", d.Town)
	}
	var action string
	if err := pool.QueryRow(ctx, `SELECT action FROM platform_audit_log WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`, e.tenantA).Scan(&action); err != nil || action != "tenant.town" {
		t.Fatalf("audit action %q (%v)", action, err)
	}
	if s := latestFeed(); !strings.Contains(s, "linked the municipality to its town on the map") {
		t.Fatalf("feed: %q", s)
	}

	// The map shows the link at once: the console clears the cache.
	var b townsBody
	decodeStatus(t, e.client(t, "").get("/api/v1/towns"), 200, &b)
	p := b.props(t, "2500155500")
	if p["slug"] != "ptown" || p["municipality"] != "Provincetown" || p["color"] != "#0ea5e9" || p["website"] != "https://www.provincetown-ma.gov" {
		t.Fatalf("linked town on the map: %v", p)
	}

	// One town, one municipality. The search shows who uses it.
	var glou uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM tenants WHERE slug = 'glou'`).Scan(&glou); err != nil {
		t.Fatal(err)
	}
	glouTown := "/api/v1/admin/tenants/" + glou.String() + "/town"
	decodeStatus(t, sa.put(glouTown, obj("townGeoid", "2500155500")), 409, &refusal)
	if refusal.Field != "townGeoid" {
		t.Fatalf("taken town: %+v", refusal)
	}
	decodeStatus(t, sa.get("/api/v1/admin/towns?q=provincetown"), 200, &found)
	if len(found) != 1 || found[0].MunicipalitySlug == nil || *found[0].MunicipalitySlug != "ptown" {
		t.Fatalf("search after the link: %+v", found)
	}

	// An unknown town, a bad website and an unknown municipality.
	decodeStatus(t, sa.put(glouTown, obj("townGeoid", "2599999999")), 400, &refusal)
	if refusal.Field != "townGeoid" {
		t.Fatalf("unknown town: %+v", refusal)
	}
	decodeStatus(t, sa.put(glouTown, obj("townGeoid", "2500170605", "website", "ftp://truro.org")), 400, &refusal)
	if refusal.Field != "website" {
		t.Fatalf("bad website: %+v", refusal)
	}
	if r := sa.put("/api/v1/admin/tenants/"+uuid.NewString()+"/town", obj("townGeoid", "2500170605")); r.StatusCode != 404 {
		t.Fatalf("unknown municipality: %d", r.StatusCode)
	}

	// Remove the link: the town keeps its website.
	d.Town = nil
	decodeStatus(t, sa.put(ptown, obj("townGeoid", nil)), 200, &d)
	if d.Town != nil {
		t.Fatalf("after the removal, town = %+v", d.Town)
	}
	var website *string
	if err := pool.QueryRow(ctx, `SELECT website FROM towns WHERE geoid = '2500155500'`).Scan(&website); err != nil || website == nil {
		t.Fatalf("the town lost its website (%v)", err)
	}
	if s := latestFeed(); !strings.Contains(s, "removed the link between the municipality and its town on the map") {
		t.Fatalf("feed: %q", s)
	}

	// Link again with an empty website: that clears it.
	decodeStatus(t, sa.put(ptown, obj("townGeoid", "2500155500", "website", "")), 200, &d)
	if d.Town == nil || d.Town.Website != nil {
		t.Fatalf("an empty website must clear it: %+v", d.Town)
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/api/ -run TestConsoleLinksATown -count=1`
Expected: FAIL: `status = 404, want 200` on the first search (the route does not exist yet).

- [ ] **Step 3: Add the contract**

In `openapi/openapi.yaml`, after the `/admin/tenants/{id}/location:` block (its last line is `"404": { description: municipality not found }`), add:

```yaml
  /admin/tenants/{id}/town:
    put:
      operationId: setTenantTown
      summary: Link a municipality to its town on the map and set the town's website (super-admin only)
      description: >
        townGeoid null removes the link. One town has at most one municipality (409). website
        is stored on the town; absent or null keeps it, an empty string clears it. The server
        ignores website when townGeoid is null. Audited (tenant.town, tenant.town.remove).
      parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: "#/components/schemas/SetMunicipalityTownRequest" }
      responses:
        "200": { description: saved, content: { application/json: { schema: { $ref: "#/components/schemas/MunicipalityDetail" } } } }
        "400": { description: unknown town or invalid website, content: { application/json: { schema: { $ref: "#/components/schemas/ErrorResponse" } } } }
        "401": { description: not authenticated }
        "403": { description: forbidden }
        "404": { description: municipality not found }
        "409": { description: another municipality is linked to that town, content: { application/json: { schema: { $ref: "#/components/schemas/ErrorResponse" } } } }
  /admin/towns:
    get:
      operationId: searchTowns
      summary: Search the New England towns by name and state, at most 20 (super-admin only)
      parameters: [{ in: query, name: q, required: true, schema: { type: string, maxLength: 100 } }]
      responses:
        "200": { description: towns, content: { application/json: { schema: { type: array, items: { $ref: "#/components/schemas/TownRef" } } } } }
        "400": { description: the query is too short, content: { application/json: { schema: { $ref: "#/components/schemas/ErrorResponse" } } } }
        "401": { description: not authenticated }
        "403": { description: forbidden }
```

In `MunicipalityDetail`, after the line `location: { $ref: "#/components/schemas/Location" }`, add:

```yaml
        town: { $ref: "#/components/schemas/TownRef" }
```

After the `TownCollection:` schema, add:

```yaml
    TownRef:
      type: object
      required: [geoid, name, state]
      properties:
        geoid: { type: string, description: "the Census county-subdivision id (10 digits)" }
        name: { type: string }
        state: { type: string, description: "CT, RI, MA, NH, VT or ME" }
        website: { type: string, nullable: true, description: "the town's own site" }
        municipalitySlug: { type: string, nullable: true, description: "the slug of the municipality linked to this town, if one is" }
    SetMunicipalityTownRequest:
      type: object
      required: [townGeoid]
      properties:
        townGeoid: { type: string, nullable: true, description: "the town to link; null removes the link" }
        website: { type: string, nullable: true, maxLength: 300, description: "the town's own site (http or https). Absent or null keeps it; an empty string clears it." }
```

Run: `PATH="$HOME/go/bin:$PATH" make generate && grep -n 'SetTenantTown(ctx context.Context\|SearchTowns(ctx context.Context\|Town  *\*TownRef' backend/internal/api/gen.go`
Expected: the two `StrictServerInterface` methods and the `Town *TownRef` field of `MunicipalityDetail`. The build fails until step 4 (`*Server does not implement StrictServerInterface`).

- [ ] **Step 4: Write the handlers, the detail and the routes**

Add `"errors"` and `"github.com/arelenglish/harbor_master/backend/internal/platform"` to the imports of `backend/internal/api/towns_handlers.go`, and append:

```go
func townRef(geoid, name, state string, website, municipalitySlug *string) TownRef {
	return TownRef{Geoid: geoid, Name: name, State: state, Website: website, MunicipalitySlug: municipalitySlug}
}

// SearchTowns finds towns for the console's town field (super admin).
func (s *Server) SearchTowns(ctx context.Context, req SearchTownsRequestObject) (SearchTownsResponseObject, error) {
	if _, ok := platformActor(ctx); !ok {
		return SearchTowns401Response{}, nil
	}
	rows, err := s.platform.SearchTowns(ctx, req.Params.Q)
	if errors.Is(err, platform.ErrShortQuery) {
		return SearchTowns400JSONResponse{Message: "Type at least 2 letters of the town's name.", Field: fieldPtr("q")}, nil
	}
	if err != nil {
		return nil, err
	}
	out := make([]TownRef, 0, len(rows))
	for _, r := range rows {
		out = append(out, townRef(r.Geoid, r.Name, r.State, r.Website, r.MunicipalitySlug))
	}
	return SearchTowns200JSONResponse(out), nil
}

// SetTenantTown links a municipality to its town on the map, or removes the link, and sets
// the town's website (super admin). Audited by the platform service.
func (s *Server) SetTenantTown(ctx context.Context, req SetTenantTownRequestObject) (SetTenantTownResponseObject, error) {
	actor, ok := platformActor(ctx)
	if !ok {
		return SetTenantTown401Response{}, nil
	}
	if req.Body == nil {
		return SetTenantTown400JSONResponse{Message: "The request has no body."}, nil
	}
	t, err := s.platform.SetTown(ctx, actor, req.Id, platform.TownParams{TownGeoid: req.Body.TownGeoid, Website: req.Body.Website})
	switch {
	case errors.Is(err, platform.ErrNotFound):
		return SetTenantTown404Response{}, nil
	case errors.Is(err, platform.ErrTownNotFound):
		return SetTenantTown400JSONResponse{Message: "No town has that id. Search for the town again.", Field: fieldPtr("townGeoid")}, nil
	case errors.Is(err, platform.ErrInvalidWebsite):
		return SetTenantTown400JSONResponse{
			Message: "Enter the full address of the website, for example https://www.provincetown-ma.gov.",
			Field:   fieldPtr("website"),
		}, nil
	case errors.Is(err, platform.ErrTownTaken):
		return SetTenantTown409JSONResponse{
			Message: "Another municipality is linked to that town. Remove that link first.",
			Field:   fieldPtr("townGeoid"),
		}, nil
	case err != nil:
		return nil, err
	}
	// The map of the region shows the change at the next read, not a minute later.
	s.townsCache.clear()
	detail, err := s.buildDetail(ctx, t)
	if err != nil {
		return nil, err
	}
	return SetTenantTown200JSONResponse(detail), nil
}
```

In `backend/internal/api/platform_handlers.go`, in `buildDetail`, before the `return MunicipalityDetail{` statement, add:

```go
	var town *TownRef
	if t.TownGeoid != nil {
		row, err := s.platform.Town(ctx, *t.TownGeoid)
		if err != nil {
			return MunicipalityDetail{}, err
		}
		ref := townRef(row.Geoid, row.Name, row.State, row.Website, row.MunicipalitySlug)
		town = &ref
	}
```

and change the returned struct's last line from `LogoUrl: t.LogoUrl, Admins: admins, Location: location, CreatedAt: t.CreatedAt.Time,` to `LogoUrl: t.LogoUrl, Admins: admins, Location: location, Town: town, CreatedAt: t.CreatedAt.Time,`.

In `backend/internal/api/router.go`, after the line `r.Put("/admin/tenants/{id}/location", si.SetTenantLocation)`, add:

```go
				r.Put("/admin/tenants/{id}/town", si.SetTenantTown)
				r.Get("/admin/towns", si.SearchTowns)
```

- [ ] **Step 5: Run the tests**

Run: `cd backend && HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" go test ./internal/api/ -run 'TestConsoleLinksATown|TestTownsGeoJSON|TestPlatformConsole' -count=1 && gofmt -l ./internal/api && go vet ./...`
Expected: `ok  	github.com/arelenglish/harbor_master/backend/internal/api`; `gofmt` and `vet` print nothing.

- [ ] **Step 6: Commit**

```bash
git add openapi/openapi.yaml backend/internal/api/gen.go packages/core/src/generated/schema.ts \
  backend/internal/api/towns_handlers.go backend/internal/api/platform_handlers.go \
  backend/internal/api/router.go backend/internal/api/towns_e2e_test.go
git commit -m "$(cat <<'EOF'
feat(console): search the towns and link a municipality to its town

GET /admin/towns?q= finds towns by name and state.
PUT /admin/tenants/{id}/town links a municipality to one town (409
when another municipality has it), removes the link, and sets the
town's website. The municipality detail carries its town.

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

## Phase 5 — the console page

### Task 9: the "Town on the map" card on the municipality page

**Files:**
- Create: `web/src/pages/MunicipalityTown.tsx`
- Modify: `web/src/pages/Municipality.tsx` (import; render the card after the Branding form, before the Location card)
- Modify: `web/src/pages/Municipality.test.tsx` (append tests)

- [ ] **Step 1: Write the failing tests**

Append inside the `describe("Municipality", () => { ... })` block of `web/src/pages/Municipality.test.tsx`:

```tsx
  const ptown = { geoid: "2500155500", name: "Provincetown", state: "MA" };

  it("links the municipality to its town, saves the town's website and removes the link", async () => {
    let current: Record<string, unknown> = { ...detail };
    const bodies: unknown[] = [];
    let searched = "";
    server.use(
      http.get("*/api/v1/admin/tenants/by-slug/ptown", () => HttpResponse.json(current)),
      http.get("*/api/v1/admin/towns", ({ request }) => {
        searched = new URL(request.url).searchParams.get("q") ?? "";
        return HttpResponse.json([
          ptown,
          { geoid: "2500170605", name: "Truro", state: "MA", municipalitySlug: "truro" },
        ]);
      }),
      http.put("*/api/v1/admin/tenants/m1/town", async ({ request }) => {
        const body = (await request.json()) as { townGeoid: string | null; website?: string };
        bodies.push(body);
        current = body.townGeoid
          ? { ...detail, town: { ...ptown, website: body.website || null, municipalitySlug: "ptown" } }
          : { ...detail };
        return HttpResponse.json(current);
      }),
    );

    const { user } = renderWithProviders(<Municipality />, {
      route: "/admin/municipalities/ptown",
      path: "/admin/municipalities/:slug",
      apex: true,
    });

    expect(await screen.findByText("No town is linked.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Town name"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Truro, MA")).toBeInTheDocument();
    expect(searched).toBe("provincetown");
    // Another municipality uses Truro: no link button for it.
    expect(screen.getByText("Used by /truro")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link Truro, MA" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Link Provincetown, MA" }));
    expect(await screen.findByText("Provincetown, MA", { selector: "strong" })).toBeInTheDocument();
    expect(bodies[0]).toEqual({ townGeoid: "2500155500" });

    await user.type(screen.getByLabelText("Town website"), "https://www.provincetown-ma.gov");
    await user.click(screen.getByRole("button", { name: "Save website" }));
    expect(await screen.findByRole("button", { name: "Saved ✓" })).toBeInTheDocument();
    expect(bodies[1]).toEqual({ townGeoid: "2500155500", website: "https://www.provincetown-ma.gov" });

    await user.click(screen.getByRole("button", { name: "Remove the link" }));
    expect(await screen.findByText("No town is linked.")).toBeInTheDocument();
    expect(bodies[2]).toEqual({ townGeoid: null });
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("shows the server's reason under the website field, and asks for 2 letters before a search", async () => {
    server.use(
      http.get("*/api/v1/admin/tenants/by-slug/ptown", () =>
        HttpResponse.json({ ...detail, town: { ...ptown, municipalitySlug: "ptown" } }),
      ),
      http.put("*/api/v1/admin/tenants/m1/town", () =>
        HttpResponse.json(
          { message: "Enter the full address of the website, for example https://www.provincetown-ma.gov.", field: "website" },
          { status: 400 },
        ),
      ),
    );

    const { user } = renderWithProviders(<Municipality />, {
      route: "/admin/municipalities/ptown",
      path: "/admin/municipalities/:slug",
      apex: true,
    });

    await user.type(await screen.findByLabelText("Town name"), "p");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Type at least 2 letters of the town's name.")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Town website"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Save website" }));
    expect(
      await screen.findByText("Enter the full address of the website, for example https://www.provincetown-ma.gov."),
    ).toBeInTheDocument();
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter web exec vitest run src/pages/Municipality.test.tsx`
Expected: FAIL: `Unable to find an element with the text: No town is linked.` (the first new test).

- [ ] **Step 3: Write the card**

```tsx
// web/src/pages/MunicipalityTown.tsx
import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { SaveButton } from "../ui/SaveButton";
import { TextField } from "../ui/TextField";

type Detail = components["schemas"]["MunicipalityDetail"];
type Town = components["schemas"]["TownRef"];
type TownBody = components["schemas"]["SetMunicipalityTownRequest"];

/** A town as people write it: "Provincetown, MA". */
export function townLabel(t: Pick<Town, "name" | "state">): string {
  return `${t.name}, ${t.state}`;
}

/**
 * The municipality's town on the map of New England (super admin). Search the Census towns,
 * link one, remove the link, and set the town's website (stored on the town). Two sibling
 * forms, never one inside the other (convention 19). The parent remounts this card when the
 * linked town changes (`key`), so the website field starts from that town.
 */
export function MunicipalityTown({ m, onSaved }: { m: Detail; onSaved: (d: Detail) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Town[] | null>(null);
  const [busy, setBusy] = useState(false);
  const savedWebsite = m.town?.website ?? "";
  const [website, setWebsite] = useState(savedWebsite);

  async function search(e: FormEvent) {
    e.preventDefault();
    fe.clearField("townQuery");
    const q = query.trim();
    if (q.length < 2) {
      fe.setFieldError("townQuery", "Type at least 2 letters of the town's name.");
      return;
    }
    const res = await apiCall(() => api.GET("/admin/towns", { params: { query: { q } } }), { flash });
    if (res.response.ok) setResults(res.data ?? []);
  }

  async function put(body: TownBody, success: string) {
    setBusy(true);
    await apiCall(() => api.PUT("/admin/tenants/{id}/town", { params: { path: { id: m.id } }, body }), {
      flash,
      success,
      onSuccess: (d) => {
        if (d) onSaved(d);
      },
      onError: (_status, err) => {
        if (serverField(err) !== "website") return false;
        fe.setFieldError("townWebsite", serverMessage(err) ?? "Check the website.");
        return true;
      },
    });
    setBusy(false);
  }

  function saveWebsite(e: FormEvent) {
    e.preventDefault();
    if (!m.town) return;
    fe.clearField("townWebsite");
    void put({ townGeoid: m.town.geoid, website: website.trim() }, "Website saved.");
  }

  return (
    <div className="rounded-xl border bg-white p-5 space-y-4">
      <h2 className="font-semibold text-slate-700">Town on the map</h2>
      {m.town ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-slate-700">
            This municipality is <strong>{townLabel(m.town)}</strong> on the map.
          </p>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void put({ townGeoid: null }, "The link to the town is removed.")}
          >
            Remove the link
          </Button>
        </div>
      ) : (
        <p className="text-sm text-slate-500">No town is linked.</p>
      )}

      <form onSubmit={search} role="search" className="flex gap-2 items-start">
        <div className="flex-1">
          <TextField
            label="Town name"
            id="muni-townQuery"
            type="search"
            maxLength={100}
            value={query}
            onChange={(e) => {
              fe.clearField("townQuery");
              setQuery(e.target.value);
            }}
            placeholder="Provincetown, MA"
            error={fe.errors.townQuery}
          />
        </div>
        <Button type="submit" className="mt-7">
          Search
        </Button>
      </form>

      {results !== null &&
        (results.length === 0 ? (
          <p className="text-sm text-slate-400">No town has that name.</p>
        ) : (
          <ul className="divide-y border rounded-lg">
            {results.map((t) => (
              <li key={t.geoid} className="flex items-center justify-between px-3 py-2">
                <span className="text-slate-800">{townLabel(t)}</span>
                {m.town?.geoid === t.geoid ? (
                  <span className="text-xs text-slate-400">Linked</span>
                ) : t.municipalitySlug ? (
                  <span className="text-xs text-slate-400">Used by /{t.municipalitySlug}</span>
                ) : (
                  <Button
                    size="sm"
                    aria-label={`Link ${townLabel(t)}`}
                    disabled={busy}
                    onClick={() => void put({ townGeoid: t.geoid }, `${townLabel(t)} is linked to this municipality.`)}
                  >
                    Link
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ))}

      {m.town && (
        <form onSubmit={saveWebsite} className="space-y-2">
          <TextField
            label="Town website"
            id="muni-townWebsite"
            inputMode="url"
            maxLength={300}
            value={website}
            onChange={(e) => {
              fe.clearField("townWebsite");
              setWebsite(e.target.value);
            }}
            placeholder="https://www.provincetown-ma.gov"
            error={fe.errors.townWebsite}
          />
          <SaveButton dirty={website.trim() !== savedWebsite} busy={busy} label="Save website" />
        </form>
      )}
    </div>
  );
}
```

In `web/src/pages/Municipality.tsx`, add the import after the `LocationPicker` import:

```tsx
import { MunicipalityTown } from "./MunicipalityTown";
```

and, between the end of the Branding `</form>` and the `{/* Location */}` comment, add:

```tsx

        {/* Town on the map (the Census town this municipality is) */}
        <MunicipalityTown key={m.town?.geoid ?? "none"} m={m} onSaved={setM} />
```

- [ ] **Step 4: Run the tests and the type check**

Run: `pnpm --filter web exec vitest run src/pages/Municipality.test.tsx && pnpm --filter web exec tsc --noEmit -p .`
Expected: `3 passed` for the file (the existing address test and the two new tests); `tsc` prints nothing.

- [ ] **Step 5: Commit**

```bash
git add web/src/pages/MunicipalityTown.tsx web/src/pages/Municipality.tsx web/src/pages/Municipality.test.tsx
git commit -m "$(cat <<'EOF'
feat(console): link a municipality to its town on the map

The municipality page gets a "Town on the map" card: search the
towns, link one, remove the link and set the town's website. A town
that another municipality uses shows that municipality instead of
a link button.

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

## Phase 6 — docs and the review

### Task 10: docs (convention 12)

**Files:**
- Modify: `docs/architecture/maps.md` (append a section at the end)
- Modify: `docs/architecture/platform-console.md` (the "Endpoints" and "Web" bullets)
- Modify: `docs/architecture/deployment.md` (after the "Migrate on release" bullet; the "A preview gets demo data" bullet)
- Modify: `docs/architecture/overview.md` (the source tree, after the `internal/previewdb` line)

No design-system change: the card uses the existing `TextField`, `Button`, `SaveButton` and card styles.

- [ ] **Step 1: maps.md**

Append at the end of `docs/architecture/maps.md`:

```markdown

### Towns of New England (built; phase a of `docs/superpowers/specs/2026-11-06-town-map-and-landing-design.md`)

- **The data.** Table `towns` (migration 0108): every New England town from the Census
  TIGER/Line 2024 county subdivisions, 1,603 rows. Platform data like `tenants`: no
  `tenant_id`, no row-level security. Columns: `geoid` (10 digits, primary key), `name`,
  `state`, `geom` (the polygon, water included: the files are not clipped at the shore),
  `display_geom` (`ST_SimplifyPreserveTopology(geom, 0.001)`, for the region map), `website`
  (set in the console). `harbor_app` can only read the towns and set a website.
- **The file.** `scripts/towns/build.sh` downloads the six states, drops the rows with
  `COUSUBFP = 00000`, simplifies to about 10 m with mapshaper (an exact-pinned dev dependency)
  and writes `backend/internal/towns/new-england.geojson.gz` (1.7 MB; it must stay under
  5 MB). Run it by hand for a new Census year, check the counts it prints, and commit the file.
- **The import.** `internal/towns` embeds the file. `/migrate` calls `towns.SyncURL` after the
  migrations and before the preview seed. It compares the file's SHA-256 with `towns_import`
  and, when they differ, upserts every town in one transaction. It never changes a website and
  never deletes a town. Tests use `internal/towns/testdata/three-towns.geojson.gz`
  (Provincetown, Truro, Wellfleet).
- **The link.** `tenants.town_geoid` (unique, `ON DELETE SET NULL`) points a municipality at its
  town. The console sets it (`docs/architecture/platform-console.md`). The demo seed links
  `provincetown` (2500155500) and `gloucester` (2500926150) when the towns are there.
- **`GET /api/v1/towns`** (public; the root and any town): a GeoJSON FeatureCollection of
  `display_geom`. Properties: `geoid`, `name`, `state`, `website` when set, and for a linked
  town `slug`, `municipality` and `color`. Hand-mounted (`api/towns_handlers.go`): the server
  keeps the body (about 1 MB) and a gzip copy for one minute, sends gzip when the client accepts
  it, and sends `Cache-Control: public, max-age=300`. The console clears the cache when it
  changes a link.
```

- [ ] **Step 2: platform-console.md**

In the "**Endpoints:**" bullet, after the sentence that ends `unknown id/slug → 404.`, add:

```markdown
  `GET /admin/towns?q=` searches the New England towns by name and state (at least 2
  characters, at most 20 rows, each with the slug of the municipality that uses it).
  `PUT /admin/tenants/{id}/town` (`{ townGeoid, website }`) links the municipality to one town
  (null removes the link; another municipality's town → 409 on `townGeoid`; an unknown town →
  400 on `townGeoid`) and sets the town's website (absent or null keeps it, `""` clears it, else
  an http or https address → 400 on `website`). Audited: `tenant.town`, `tenant.town.remove`.
  `MunicipalityDetail.town` carries the linked town. See "Towns of New England" in `maps.md`.
```

In the "**Web (apex, `RequireSuperAdmin`):**" bullet, change `branding + **harbor location** + admins; fetched by slug)` to `branding + **town on the map** (`pages/MunicipalityTown.tsx`: search, link, remove, the town's website) + **harbor location** + admins; fetched by slug)`.

- [ ] **Step 3: deployment.md**

After the "**Migrate on release:**" bullet (it ends `just redeploy once it's up.`), add:

```markdown
- **`/migrate` also imports the towns** (`internal/towns`, since phase a of the town map): after
  the migrations, it compares the embedded `new-england.geojson.gz` with `towns_import` and
  imports it only when it changed (1,603 towns, a few seconds; log line `towns: imported ...`
  or `towns: the data file did not change`). A failed import stops the deploy. No variable and
  no manual step: staging, production and each PR environment get the towns at their next
  deploy. To change the towns, run `scripts/towns/build.sh` and commit the new file.
```

In the "**A preview gets demo data, never another environment's data.**" bullet, change `rotates the `harbor_app` password, then calls `previewdb.Seed`.` to `rotates the `harbor_app` password, imports the towns, then calls `previewdb.Seed`. The seed links the two demo municipalities to their towns.`

- [ ] **Step 4: overview.md**

After the line `  internal/previewdb   loads the demo seed into a Railway PR environment (run by cmd/migrate)`, add:

```
  internal/towns       every New England town: the embedded Census file and its import (run by cmd/migrate)
```

- [ ] **Step 5: Commit**

```bash
git add docs/architecture/maps.md docs/architecture/platform-console.md docs/architecture/deployment.md docs/architecture/overview.md
git commit -m "$(cat <<'EOF'
docs: the towns of New England, their import and the console link

Refs #150

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

### Task 11: the checks, the pull request and the review environment

The merge into `staging` is a separate decision. This task stops when the pull request is verified on its review environment.

- [ ] **Step 1: Bring the branch up to date**

Run: `git fetch origin && git rebase origin/staging`
Expected: `Successfully rebased` or `Current branch town-map is up to date.` If a migration numbered 0108 arrived on `staging`, renumber this one to the next free number (files, `sqlc.yaml`, the test name and `m.Migrate(...)`), run `make schema` again and commit.

- [ ] **Step 2: Run the full checks on the clean tree**

Run: `git status --short` (expected: nothing), then `HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' PATH="$HOME/go/bin:$PATH" scripts/check.sh`
Expected (last line): `check: every check passed on <sha>. You may push this commit.` A failure: fix it, commit, run again. Never lower a floor.

- [ ] **Step 3: Push the branch**

Run: `git push -u origin town-map`
Expected: the branch is on `origin`.

- [ ] **Step 4: Open the pull request**

Count the lines that the hygiene rule counts:

```bash
git diff --numstat origin/staging...HEAD -- . \
  ':(exclude)backend/internal/api/gen.go' ':(exclude)backend/internal/db/gen/**' \
  ':(exclude)packages/core/src/generated/**' ':(exclude)pnpm-lock.yaml' ':(exclude)backend/go.sum' \
  ':(exclude)**/*.md' ':(exclude)web/public/**' \
  | awk '$1 != "-" { n += $1 + $2 } END { print n + 0 }'
```

Then:

```bash
gh pr create --base staging --head town-map \
  --title "Towns data: every New England town and the console link (town map, phase a)" \
  --body "$(cat <<'EOF'
## What changes for the person

- A super admin can link a municipality to its Census town on the municipality page, and set the town's website.
- `GET /api/v1/towns` gives every New England town (1,603) as GeoJSON. Nothing on screen uses it yet: phases (b) and (c) draw the map.

Refs #150. Spec: `docs/superpowers/specs/2026-11-06-town-map-and-landing-design.md` (phase a). Plan: `docs/superpowers/plans/2026-11-06-towns-data.md`.

## What it adds

- Migration 0108: `towns`, `towns_import`, `tenants.town_geoid`.
- `scripts/towns/build.sh` and the committed `backend/internal/towns/new-england.geojson.gz` (1.7 MB).
- `/migrate` imports the towns when the file changes (`towns.SyncURL`), before the preview seed.
- `GET /api/v1/towns` (cached one minute, gzip), `GET /admin/towns?q=`, `PUT /admin/tenants/{id}/town` (audited).

## Production steps

None by hand. The first deploy of each environment imports 1,603 towns during `/migrate` (a few seconds).

## Tests

- Migration up and down, keys and rights; `towns.Read` and `towns.Sync` (new file, same file, websites and links kept, the full embedded file, harbor water inside Provincetown and Gloucester); the seed links the demo towns; `GET /towns` shape and headers; the console search, link, refusals, audit and feed; the console card (Vitest).
- `scripts/check.sh` passed on the head commit.

## Checklist

- [x] OpenAPI first, generated code committed
- [x] Docs updated (maps, platform console, deployment, overview)
- [ ] Verified on the PR review environment

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

When the count is more than 1000, add the label and say why in a comment:

```bash
gh pr edit --add-label large-change
gh pr comment --body "large-change: the migration, the import, three endpoints and the console card are one feature; a third of the lines are tests."
```

- [ ] **Step 5: Verify on the PR review environment**

Wait for Railway to deploy `web-harbormaster-pr-<N>` (`<N>` is the PR number; see "PR review environments" in `docs/architecture/deployment.md` if it does not start). Then:

Run: `curl -fsS https://web-harbormaster-pr-<N>.up.railway.app/api/v1/health`
Expected: `"status":"ok"`.

Run: `curl -fsS --compressed https://web-harbormaster-pr-<N>.up.railway.app/api/v1/towns | jq '.features | length'`
Expected: `1603`

Run: `curl -fsS --compressed https://web-harbormaster-pr-<N>.up.railway.app/provincetown/api/v1/towns | jq -c '.features[] | select(.properties.slug) | .properties'`
Expected: two lines, Provincetown (`"slug":"provincetown"`, geoid `2500155500`) and Gloucester (`"slug":"gloucester"`, geoid `2500926150`), each with `municipality` and `color`.

Run: `curl -fsS -o /dev/null -D - -H 'Accept-Encoding: gzip' https://web-harbormaster-pr-<N>.up.railway.app/api/v1/towns | grep -i -E 'cache-control|content-encoding'`
Expected: `cache-control: public, max-age=300` and `content-encoding: gzip`.

In the deploy log of the PR `web` service (Railway, pre-deploy), find `towns: imported 1603 towns`.

In a browser: sign in at the preview root as a reviewer (`PREVIEW_ADMIN_EMAILS`; set a password at `/reset`). Open `/admin/municipalities/provincetown`. Check at 375 px and at 1280 px wide:
1. The card "Town on the map" says "This municipality is **Provincetown, MA** on the map."
2. Search "Truro": the row "Truro, MA" has a "Link" button. Search "Gloucester": the row says "Used by /gloucester".
3. Type a website and press "Save website": the button shows "Saved ✓", and a reload keeps the website. `curl` of `/api/v1/towns` shows it within a minute (at once, because the console clears the cache).
4. "Remove the link", then link Provincetown again: the website is still there.

- [ ] **Step 6: Report**

Comment on the pull request with the results of step 5 (the counts and the four console checks). Do not merge: the merge into `staging` is a separate decision. After the merge, the board rules in `docs/process/lifecycle.md` apply.
