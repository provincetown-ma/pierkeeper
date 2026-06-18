# Mooring Placement: Crosshair Cursor, Live Depth-on-Hover, Drag-to-Place — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the public-map "Get a mooring" flow feel like deliberate placement: a crosshair cursor, a live depth readout that follows the pointer, and an auto-dropped draggable pin with live circle/validity/depth updates.

**Architecture:** A new JSON read `GET /api/v1/map/depth-at` returns the surveyed depth-below-MLLW at one lng/lat (PostGIS `ST_Value` over the tenant's raster tiles, same depth convention as `ValidateMooringPoint`). The React `MapView` owns three new UI behaviors (cursor, depth readout, live drag + auto-drop); `Harbor` injects a `depthProbe` that calls the endpoint. Server stays the source of truth; the client only displays/probes.

**Tech Stack:** Go (chi, sqlc, pgx, oapi-codegen strict handlers), PostGIS (`postgis_raster`), React + TypeScript + MapLibre GL JS, Vitest + RTL + MSW.

**Spec:** `docs/superpowers/specs/2026-06-18-placement-cursor-depth-hover-design.md`

---

## File Structure

| File | Responsibility | Create/Modify |
|------|----------------|---------------|
| `openapi/openapi.yaml` | Contract: `GET /map/depth-at` op + `DepthAtResult` schema | Modify |
| `backend/internal/api/gen.go` | oapi-codegen output (regenerated) | Modify (generated) |
| `packages/core/src/generated/schema.ts` | openapi-typescript output (regenerated) | Modify (generated) |
| `backend/queries/spatial.sql` | `DepthAtPoint` SQL | Modify |
| `backend/internal/db/gen/*.go` | sqlc output (regenerated) | Modify (generated) |
| `backend/internal/spatial/service.go` | `DepthAtPoint` service method | Modify |
| `backend/internal/api/map_handlers.go` | `GetDepthAt` strict handler | Modify |
| `backend/internal/api/router.go` | Wire `GET /map/depth-at` under RequireTenant | Modify |
| `backend/internal/api/depth_at_e2e_test.go` | Endpoint e2e (the gate) | Create |
| `web/src/map/MapView.tsx` | Cursor effect, `DepthReadout`, auto-drop effect, live-drag handler + draggingRef | Modify |
| `web/src/pages/Harbor.tsx` | Pass `depthProbe`; (auto-drop flows via existing onPick) | Modify |
| `web/src/lib/throttle.ts` | Tiny pure trailing-throttle helper (unit-tested) | Create |
| `web/src/lib/throttle.test.ts` | Unit test for the throttle helper | Create |
| `CLAUDE.md` | Document the endpoint + the three UX behaviors (convention #12) | Modify |

**Conventions in play:** #1 (OpenAPI-first — change spec, regen both ends), #2 (sqlc DB boundary), #6 (server is source of truth), #15 (DRY — reuse `formatDepth`/`depthUnitOf`, extract the throttle helper), #17 (tests ship with the change; MapLibre wiring is the documented jsdom carve-out — the backend gets the real gate), #12 (update CLAUDE.md in the same change).

---

## Task 1: Contract — add `GET /map/depth-at` + `DepthAtResult`

**Files:**
- Modify: `openapi/openapi.yaml` (after the `/map/depth-tiles/...` block, ~line 470; schema near `ValidationResult`, ~line 1433)

- [ ] **Step 1: Add the path operation**

In `openapi/openapi.yaml`, immediately after the `/map/depth-tiles/{z}/{x}/{y}` block (before `/moorings/validate`), add:

```yaml
  /map/depth-at:
    get:
      operationId: getDepthAt
      summary: Surveyed depth-below-MLLW at a single point (public; tenant required)
      description: >
        Returns the conservative low-water depth (meters, low_water_offset − elevation) at the
        given lng/lat from the tenant's bathymetry survey, for the live depth-on-hover readout.
        depthM is null when there is no survey or the point is outside coverage. 404 in platform
        context (no tenant).
      parameters:
        - { name: lng, in: query, required: true, schema: { type: number }, description: "Longitude (WGS84)." }
        - { name: lat, in: query, required: true, schema: { type: number }, description: "Latitude (WGS84)." }
      responses:
        "200": { description: depth, content: { application/json: { schema: { $ref: "#/components/schemas/DepthAtResult" } } } }
        "404": { description: platform context (no tenant) }
```

- [ ] **Step 2: Add the response schema**

In `components/schemas`, near `ValidationResult` (~line 1433), add:

```yaml
    DepthAtResult:
      type: object
      required: [depthM]
      properties:
        depthM:
          type: number
          nullable: true
          description: "Conservative low-water depth (m) at the point (low_water_offset − elevation); null when no survey / outside coverage."
```

- [ ] **Step 3: Regenerate both ends**

Run: `cd backend && make generate` (regenerates `internal/api/gen.go` and `packages/core/src/generated/schema.ts`)
Expected: success; `grep -n "GetDepthAt" backend/internal/api/gen.go` shows the generated `GetDepthAtRequestObject` / `GetDepthAt200JSONResponse` / `DepthAtResult` types.

- [ ] **Step 4: Verify the Go builds (handler not yet wired — interface stub is generated)**

Run: `cd backend && go build ./internal/api/...`
Expected: builds (the strict `ServerInterface` now includes `GetDepthAt`, but `*Server` doesn't implement it yet → this WILL fail to compile if `*Server` is asserted against the interface). If it fails with "GetDepthAt not implemented", that's expected — Task 4 adds it. Note the failure and proceed; do NOT commit yet.

> Implementation note: `make generate` may reformat the YAML/region. Keep the diff minimal.

---

## Task 2: SQL — `DepthAtPoint` query

**Files:**
- Modify: `backend/queries/spatial.sql` (add near the depth-survey query block, after `ValidateMooringPoint`/`FieldContainingPoint`)

- [ ] **Step 1: Add the query**

Append this query to `backend/queries/spatial.sql` (place it right after `FieldContainingPoint`, ~line 186, before the `-- ListTenantUsersForPicker` block):

```sql
-- name: DepthAtPoint :one
-- Surveyed depth-below-MLLW (meters) at a single 4326 point, for the live hover readout.
-- Same safety-critical convention as ValidateMooringPoint: depth = low_water_offset_m −
-- elevation (the raster stores NAVD88 elevations, negative-down). The point is transformed
-- into the survey's native CRS and sampled with ST_Value over the covering tile
-- (exclude_nodata_value defaults true → NODATA returns NULL). Returns no row when there's no
-- survey, and depth_m NULL when the point is off-coverage / NODATA. RLS scopes both tables.
WITH p AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(point)), 4326) AS geom),
     sv AS (SELECT id, source_srid, low_water_offset_m FROM depth_surveys LIMIT 1)
SELECT (sv.low_water_offset_m - ST_Value(t.rast,
          ST_Transform(p.geom, sv.source_srid)))::float8 AS depth_m
FROM sv, p
LEFT JOIN depth_raster_tiles t
  ON t.survey_id = sv.id
  AND ST_Intersects(t.rast, ST_Transform(p.geom, sv.source_srid))
LIMIT 1;
```

> Notes for the implementer:
> - The `sv` CTE mirrors `ValidateMooringPoint` (`depth_surveys LIMIT 1` = the one active survey).
> - `LEFT JOIN` means: survey exists but point off-coverage → one row with `depth_m = NULL` (sv columns − NULL). No survey → `sv` empty → **no row** (sqlc returns `pgx.ErrNoRows`). The service treats both as "no depth."
> - The query takes the point as GeoJSON text (`sqlc.arg(point)`), matching how `ValidateMooringPoint` and `FieldContainingPoint` accept points — the handler marshals lng/lat into a GeoJSON Point.

- [ ] **Step 2: Regenerate sqlc**

Run: `cd backend && sqlc generate` (or `make generate` if it also runs sqlc — check the Makefile; `make generate` per CLAUDE.md regenerates Go+TS from OpenAPI, sqlc is separate). Use `cd backend && sqlc generate`.
Expected: `grep -n "DepthAtPoint" backend/internal/db/gen/*.go` shows a generated method returning a nullable float (likely `(pgtype.Float8, error)` or `(*float64, error)` — note the exact signature for Task 3).

- [ ] **Step 3: Verify the gen builds**

Run: `cd backend && go build ./internal/db/...`
Expected: builds clean.

- [ ] **Step 4: Commit (contract + queries + regen)**

```bash
git add openapi/openapi.yaml backend/internal/api/gen.go packages/core/src/generated/schema.ts backend/queries/spatial.sql backend/internal/db/gen
git commit -m "feat(map): add depth-at contract + DepthAtPoint query (point depth lookup)"
```

> Commit even though `go build ./...` for the api package fails (missing handler) — this commit is the contract + query layer; Task 4 lands the handler. If your workflow forbids a non-building intermediate commit, fold Tasks 1–4 into one commit at the end of Task 4 instead.

---

## Task 3: Service — `spatial.DepthAtPoint`

**Files:**
- Modify: `backend/internal/spatial/service.go` (add after the `Validate` method, ~line 97)

- [ ] **Step 1: Add the service method**

Add to `backend/internal/spatial/service.go` (after `Validate`, before `ReasonsFor`):

```go
// DepthAtPoint returns the surveyed depth-below-MLLW (meters) at a single 4326 lng/lat for the
// live hover readout, or nil when there is no survey or the point is outside coverage. Runs
// under RLS. The point is marshaled to GeoJSON to match the query's text input.
func (s *Service) DepthAtPoint(ctx context.Context, tenantID uuid.UUID, lng, lat float64) (*float64, error) {
	var depth *float64
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		pt, _ := json.Marshal(map[string]any{"type": "Point", "coordinates": []float64{lng, lat}})
		row, e := q.DepthAtPoint(ctx, string(pt))
		if errors.Is(e, pgx.ErrNoRows) {
			return nil // no survey
		} else if e != nil {
			return e
		}
		// row is the nullable depth: off-coverage/NODATA → NULL → nil.
		depth = depthFromRow(row)
		return nil
	})
	return depth, err
}
```

> **Adapt `depthFromRow` to the actual generated type from Task 2 Step 2:**
> - If `DepthAtPoint` returns `(*float64, error)` (sqlc often maps a nullable `::float8` to `*float64`), drop the helper and write `depth = row` directly.
> - If it returns `(pgtype.Float8, error)`, use: `if row.Valid { v := row.Float64; depth = &v }`.
> - If it returns `(sql.NullFloat64, ...)`, use `if row.Valid { v := row.Float64; depth = &v }`.
>
> Confirm the imports: `encoding/json`, `errors`, `github.com/jackc/pgx/v5` are already imported in this file (used by `Validate`). Add none beyond what's needed.

- [ ] **Step 2: Verify the spatial package builds**

Run: `cd backend && go build ./internal/spatial/...`
Expected: builds clean.

---

## Task 4: Handler + route — `GetDepthAt`

**Files:**
- Modify: `backend/internal/api/map_handlers.go` (add `GetDepthAt` after `ValidateMooring`)
- Modify: `backend/internal/api/router.go` (wire the route under the RequireTenant group, ~line 71)

- [ ] **Step 1: Add the strict handler**

Add to `backend/internal/api/map_handlers.go` (after `ValidateMooring`):

```go
func (s *Server) GetDepthAt(ctx context.Context, req GetDepthAtRequestObject) (GetDepthAtResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok {
		return GetDepthAt404Response{}, nil
	}
	d, err := s.spatial.DepthAtPoint(ctx, t.ID, float64(req.Params.Lng), float64(req.Params.Lat))
	if err != nil {
		return nil, err
	}
	return GetDepthAt200JSONResponse{DepthM: f32p(d)}, nil
}
```

> Adapt to the generated shapes:
> - `req.Params.Lng`/`Lat` may already be `float32` (OpenAPI `number` → `float32` in oapi-codegen) — if so, drop the `float64(...)` casts won't compile; instead pass `float64(req.Params.Lng)`. Verify the param type in `gen.go` (`grep -n "GetDepthAtParams" backend/internal/api/gen.go`).
> - `DepthM` field type: if the generated `DepthAtResult.DepthM` is `*float32`, use `f32p(d)` (the existing helper). If it's `*float64`, pass `d` directly.

- [ ] **Step 2: Wire the route**

In `backend/internal/api/router.go`, inside the `r.Group` that uses `tenancy.RequireTenant` (after the `r.Post("/moorings/validate", si.ValidateMooring)` line, ~line 71), add:

```go
			r.Get("/map/depth-at", si.GetDepthAt) // live depth-on-hover readout (public; tenant required)
```

- [ ] **Step 3: Verify the whole backend builds**

Run: `cd backend && go build ./...`
Expected: builds clean (the `*Server` now implements `GetDepthAt`).

- [ ] **Step 4: Commit**

```bash
git add backend/internal/spatial/service.go backend/internal/api/map_handlers.go backend/internal/api/router.go
git commit -m "feat(map): GET /map/depth-at — point depth lookup service + handler"
```

---

## Task 5: Backend e2e test (the gate)

**Files:**
- Create: `backend/internal/api/depth_at_e2e_test.go`

This reuses the existing `depth_e2e_test.go` fixtures (`buildDepthGeoTIFF`, `utm6348ToGeoJSON`, `postMultipart`, `setupMapAPI`, `client`, `decode`) in the same `api_test` package — do NOT redefine them.

- [ ] **Step 1: Write the failing test**

Create `backend/internal/api/depth_at_e2e_test.go`:

```go
package api_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
)

// TestDepthAtE2E drives GET /map/depth-at: a point over coverage returns a sane depth,
// off-coverage returns null, a no-survey tenant returns null, and the apex returns 404.
func TestDepthAtE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// --- no survey yet: depthM null (public read) ---
	pub := e.client(t, ptown)
	// A point inside coverage once the survey lands (computed below) — but before ingest, null.
	depthM := func(c *client, lng, lat float64) (raw *float64, status int) {
		r := c.get(fmt.Sprintf("/api/v1/map/depth-at?lng=%v&lat=%v", lng, lat))
		status = r.StatusCode
		if status == 200 {
			var body struct {
				DepthM *float64 `json:"depthM"`
			}
			decode(t, r, &body)
			raw = body.DepthM
		}
		return
	}

	// A 20×20 0.5 m SRID-6348 raster, deep fill -6.0, shallow block (-2.0) at cells 2..5.
	tif := buildDepthGeoTIFF(t, e.superPool, 20, 20, 402000, 4655600, 0.5, -6.0, 6348,
		&struct{ x0, y0, nx, ny int; val float64 }{x0: 2, y0: 2, nx: 4, ny: 4, val: -2.0})

	// A 4326 point near the center of the raster (origin 402000,4655600; pixel 0.5; 20 cells →
	// covers x∈[402000,402010], y∈[4655590,4655600]). Pick a point in the deep area, e.g.
	// (402008, 4655592), and a point well OUTSIDE coverage (e.g. +1km east).
	inGeo := utm6348ToGeoJSON(t, e.superPool, 402008, 4655592)
	outGeo := utm6348ToGeoJSON(t, e.superPool, 403500, 4655592)
	inLng, inLat := coords(inGeo)
	outLng, outLat := coords(outGeo)

	// before ingest → null, 200
	if raw, st := depthM(pub, inLng, inLat); st != 200 || raw != nil {
		t.Fatalf("no-survey depth: want 200+null, got %d %v", st, raw)
	}

	// --- ingest the survey (offset -1.45) ---
	r := postMultipart(admin, "/api/v1/admin/depth-survey", tif, map[string]string{
		"name": "Survey A", "verticalDatum": "NAVD88", "lowWaterOffsetM": "-1.45",
	})
	if r.StatusCode != 200 {
		t.Fatalf("upload: %d", r.StatusCode)
	}

	// over coverage (deep fill -6.0): depth = -1.45 - (-6.0) = 4.55
	if raw, st := depthM(pub, inLng, inLat); st != 200 || raw == nil {
		t.Fatalf("in-coverage depth: want 200+value, got %d %v", st, raw)
	} else if d := *raw - 4.55; d > 0.2 || d < -0.2 {
		t.Fatalf("in-coverage depth: want ~4.55, got %v", *raw)
	}

	// off coverage → null
	if raw, st := depthM(pub, outLng, outLat); st != 200 || raw != nil {
		t.Fatalf("off-coverage depth: want 200+null, got %d %v", st, raw)
	}

	// --- apex (no tenant) → 404 ---
	// NOTE: there is no e.platformHost field; existing map/auth tests use the literal apex
	// host "harbor.app". Use that const here.
	apexClient := e.client(t, "harbor.app")
	rr := apexClient.get(fmt.Sprintf("/api/v1/map/depth-at?lng=%v&lat=%v", inLng, inLat))
	if rr.StatusCode != 404 {
		t.Fatalf("apex depth-at: want 404, got %d", rr.StatusCode)
	}
}

// coords pulls [lng,lat] out of a GeoJSON Point object.
func coords(g map[string]any) (lng, lat float64) {
	c := g["coordinates"].([]any)
	return c[0].(float64), c[1].(float64)
}
```

> Implementer adaptation: these helpers/fields exist with these exact names in the `api_test` package — `e.adminEmail`, `e.adminPass`, `e.superPool`, `e.client`, `c.get`, `decode`, `obj`, `postMultipart`, `utm6348ToGeoJSON`, `buildDepthGeoTIFF`. The apex host is the literal `"harbor.app"` (there is no `e.platformHost` field). `coords` may collide if a same-named helper exists — rename to `pointCoords` if so. The ±0.2 tolerance absorbs reprojection sampling; tighten/loosen against the first green run. If `ST_Value` samples a shallow-block cell at the chosen point, move `inGeo` deeper into the fill (away from cells 2..5 → use a higher x/y within coverage).

- [ ] **Step 2: Run it to verify it passes (the handler exists from Task 4)**

Run: `cd backend && go test ./internal/api/ -run TestDepthAtE2E -timeout 300s -v`
Expected: PASS. If it fails on the depth value, adjust the in-coverage point / tolerance per the note. If it fails to compile on a helper name, fix the name to match the harness.

- [ ] **Step 3: Run the full backend suite (isolation gate stays green)**

Run: `cd backend && go test ./... -timeout 300s`
Expected: PASS (including the cross-tenant isolation gate).

- [ ] **Step 4: Commit**

```bash
git add backend/internal/api/depth_at_e2e_test.go
git commit -m "test(map): e2e for GET /map/depth-at (coverage/off-coverage/no-survey/apex)"
```

---

## Task 6: Frontend — throttle helper (pure, unit-tested)

**Files:**
- Create: `web/src/lib/throttle.ts`
- Create: `web/src/lib/throttle.test.ts`

A trailing throttle limits the depth-probe + drag-validate calls. Extracted as a pure helper so it's unit-testable (the MapLibre usage itself is the carve-out).

- [ ] **Step 1: Write the failing test**

Create `web/src/lib/throttle.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { trailingThrottle } from "./throttle";

describe("trailingThrottle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("invokes immediately on the first call", () => {
    const fn = vi.fn();
    const t = trailingThrottle(fn, 100);
    t(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenLastCalledWith(1);
  });

  it("coalesces rapid calls and fires the LAST args after the window", () => {
    const fn = vi.fn();
    const t = trailingThrottle(fn, 100);
    t(1); // immediate
    t(2);
    t(3); // within window → coalesced
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith(3);
  });

  it("allows a new immediate call after the window elapses", () => {
    const fn = vi.fn();
    const t = trailingThrottle(fn, 100);
    t(1);
    vi.advanceTimersByTime(150);
    t(2);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith(2);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter web test -- throttle`
Expected: FAIL ("Failed to resolve import './throttle'" or "trailingThrottle is not a function").

- [ ] **Step 3: Implement the helper**

Create `web/src/lib/throttle.ts`:

```ts
// trailingThrottle returns a throttled wrapper around fn: the first call fires immediately,
// subsequent calls within `ms` are coalesced and the LAST args fire once the window elapses.
// Used to rate-limit per-pointer-move work (depth probe, drag re-validate) without dropping
// the final position. Pure/testable; the MapLibre wiring that consumes it is the jsdom carve-out.
export function trailingThrottle<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: A | null = null;
  return (...args: A) => {
    const now = Date.now();
    const elapsed = now - last;
    if (elapsed >= ms) {
      last = now;
      fn(...args);
    } else {
      pending = args;
      if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          last = Date.now();
          if (pending) fn(...pending);
          pending = null;
        }, ms - elapsed);
      }
    }
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter web test -- throttle`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/throttle.ts web/src/lib/throttle.test.ts
git commit -m "feat(web): trailing-throttle helper for pointer-rate-limited map work"
```

---

## Task 7: Frontend — crosshair cursor in apply mode

**Files:**
- Modify: `web/src/map/MapView.tsx` (add a cursor effect)

- [ ] **Step 1: Add the cursor effect**

In `web/src/map/MapView.tsx`, add this effect after the "Re-apply on data/brand change" effect (~line 135), before the candidate effect:

```tsx
  // Apply mode reads as "placing": show a crosshair on the map canvas instead of the pan hand.
  // Keyed on whether onPick is set (apply mode). MapLibre may briefly show grabbing during an
  // active pan-drag — that's correct; the idle cursor is the crosshair.
  const applyMode = !!onPick;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    map.getCanvas().style.cursor = applyMode ? "crosshair" : "";
    return () => {
      if (mapRef.current) mapRef.current.getCanvas().style.cursor = "";
    };
  }, [applyMode]);
```

- [ ] **Step 2: Verify build + typecheck**

Run: `pnpm --filter web build`
Expected: builds clean.

- [ ] **Step 3: Manual smoke (carve-out — MapLibre can't render in jsdom)**

Run the app (`harbor start`), open the tenant map, click "Get a mooring" → the cursor over the map is a crosshair; cancel → it returns to the default. Note: this is the documented jsdom carve-out (convention #17); no automated test.

- [ ] **Step 4: Commit**

```bash
git add web/src/map/MapView.tsx
git commit -m "feat(web): crosshair cursor while placing a mooring (apply mode)"
```

---

## Task 8: Frontend — live depth readout

**Files:**
- Modify: `web/src/map/MapView.tsx` (add `depthProbe` prop, `DepthReadout` element, throttled mousemove probe)
- Modify: `web/src/pages/Harbor.tsx` (pass `depthProbe`)

- [ ] **Step 1: Add the `depthProbe` prop + readout state to `MapView`**

In `web/src/map/MapView.tsx`:

1. Import the throttle + depth helpers (extend existing imports):
```tsx
import { trailingThrottle } from "../lib/throttle";
// depthUnitOf already imported; add formatDepth:
import { depthUnitOf, metersToUnit, formatDepth, type DepthUnit } from "../lib/depthUnits";
```

2. Add `depthProbe` to the props type + destructure:
```tsx
  depthProbe,
}: {
  data: MapData;
  brand: string;
  onPick?: (p: MapPick) => void;
  candidate?: MapCandidate;
  onCandidateMove?: (lng: number, lat: number) => void;
  depthProbe?: (lng: number, lat: number) => Promise<number | null>;
}) {
```

3. Add hover-depth state + a latest-wins sequence ref (near `depthOn`):
```tsx
  // Live depth-on-hover: the meters value under the pointer (null = off-coverage), and "have we
  // probed yet" so the readout shows a placeholder before the first move. Latest-wins guards
  // against an out-of-order probe response overwriting a newer one.
  const [hoverDepthM, setHoverDepthM] = useState<number | null>(null);
  const [hoverProbed, setHoverProbed] = useState(false);
  const probeSeqRef = useRef(0);
  const depthProbeRef = useRef(depthProbe);
  depthProbeRef.current = depthProbe;
```

4. Wire a throttled `mousemove` probe inside the create-once map effect, right after the `map.on("click", ...)` block (still inside the `useEffect`, before `mapRef.current = map`):
```tsx
    // Live depth-on-hover: throttle pointer moves, probe the server, store latest-wins.
    const probeDepth = trailingThrottle((lng: number, lat: number) => {
      const probe = depthProbeRef.current;
      if (!probe) return;
      const seq = ++probeSeqRef.current;
      void probe(lng, lat).then((d) => {
        if (seq === probeSeqRef.current) {
          setHoverDepthM(d);
          setHoverProbed(true);
        }
      });
    }, 120);
    map.on("mousemove", (ev) => probeDepth(ev.lngLat.lng, ev.lngLat.lat));
```

5. Render the readout (the `return (...)` block — alongside `DepthLegend`):
```tsx
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />
      {hasDepth && (
        <DepthReadout depthM={hoverProbed ? hoverDepthM : undefined} unit={depthUnitOf(data.settings.depthUnit)} />
      )}
      {hasDepth && depthOn && <DepthLegend range={data.settings.depthRange ?? null} unit={depthUnitOf(data.settings.depthUnit)} />}
    </div>
  );
```

6. Add the `DepthReadout` component (near `DepthLegend`):
```tsx
// DepthReadout shows the surveyed depth under the pointer (top-center, clear of the left action
// overlay + the two bottom legends). undefined depthM = not probed yet; null = off-coverage.
function DepthReadout({ depthM, unit }: { depthM: number | null | undefined; unit: DepthUnit }) {
  const body =
    depthM === undefined ? (
      <span className="text-slate-400">Move over the water to read depth</span>
    ) : depthM === null ? (
      <span className="text-slate-400">No depth data</span>
    ) : (
      <span className="font-semibold text-slate-800">{formatDepth(depthM, unit)}</span>
    );
  return (
    <div className="absolute top-4 left-1/2 -translate-x-1/2 z-10 rounded-xl bg-white/90 shadow px-4 py-2 text-sm text-slate-600 pointer-events-none">
      <span className="text-slate-500 mr-2">Depth at low tide:</span>
      {body}
    </div>
  );
}
```

> `metersToUnit` stays imported (used by `DepthLegend`); `formatDepth` is the new use. If the linter flags an unused import, keep only what's referenced.

- [ ] **Step 2: Pass `depthProbe` from `Harbor`**

In `web/src/pages/Harbor.tsx`, add a probe callback and pass it to `<MapView>`:

```tsx
  // Live depth-on-hover probe: server-authoritative depth-below-MLLW at a point (meters), or
  // null off-coverage. Always passed; MapView only shows the readout when a survey exists.
  const depthProbe = useCallback(async (lng: number, lat: number): Promise<number | null> => {
    const { data: res } = await api.GET("/map/depth-at", { params: { query: { lng, lat } } });
    return res?.depthM ?? null;
  }, []);
```

Then add `depthProbe={depthProbe}` to the `<MapView ... />` props.

- [ ] **Step 3: Verify build + existing tests**

Run: `pnpm --filter web build && pnpm --filter web test -- Harbor`
Expected: build clean; `Harbor.test.tsx` still passes (MapView is mocked/carve-out — the new optional prop doesn't break it). If `Harbor.test.tsx` asserts MSW handlers, the new `/map/depth-at` call only fires on map mousemove (not in jsdom), so no new handler is required; if a test does trigger it, add a permissive MSW handler returning `{ depthM: null }`.

- [ ] **Step 4: Manual smoke (carve-out)**

`harbor start`, open a tenant map with a survey → a top-center "Depth at low tide: N ft" readout tracks the pointer; over unsurveyed water it reads "No depth data". On a tenant with no survey, the readout is absent.

- [ ] **Step 5: Commit**

```bash
git add web/src/map/MapView.tsx web/src/pages/Harbor.tsx
git commit -m "feat(web): live depth-on-hover readout on the public map"
```

---

## Task 9: Frontend — drag-to-place (auto-drop + live drag)

**Files:**
- Modify: `web/src/map/MapView.tsx` (auto-drop effect, live `drag` handler, `draggingRef` guard)

- [ ] **Step 1: Add the auto-drop effect**

In `web/src/map/MapView.tsx`, add after the cursor effect (Task 7). It drops a pin at the live map center when apply mode starts and there's no candidate yet — flowing through the existing `onPick` path so `Harbor` validates it:

```tsx
  // Auto-drop a draggable placement pin when apply mode starts with no candidate yet, so the
  // user can immediately drag it (no discrete click). Uses the live map center (which only
  // MapView knows). Clicking elsewhere still moves the pin via the onPick click handler.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    if (applyMode && !candidate && onPickRef.current) {
      const c = map.getCenter();
      onPickRef.current({ kind: "point", lng: c.lng, lat: c.lat });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyMode]);
```

> Note: depends on `applyMode` only (not `candidate`) so it fires once on entering apply mode, not every candidate change. `onPickRef` already exists.

- [ ] **Step 2: Add the `draggingRef` guard + live `drag` handler to the candidate effect**

In the candidate marker effect (~line 139), make three changes:

1. Add a dragging ref near the other refs (top of component):
```tsx
  // True while the user is actively dragging the candidate pin — suppresses the effect's
  // setLngLat (the pointer owns the marker position) and lets the drag handler drive the circle.
  const draggingRef = useRef(false);
  // Latest radius for live circle redraws during a drag (the throttled validate updates it).
  const candidateRadiusRef = useRef<number | undefined>(undefined);
  candidateRadiusRef.current = candidate?.radiusM;
```

2. In the marker-creation branch, replace the `dragend`-only handler with `dragstart`/`drag`/`dragend`:
```tsx
      if (!m) {
        m = new maplibregl.Marker({ draggable: true, color }).setLngLat([candidate.lng, candidate.lat]).addTo(map);
        m.on("dragstart", () => { draggingRef.current = true; });
        // Live throttled re-validate as the pin moves (server validity/radius/depth catch up).
        const throttledMove = trailingThrottle((lng: number, lat: number) => {
          onCandidateMoveRef.current?.(lng, lat);
        }, 120);
        m.on("drag", () => {
          const ll = m!.getLngLat();
          // Smooth: redraw the swing circle locally every frame from the last known radius.
          const r = candidateRadiusRef.current;
          const circle = r ? circlePolygon(ll.lng, ll.lat, r) : null;
          upsertSource(map, "candidate-circle", { type: "FeatureCollection", features: circle ? [circle] : [] });
          throttledMove(ll.lng, ll.lat);
        });
        m.on("dragend", () => {
          draggingRef.current = false;
          const ll = m!.getLngLat();
          onCandidateMoveRef.current?.(ll.lng, ll.lat); // final exact position
        });
        candidateMarkerRef.current = m;
      } else {
        // Don't fight the pointer mid-drag: only reposition from props when NOT dragging.
        if (!draggingRef.current) m.setLngLat([candidate.lng, candidate.lat]);
        m.getElement().querySelectorAll("svg path[fill]").forEach((p) => p.setAttribute("fill", color));
      }
```

> The existing circle-source upsert at the bottom of the effect still runs on prop changes; during a drag it harmlessly re-renders the same (or freshly validated) circle. The local `drag` redraw keeps it smooth between throttled validations.

- [ ] **Step 3: Verify build + tests**

Run: `pnpm --filter web build && pnpm --filter web test`
Expected: build clean; full web suite green (MapLibre drag is the carve-out; `throttle` + existing page tests pass).

- [ ] **Step 4: Manual smoke (carve-out)**

`harbor start`, tenant map → "Get a mooring": a pin appears at center immediately; drag it → the swing circle follows smoothly and recolors green/red as validity updates; the depth readout + `ApplyPanel`'s "shallowest in your swing" update as you drag; releasing re-validates the exact spot. Clicking elsewhere jumps the pin there.

- [ ] **Step 5: Commit**

```bash
git add web/src/map/MapView.tsx
git commit -m "feat(web): drag-to-place mooring — auto-drop pin + live drag updates"
```

---

## Task 10: Docs — update CLAUDE.md (convention #12)

**Files:**
- Modify: `CLAUDE.md` (Geospatial / maps section)

- [ ] **Step 1: Document the endpoint + behaviors**

In the Geospatial / maps section of `CLAUDE.md`, add concise notes (match the surrounding terse style):
- Under the `GET /api/v1/map` / depth-tiles area: a new **public `GET /map/depth-at?lng=&lat=`** (tenant-required, no auth, strict-gen JSON handler) → `{ depthM }` (meters below MLLW, `low_water_offset − elevation` via `ST_Value`; null = no survey / off-coverage), backing the live hover readout. Backed by `spatial.DepthAtPoint` + the `DepthAtPoint` query.
- Under the web map section: the **live depth-on-hover readout** (`MapView.DepthReadout`, top-center, shown whenever `hasDepthSurvey`; "No depth data" off-coverage; throttled pointer probe via `lib/throttle.ts` `trailingThrottle`, latest-wins), the **crosshair apply cursor**, and the **drag-to-place** flow (auto-dropped pin at map center on entering apply mode + live swing-circle/validity/depth updates while dragging, guarded by `draggingRef`).

- [ ] **Step 2: Final full gate**

Run:
```bash
cd backend && go test ./... -timeout 300s
cd .. && pnpm --filter web test && pnpm --filter web build
```
Expected: all green (per convention #17's gate).

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: document /map/depth-at + crosshair/depth-hover/drag-to-place map UX"
```

---

## Done criteria

- `GET /api/v1/map/depth-at` returns the surveyed depth at a point (null off-coverage / no survey; 404 at apex), covered by `TestDepthAtE2E` and the cross-tenant isolation gate stays green.
- The tenant map shows a crosshair while placing, a top-center live depth readout (when a survey exists), and an auto-dropped pin that updates the swing circle/validity/depth live as it's dragged.
- `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build` all pass.
- CLAUDE.md documents the endpoint and the three UX behaviors.
