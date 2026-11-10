# Plan: change town without a reload, frame the active towns, and show each town's harbor at the root

Date: 2026-11-06. Branch: `town-map` (worktree
`/Users/arelenglish/.config/superpowers/worktrees/harbor_master/town-map`, head `724b9b0`).
Spec: `docs/superpowers/specs/2026-11-06-town-map-and-landing-design.md`.

**Goal.** Three parts, in this build order:

1. **Part 2 (first):** `GET /auth/memberships` gives `hasActivity` for each membership. The root
   map (`Region`) starts framed on the towns where the person holds a permit or an
   application. With none, it shows all of New England.
2. **Part 1:** a move to another town (or to the root) is a client move through
   `switchContext`. It does not load a new document. This is the spec's phase (b) "context
   above the router", without `MapFrame`.
3. **Part 3:** at zoom 11 or more, the root map draws the harbor of each linked town in view
   (at most six). A click on a mooring, an inventory dot or approved water of that town opens
   that town at the correct page, with no reload.

**Architecture.**

- The context (the root, or one town) becomes a small store in `web/src/tenant/context.ts`.
  `currentSlug()` and `currentBasePath()` read it at call time. The module constants
  `tenantSlug` and `basePath` are removed, so a stale read becomes a type error.
- `ContextShell` (new, `web/src/tenant/ContextShell.tsx`) reads the store with
  `useSyncExternalStore`. It renders `FlashProvider`, then
  `<BrowserRouter key={slug ?? "root"} basename=…>`, then `App` (`TenantThemeProvider` →
  `AuthProvider` → routes). A change of town remounts the router and every provider under it.
- `switchContext(href)` pushes the address and dispatches `popstate`. `ContextShell` and React
  Router both listen to `popstate`, so Back and Forward across towns use the same path.
- The shared `api` client becomes a `Proxy` over `clientFor(currentSlug())`. Its 105 importers
  do not change.
- The region map draws other towns through the same `renderHarborLayers`, with a layer-id
  prefix `t:<slug>:`. One pure function (`regionDestination`) turns a click on a prefixed layer
  into `{ slug, path }`.

**Tech stack.** Go 1.x with pgx and sqlc, Postgres and PostGIS, golang-migrate, oapi-codegen
(`make generate`). React 19, React Router 8 (`BrowserRouter`), MapLibre 6, openapi-fetch
(`@harbor/core`). Tests: Go against real PostGIS (`testutil.RequirePostgis`). Web: Vitest, RTL
and MSW, with the MapLibre fake `web/src/test/maplibreMock.ts`. Gate: `scripts/check.sh`.

**What this plan does NOT build (deferred, with the reasons).**

- **`MapFrame` and `useFrameMap` (the persistent map).** None of the three parts needs it. The
  town home keeps its own `HarborMap`. After a switch, the town map is created again at the
  focus point. The spec's "the map flies there" becomes "the town map opens there". The frame
  is a large change to `Harbor.tsx` and to the visibility of the pages. Keep it for its own
  task after this work (open decision D1). **Built on 2026-11-10** (D1 decided: build it): see
  `docs/architecture/maps.md`, "One map".
- **`/about` and the region map for a signed-out visitor.** The spec puts them in phase (b) with
  the frame. The user said to keep `Landing` at `/` for a signed-out visitor for now, and no part
  needs the move. Signed out at `/` still shows `Landing`. Part 3 therefore shows the other
  towns' harbors only to a signed-in person (D2).
- **`PUT /admin/towns/{geoid}`** (a super admin sets the website of a town that does not use
  HarborMaster). It is phase (c) in the spec, but it is not in the three parts (D7).

---

## File map

### Backend and contract (part 2)

| File | Change |
|---|---|
| `backend/migrations/0110_identity_memberships_activity.up.sql` | new: replace `identity_memberships()` with a `has_activity` column |
| `backend/migrations/0110_identity_memberships_activity.down.sql` | new: restore the 0106 shape |
| `backend/internal/db/migrate_0110_test.go` | new: two towns; as `harbor_app`; only the passed identity's rows; down and up |
| `backend/internal/db/schema.sql` | regenerated (`make schema`): the md5 of `identity_memberships(uuid)` changes |
| `backend/internal/auth/service.go` | `MembershipRow.HasActivity`; `ListMemberships` selects `has_activity` |
| `backend/internal/api/auth_chooser_handlers.go` | `Membership{… HasActivity: r.HasActivity}` |
| `backend/internal/api/auth_e2e_test.go` | `TestAuthChooser`: `hasActivity` false, then true after an application |
| `openapi/openapi.yaml` | `Membership.hasActivity` (required boolean) |
| `backend/internal/api/gen.go`, `packages/core/src/…` | regenerated (`make generate`) |

### Web, part 2

| File | Change |
|---|---|
| `web/src/lib/geoBounds.ts` (+ `.test.ts`) | new: `bboxOf`, `unionBbox`, `bboxIntersects`, `activityBounds` |
| `web/src/map/HarborMap.tsx` | prop `fit`; `onViewChange` also gives `bounds` |
| `web/src/test/maplibreMock.ts` | `FakeMap.fitBounds`, `FakeMap.getBounds` |
| `web/src/pages/Region.tsx` (+ test) | frames on the active towns |
| `web/src/auth/landing.test.ts`, `pages/ChooseMunicipality.test.tsx`, `pages/Login.test.tsx` | fixtures get `hasActivity` |

### Web, part 1

| File | Change |
|---|---|
| `web/src/tenant/context.ts` (+ `.test.ts`) | new: the context store, `switchContext`, `contextHref` |
| `web/src/tenant/ContextShell.tsx` (+ `.test.tsx`) | new: providers above the keyed router |
| `web/src/tenant/ContextLink.tsx` | new: an anchor to another context that moves with `switchContext` |
| `web/src/tenant/base.ts` | remove `tenantSlug` and `basePath` constants; new comment |
| `web/src/auth/csrf.ts` | `clientFor`, `api` as a proxy, middleware reads `currentBasePath()` |
| `web/src/tenant/TenantThemeProvider.tsx` | client by `slug`; reset `--brand` at the root |
| `web/src/lib/appBase.ts`, `auth/guards.tsx`, `nav/ResidentBar.tsx`, `map/layerPrefs.ts`, `pages/ChooseMunicipality.tsx`, `App.tsx` | read `currentSlug()` or `currentBasePath()` (or `useContextSlug()`) |
| `web/src/main.tsx` | renders `ContextShell` |
| `web/src/App.tsx` | no `FlashProvider`; `useContextSlug()` |
| `web/src/auth/LeaveFor.tsx`, `auth/safeNext.ts` | `switchContext` instead of `location.assign` |
| `web/src/pages/Region.tsx`, `ChooseMunicipality.tsx`, `Municipalities.tsx`, `Municipality.tsx`, `tenant/NoSuchMunicipality.tsx`, `nav/ResidentBar.tsx` | cross-context links through `ContextLink` and `switchContext` |
| `web/src/map/useMapData.ts` | the store also carries the slug |
| `web/src/auth/AuthProvider.tsx` | ends the Stripe Connect sessions on unmount |
| `web/src/test/server.ts`, `test/setup.ts`, `test/renderWithProviders.tsx` | read the context; reset it after each test; stub `scrollTo` |
| `web/src/lib/appBase.test.ts` | two new guard tests |
| `web/src/App.town.test.tsx`, `tenant/base.root.test.ts`, `lib/errorReporter.test.tsx` | use the functions |
| `web/src/auth/guards.test.tsx`, `auth/unauthorized.test.tsx`, `pages/*.test.tsx` that use `stubLocation` | expect `replace` where `LeaveFor` now replaces |

### Web, part 3

| File | Change |
|---|---|
| `web/src/map/harborLayers.ts` | `layerId`, `HARBOR_LAYER_NAMES`, `HARBOR_SOURCE_NAMES`, `opts.prefix`, `removeHarborLayers` |
| `web/src/map/layerToggles.ts` | `applyInventoryFilters` and `applyMooringStatusFilter` take a prefix |
| `web/src/inventory/mapLayer.ts` | features carry `treeSlug`; `withInventory(data, list)` |
| `web/src/pages/Harbor.tsx` | uses `withInventory`; reads `?mooring=` |
| `web/src/map/HarborMap.tsx` | props `openMooring`, `others`; the region click step |
| `web/src/map/regionClick.ts` (+ test) | new: `townPrefix`, `prefixSlug`, `regionDestination` |
| `web/src/map/clickTarget.ts` (+ test) | the step `other-town` |
| `web/src/map/useRegionTowns.ts` (+ test) | new: loads the towns in view, at most six |
| `web/src/map/useTownLayers.ts`, `map/featureStyles.ts` | the linked fill fades from zoom 10 to 12 |
| `web/src/pages/Region.tsx` (+ test) | wires `others` and the clicks |
| `docs/design-system/tokens.json`, `docs/design-system/README.md` | the fade of the town fill |

### Docs (each task names its own)

`docs/architecture/auth.md`, `docs/architecture/maps.md`, `docs/architecture/overview.md`,
`docs/superpowers/specs/2026-11-06-town-map-and-landing-design.md` (status lines),
`docs/design-system/`, `dev.local/HANDOFF.md`. No route changes, so `routeTable` in
`backend/internal/webui/embed.go` does not change (D2 keeps `/about` out).

---

## Before the first task

```bash
cd /Users/arelenglish/.config/superpowers/worktrees/harbor_master/town-map
git status --short --branch
git fetch origin
git rebase origin/staging        # only unpushed branch commits; the branch holds phase (a)
ls backend/migrations | tail -4  # confirm 0110 is still free on origin/staging and on this branch
```

If another branch took `0110` on `origin/staging`, use the next free number. Change the file
names, the test name and `m.Migrate(…)` numbers in Task 1 to match.

---

## Task 1 — `hasActivity` on each membership (backend and contract)

**Why first:** it is small, it is independent, and the contract change is additive.

### Tests first

`backend/internal/db/migrate_0110_test.go`. Model it on `migrate_0106_test.go` and
`migrate_0109_test.go`. It uses `depthMigrator`, and it reads the function as `harbor_app`
(`testutil.AppDSN`), because the point is that the NOBYPASSRLS role gets the rows through the
SECURITY DEFINER function.

```go
// Migration 0110: identity_memberships() returns has_activity: the identity holds a permit or
// an application in that town. Two towns prove that it reads only the passed identity's rows.
func TestMigration0110MembershipActivity(t *testing.T) {
	ctx := context.Background()
	dsn := testutil.RequirePostgis(t)
	m, closeM := depthMigrator(t, dsn)
	defer closeM()
	if err := m.Migrate(110); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 110: %v", err)
	}
	super, _ := pgxpool.New(ctx, dsn) // t.Fatal on err
	defer super.Close()

	// Town A and town B. Ann is a member of both. Bob is a member of B only.
	// Ann has an application in A. Bob has a permit in B. Ann has nothing in B.
	a := insertTenant(t, super, "m110a", "A town")
	b := insertTenant(t, super, "m110b", "B town")
	ann := insertIdentity(t, super, "ann@m110.io")
	bob := insertIdentity(t, super, "bob@m110.io")
	annA := insertUser(t, super, a, ann, "ann@m110.io")
	_ = insertUser(t, super, b, ann, "ann@m110.io")
	bobB := insertUser(t, super, b, bob, "bob@m110.io")
	ptA := insertPermitType(t, super, a) // WITH g AS (INSERT INTO gl_codes …) INSERT INTO permit_types …
	ptB := insertPermitType(t, super, b)
	exec(t, super, `INSERT INTO permit_applications (tenant_id,user_id,permit_type_id,application_number,status)
		VALUES ($1,$2,$3,1,'submitted')`, a, annA, ptA)
	exec(t, super, `INSERT INTO permits (tenant_id,holder_user_id,permit_type_id,status)
		VALUES ($1,$2,$3,'active')`, b, bobB, ptB)

	app, _ := pgxpool.New(ctx, testutil.AppDSN(t, dsn)) // the app role, no tenant set
	defer app.Close()
	got := activity(t, app, ann) // map[slug]bool from SELECT slug, has_activity FROM identity_memberships($1)
	if len(got) != 2 || !got["m110a"] || got["m110b"] {
		t.Fatalf("ann: want m110a=true m110b=false, got %v", got)
	}
	if g := activity(t, app, bob); len(g) != 1 || !g["m110b"] {
		t.Fatalf("bob: want only m110b=true, got %v", g)
	}
	// A permit counts on its own (no application): give Ann a permit in B.
	exec(t, super, `INSERT INTO permits (tenant_id,holder_user_id,permit_type_id,status)
		SELECT $1, u.id, $2, 'expired' FROM users u WHERE u.tenant_id=$1 AND u.identity_id=$3`, b, ptB, ann)
	if g := activity(t, app, ann); !g["m110b"] {
		t.Fatalf("a permit of any status must count, got %v", g)
	}

	// Down restores the 0106 shape (no has_activity); up again works.
	if err := m.Migrate(109); err != nil {
		t.Fatalf("down: %v", err)
	}
	if _, err := super.Exec(ctx, `SELECT has_activity FROM identity_memberships($1)`, ann); err == nil {
		t.Fatal("down must remove has_activity")
	}
	if err := m.Migrate(110); err != nil {
		t.Fatalf("up again: %v", err)
	}
}
```

Write the small helpers (`insertTenant`, `insertIdentity`, `insertUser`, `insertPermitType`,
`exec`, `activity`) in the same file, unless `internal/db` tests already have them. Search
first: `grep -n "^func " backend/internal/db/*_test.go`.

`backend/internal/api/auth_e2e_test.go`, in `TestAuthChooser`. Add `HasActivity bool
\`json:"hasActivity"\`` to the decoded membership. Assert `false` after registration. Then
insert an application for that member with `e.superDSN` (a `pgxpool` on the superuser, as
other tests in the file do). Read the endpoint again and assert `true`.

### Implementation

`backend/migrations/0110_identity_memberships_activity.up.sql`:

```sql
-- identity_memberships() also returns has_activity: the identity holds a permit (any status) or
-- an application (any status) in that town. The root map frames those towns (spec 2026-11-06,
-- section 5). permits and permit_applications force row-level security. The function's owner
-- (the migration superuser) bypasses it, and the function returns only the passed identity's
-- rows, so it stays safe. A RETURNS TABLE change needs DROP, not CREATE OR REPLACE.
-- The old Go code selects named columns, so it keeps working while the new code deploys.
DROP FUNCTION IF EXISTS identity_memberships(uuid);
CREATE FUNCTION identity_memberships(p_identity_id uuid)
RETURNS TABLE (tenant_id uuid, slug text, name text, role text, has_activity boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.tenant_id, t.slug, t.name, u.role,
         EXISTS (SELECT 1 FROM permits p
                  WHERE p.tenant_id = u.tenant_id AND p.holder_user_id = u.id)
      OR EXISTS (SELECT 1 FROM permit_applications a
                  WHERE a.tenant_id = u.tenant_id AND a.user_id = u.id)
  FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE u.identity_id = p_identity_id AND u.status = 'active'
  ORDER BY t.name;
$$;
REVOKE ALL ON FUNCTION identity_memberships(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity_memberships(uuid) TO harbor_app;
```

The down file is the up half of `0106_one_host.up.sql`, section 1, word for word (the four
columns, `REVOKE`, `GRANT`). The indexes `idx_permits_holder` and
`idx_mooring_applications_user` already serve both `EXISTS`.

`backend/internal/auth/service.go`: add `HasActivity bool` to `MembershipRow`. Change the query
to `SELECT tenant_id, slug, name, role, has_activity FROM identity_memberships($1)` and scan
`&m.HasActivity`. Update the comment (it says migration 0051; say 0110).
`feed_people.go` uses only the tenant fields, so it does not change.

`openapi/openapi.yaml`, `Membership`:

```yaml
    Membership:
      type: object
      required: [tenantId, slug, name, role, hasActivity]
      properties:
        tenantId: { type: string, format: uuid }
        slug: { type: string }
        name: { type: string }
        role: { type: string, description: "admin | user" }
        hasActivity: { type: boolean, description: "the identity holds a permit or an application (any status) in this municipality; the root map frames these towns" }
```

`auth_chooser_handlers.go`: `Membership{TenantId: r.TenantID, Slug: r.Slug, Name: r.Name,
Role: r.Role, HasActivity: r.HasActivity}`.

The TypeScript type now requires `hasActivity`. Add `hasActivity: false` to each membership
fixture in `web/src/auth/landing.test.ts`, `web/src/pages/ChooseMunicipality.test.tsx` and
`web/src/pages/Login.test.tsx` (`grep -rn "tenantId:" web/src --include='*.test.*'`), so
`tsc` stays green.

### Commands

```bash
make generate && make schema
cd backend && go test ./internal/db/ -run 'TestMigration0110|TestMigration0106|TestSchema' -count=1
cd backend && go test ./internal/api/ -run TestAuthChooser -count=1
pnpm --filter web exec tsc --noEmit -p .
git add backend/migrations/0110_* backend/internal/db/migrate_0110_test.go backend/internal/db/schema.sql \
  backend/internal/auth/service.go backend/internal/api/auth_chooser_handlers.go backend/internal/api/auth_e2e_test.go \
  backend/internal/api/gen.go openapi/openapi.yaml packages/core web/src/auth/landing.test.ts \
  web/src/pages/ChooseMunicipality.test.tsx web/src/pages/Login.test.tsx docs/architecture/auth.md
git commit   # then scripts/check.sh before any push
```

Migration 0106's test calls `m.Migrate(106)` at its end. That still works: golang-migrate goes
down to 106 only when the test asks for it. Check that `TestMigration0106OneHost` and every
other test that reads `identity_memberships` still pass.

### Docs

`docs/architecture/auth.md`: in the chooser bullet, `GET /auth/memberships` returns
`hasActivity` for each municipality. In the bullet on the SECURITY DEFINER function, say that
migration 0110 added `has_activity` and that it reads `permits` and `permit_applications`.

### Commit

```
feat(auth): each membership says if the person has a permit or an application there

Migration 0110 replaces identity_memberships() with a has_activity column. A test with two
towns proves that the function returns only the passed identity's rows. GET /auth/memberships
returns hasActivity for each municipality.

Refs #263

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## Task 2 — The root map frames the active towns (web)

### Tests first

`web/src/lib/geoBounds.test.ts` (pure):

- `bboxOf` of a Polygon, a MultiPolygon and a Point.
- `unionBbox` of two boxes; of an empty list is `null`.
- `bboxIntersects` is true for an overlap and for a touch, and false for boxes apart.
- `activityBounds(towns, memberships)` uses only the towns whose `properties.slug` is a
  membership with `hasActivity`. It returns `null` when no membership has activity, and `null`
  when the active slug has no town on the map (a municipality with no `town_geoid`).

`web/src/pages/Region.test.tsx` (root context through `apex: true`; MSW `*/api/v1/towns` and
`*/api/v1/auth/memberships`):

- "frames the towns where the person is active": memberships `provincetown` (`hasActivity:
  true`) and `truro` (`false`). Expect `mapMock.last().fitted` to be the box of the
  Provincetown feature only, with `maxZoom` 12.
- "stays on New England with no activity": every `hasActivity: false`. Expect no `fitBounds`
  and the start view `[-70.9, 43.2]`, zoom 6.
- "does not move a map the person already dragged": fire `dragstart` before the memberships
  answer (use a deferred MSW handler). Expect no `fitBounds`.

`web/src/map/HarborMap.test.tsx`: "`onViewChange` gives the bounds". Fire `moveend`. Expect
`{ lng, lat, zoom, bounds: [w, s, e, n] }`.

### Implementation

`web/src/lib/geoBounds.ts`:

```ts
// A box is [west, south, east, north] in degrees.
export type Bbox = [number, number, number, number];

// bboxOf returns the box of a Point, a Polygon or a MultiPolygon, or null for another shape.
export function bboxOf(g: GeoJSON.Geometry | null | undefined): Bbox | null {
  const pts: number[][] =
    g?.type === "Point" ? [g.coordinates]
    : g?.type === "Polygon" ? g.coordinates.flat()
    : g?.type === "MultiPolygon" ? g.coordinates.flat(2)
    : [];
  if (pts.length === 0) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) { w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y); }
  return [w, s, e, n];
}
export function unionBbox(boxes: (Bbox | null)[]): Bbox | null { /* min of w,s; max of e,n; null when none */ }
export function bboxIntersects(a: Bbox, b: Bbox): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}
// activityBounds frames the towns where the person holds a permit or an application.
export function activityBounds(towns: GeoJSON.FeatureCollection | null, ms: { slug: string; hasActivity: boolean }[]): Bbox | null {
  const active = new Set(ms.filter((m) => m.hasActivity).map((m) => m.slug));
  if (!towns || active.size === 0) return null;
  return unionBbox(towns.features.filter((f) => active.has(String(f.properties?.slug ?? ""))).map((f) => bboxOf(f.geometry)));
}
```

`web/src/test/maplibreMock.ts`, `FakeMap`:

```ts
fitted: { bounds: unknown; options: unknown } | null = null;
fitBounds(bounds: [[number, number], [number, number]], options?: unknown) {
  this.fitted = { bounds, options };
  this.center = { lng: (bounds[0][0] + bounds[1][0]) / 2, lat: (bounds[0][1] + bounds[1][1]) / 2 };
  return this;
}
getBounds() {
  const { lng, lat } = this.center; const d = 360 / 2 ** (this.zoom + 1);
  return { getWest: () => lng - d, getSouth: () => lat - d / 2, getEast: () => lng + d, getNorth: () => lat + d / 2 };
}
```

Reset `fitted` in `mapMock.reset()` if the fake keeps maps across tests.

`web/src/map/HarborMap.tsx`:

- New prop: `fit?: Bbox | null` — "Frame these bounds once, when they first arrive, unless the
  person already moved the map."
- In the click effect, add `map.on("dragstart", onDrag)` that sets `movedRef.current = true`.
- New effect:

```ts
const fittedRef = useRef(false);
const movedRef = useRef(false);
useEffect(() => {
  const map = mapRef.current;
  const f = props.fit;
  if (!map || !ready || !f || fittedRef.current || movedRef.current) return;
  fittedRef.current = true;
  map.fitBounds([[f[0], f[1]], [f[2], f[3]]], { padding: 48, maxZoom: 12, duration: 0 });
}, [mapRef, ready, props.fit]);
```

- `onViewChange` gets `bounds: Bbox` from `map.getBounds()` (the `moved` handler). The type
  becomes `{ lng; lat; zoom; bounds: Bbox }`. `LocationPicker` ignores the new field.

`web/src/pages/Region.tsx`: read `useAuth().fetchMemberships()` once on mount, as
`ChooseMunicipality` does. Compute `const fit = useMemo(() => activityBounds(towns, memberships
?? []), [towns, memberships])`. Pass `fit={fit}`. Update the comment at the top.

### Commands

```bash
pnpm --filter web exec vitest run src/lib/geoBounds.test.ts src/pages/Region.test.tsx src/map/HarborMap.test.tsx src/map/LocationPicker
pnpm --filter web exec tsc --noEmit -p .
```

### Docs

- `docs/architecture/maps.md`, the "map of the towns at the root" bullet: the map starts on New
  England, then frames the union of the boundaries of the towns where the person has
  `hasActivity` (`lib/geoBounds.ts`, `HarborMap` `fit`, max zoom 12, only once, not after a
  drag).
- The spec, section 5: replace "The frame to fit the towns of a person (with `hasActivity`,
  below) is not built yet" with "Built on <date>: migration 0110, `hasActivity`, and `Region`
  frames those towns."

### Commit

```
feat(map): the root map frames the towns where the person is active

Region reads GET /auth/memberships and frames the union of the boundaries of the towns with
hasActivity. With none, it stays on New England. The frame happens once and never after a drag.

Refs #263

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## Task 3 — The context is read at call time (no behavior change)

This task removes every module constant that is computed once from `window.location`. It keeps
one `BrowserRouter` in `main.tsx`. The app does exactly what it does today, and the gate stays
green. Task 4 adds the switch.

### The inventory of stale reads (from `grep -rnE "\bbasePath\b|\btenantSlug\b"` and `createApiClient`)

| Where | Today | After |
|---|---|---|
| `tenant/base.ts:26-27` | `export const tenantSlug`, `basePath` | removed; the store is in `tenant/context.ts` |
| `auth/csrf.ts:9` | `export const api = createApiClient(\`${basePath}/api/v1\`)` | `api` is a `Proxy` over `clientFor(currentSlug())` |
| `auth/csrf.ts:74` | `startsWith(\`${basePath}/api/v1/admin/inventory\`)` | `currentBasePath()` at call time |
| `auth/csrf.ts:89` | `apiFor(null)` returns the module `api` | `apiFor(town)`: a valid town → `clientFor(town)`; else `clientFor(currentSlug())` (the same meaning as today) |
| `tenant/TenantThemeProvider.tsx:8` | its own module client | `clientFor(slug)` inside the effect |
| `tenant/TenantThemeProvider.tsx:20` | `slug = tenantSlug` default | `slug = useContextSlug()` |
| `lib/appBase.ts:12,16` | `basePath` | `currentBasePath()` |
| `auth/guards.tsx:15-16` | `basePath` | `currentBasePath()` |
| `nav/ResidentBar.tsx:28,175` | `basePath + pathname + search` | `currentBasePath() + …` |
| `map/layerPrefs.ts:12` | `slug = tenantSlug` | `slug = currentSlug()` |
| `pages/ChooseMunicipality.tsx:145` | `if (tenantSlug)` | `if (useContextSlug())` |
| `App.tsx:83,110-114` | `basePath`, `tenantSlug` | `currentBasePath()`, `useContextSlug()` |
| `main.tsx:18` | `basename={basePath \|\| "/"}` | `currentBasePath() \|\| "/"` (Task 4 replaces it) |
| `map/useMapData.ts:54` | one module `store` | the store carries `slug`; a store of another town is dropped (insurance) |
| `test/server.ts:16` | `basePath` | `currentBasePath()` (the same value when the file loads) |

The other `window.location` reads are at call time and stay: `lib/errorReporter.ts`,
`lib/appBase.ts` (`origin`, `host`), `auth/LeaveFor.tsx`, `auth/safeNext.ts`,
`permitform/ApplyQuickForm.tsx:286` (inside JSX).

### Tests first

`web/src/tenant/context.test.ts` (town project, jsdom at `/provincetown/`):

- `currentSlug()` is `"provincetown"` and `currentBasePath()` is `"/provincetown"` at load.
- After `history.pushState(null, "", "/gloucester/apply")` and `syncContextFromLocation()`,
  `currentSlug()` is `"gloucester"` and a subscriber was called once. A second sync with the
  same path does not call the subscriber.
- At `/towns` (a reserved segment) the slug is `null` and the base path is `""`.
- `contextHref("gloucester", "/?mooring=m1")` is `"/gloucester/?mooring=m1"`;
  `contextHref(null, "/towns")` is `"/towns"`.

`web/src/auth/csrf.test.ts`: a new case. With the context moved to `gloucester` (pushState +
sync), `api.GET("/tenant")` hits `/gloucester/api/v1/tenant` (MSW records the URL). A `POST`
through `api` in `gloucester` sends `X-CSRF-Token`. Then move back.

`web/src/lib/appBase.test.ts`: two new guard tests.

```ts
// The ONLY files that read the page's path to find the town. Every other file asks
// tenant/context.ts at call time, so a change of town never leaves a stale town behind.
const PATH_ALLOWED = new Set(["tenant/context.ts", "lib/errorReporter.ts", "permitform/ApplyQuickForm.tsx"]);
it("reads the town from the path only in tenant/context.ts", () => {
  const bad = app().filter(([p, t]) => /window\.location\.pathname/.test(t) && !PATH_ALLOWED.has(p)).map(([p]) => p);
  expect(bad).toEqual([]);
});
// The ONLY file that creates an API client: one client per town, all with the CSRF middleware.
it("creates API clients only in auth/csrf.ts", () => {
  const bad = app().filter(([p, t]) => /createApiClient\(/.test(t) && p !== "auth/csrf.ts").map(([p]) => p);
  expect(bad).toEqual([]);
});
```

Remove `tenant/TenantThemeProvider.tsx` from `API_LITERAL_ALLOWED`: it no longer spells
`/api/v1`.

`web/src/tenant/base.root.test.ts`: use `currentSlug()` and `currentBasePath()`.
`web/src/App.town.test.tsx`: use `currentBasePath()`. `web/src/lib/errorReporter.test.tsx`: the
same.

### Implementation

`web/src/tenant/context.ts` (new). The store part only; Task 4 adds `switchContext`:

```ts
import { createContext, useContext } from "react";
import { tenantSlugFromPath } from "./base";

// The context of the app: the root (null) or one town (its slug). It is read from the first
// path segment when the app loads, and again after each move (ContextShell, switchContext).
// Every module asks for it at call time. Nothing keeps a copy, so a change of town without a
// page load never leaves a stale town behind (lib/appBase.test.ts guards it).
let current: string | null = typeof window === "undefined" ? null : tenantSlugFromPath(window.location.pathname);
const listeners = new Set<() => void>();

export function currentSlug(): string | null { return current; }
export function currentBasePath(): string { return current ? `/${current}` : ""; }

export function subscribeContext(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

// syncContextFromLocation reads the context from the address again and tells the subscribers
// when it changed.
export function syncContextFromLocation(): void {
  const next = tenantSlugFromPath(window.location.pathname);
  if (next === current) return;
  current = next;
  for (const fn of listeners) fn();
}

// contextHref is the address of `path` (an app path such as "/apply") in a context.
export function contextHref(slug: string | null, path = "/"): string {
  return slug ? `/${slug}${path}` : path;
}

// The context of the router that renders a component. ContextShell provides it. Without a
// shell (the page tests), it is the store's value.
export const ContextSlugCtx = createContext<string | null | undefined>(undefined);
export function useContextSlug(): string | null {
  const v = useContext(ContextSlugCtx);
  return v === undefined ? currentSlug() : v;
}
```

`web/src/auth/csrf.ts`:

```ts
type ApiClient = ReturnType<typeof createApiClient>;
const clients = new Map<string, ApiClient>(); // key: the slug, or "" for the root

// clientFor returns the API client of one context, created once, with the CSRF middleware.
export function clientFor(slug: string | null): ApiClient {
  const key = slug && SLUG.test(slug) ? slug : "";
  let c = clients.get(key);
  if (!c) {
    c = createApiClient(key ? `/${key}/api/v1` : "/api/v1");
    c.use(middleware);
    clients.set(key, c);
  }
  return c;
}

// The shared client: the API of the current context, chosen at each call. 105 files import it.
export const api: ApiClient = new Proxy({} as ApiClient, {
  get(_t, prop) {
    const c = clientFor(currentSlug());
    const v = Reflect.get(c, prop, c);
    return typeof v === "function" ? v.bind(c) : v;
  },
});

// apiFor: a valid town → that town's client; otherwise the current context (the old meaning).
export function apiFor(town: string | null) {
  return clientFor(town && SLUG.test(town) ? town : currentSlug());
}
```

Move `const middleware` above `clientFor` and type it `Parameters<ApiClient["use"]>[0]`. Remove
the old `api.use(middleware)` line. In `onResponse`, use `currentBasePath()`. The clients are
created after `setup.ts` starts MSW, because they are created at the first call (the old comment
in `setup.ts` about module-time capture still holds; update its wording).

`web/src/tenant/TenantThemeProvider.tsx`: remove the module client and the `createApiClient`
import. Use `clientFor(slug).GET("/tenant")` in the effect. Default `slug` from
`useContextSlug()`. Add the reset:

```ts
useEffect(() => {
  if (!slug) {
    document.documentElement.style.removeProperty("--brand"); // the root uses the default brand
    return;
  }
  clientFor(slug).GET("/tenant").then(/* as today */);
}, [slug]);
```

`web/src/map/useMapData.ts`: `type Store = { slug: string | null; state; listeners; seq }`. In
`subscribe`, create a new store when `!store || store.slug !== currentSlug()`. `getSnapshot`
returns `INITIAL` when `store.slug !== currentSlug()`. Add a test in `useMapData.test.tsx`:
after a context move, a new subscriber reads `/gloucester/api/v1/map`.

Every other file in the table: replace the constant with the function. In `App.tsx` call
`const slug = useContextSlug()` inside a small component (or inside `App`), and use `slug` in the
five sign-in routes.

`web/src/test/setup.ts`: remember the start path, and put it back after each test:

```ts
import { syncContextFromLocation } from "../tenant/context";
const START = window.location.pathname;
afterEach(() => {
  // … existing lines …
  if (window.location.pathname !== START) window.history.replaceState(null, "", START);
  syncContextFromLocation();
});
```

### Commands

```bash
pnpm --filter web exec tsc --noEmit -p .     # a leftover import of basePath/tenantSlug fails here
pnpm --filter web exec vitest run
```

### Docs

- `web/src/tenant/base.ts`: delete the comment "read once when the app loads … a change of town
  is a document load". Point to `tenant/context.ts`.
- `docs/architecture/overview.md`, "Multi-tenancy mechanics": a new bullet "**The web context.**
  `web/src/tenant/context.ts` holds the context (the root or one town). Code reads it at call
  time with `currentSlug()` and `currentBasePath()`. The shared `api` client picks the client of
  the current context at each call (`auth/csrf.ts`, `clientFor`). Two guard tests in
  `lib/appBase.test.ts` keep it so."

### Commit

```
refactor(web): read the town at call time, not once at load

tenant/context.ts holds the context. The base path, the API client, the theme, the layer
preferences, the guards and the map data read it at call time. The module constants tenantSlug
and basePath are gone. Two guard tests keep new code from reading the path once.

Refs #263

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## Task 4 — `ContextShell` and `switchContext`

### Tests first

`web/src/tenant/ContextShell.test.tsx` (town project). Render
`<ContextShell><Probe /></ContextShell>`. `Probe` shows `useLocation().pathname`,
`useTenant()?.name`, `useAuth().me?.role`, and has a button that calls
`useFlash().info("Kept")`. MSW: the default `/provincetown/api/v1/...` handlers, plus
`*/gloucester/api/v1/tenant` (`{ slug: "gloucester", name: "Gloucester Harbor", theme: {
primaryColor: "#b91c1c" } }`), `*/gloucester/api/v1/auth/me` (`role: "user"`) and
`*/api/v1/auth/me` at the root (`isPlatformAdmin: true`, `role: ""`). Each `/auth/me` handler
counts its calls.

1. "switches town with no document load": `stubLocation()` for spies only (do not replace the
   path). Click a button that calls `switchContext("/gloucester/apply")`. Expect the
   Gloucester name, `role` `user`, the `--brand` `#b91c1c`, `window.location.pathname`
   `/gloucester/apply`, `useLocation().pathname` `/apply`, and `assign` and `replace` not
   called.
2. "reloads `/auth/me` for the new town": the Gloucester `/auth/me` handler was called once.
3. "keeps a flash across a switch": click "flash", then switch. The text "Kept" is still there.
4. "resets the brand at the root": switch to `/towns`. Expect `--brand` to be empty and
   `useTenant()` to be null.
5. "Back and Forward cross towns": switch to Gloucester, then `history.back()` (fire
   `popstate` in jsdom: `act(() => { history.back(); })` then wait). Expect Provincetown again.
   Then `history.forward()`: Gloucester.
6. "the old router may see a foreign path for one render": spy on `console.warn` and `console.error`.
   After a switch, no error is reported (React Router's "basename not able to match" warning
   may appear; assert that no `console.error` call happened).
7. "a move in the same town is a router move": `switchContext("/provincetown/available")`.
   The Provincetown `/auth/me` handler was not called again (the providers did not remount).

`web/src/tenant/context.test.ts`: `switchContext` with no shell mounted calls
`window.location.assign(href)` (and `replace` with `{ replace: true }`).

### Implementation

`web/src/tenant/context.ts`, add:

```ts
let shells = 0;
// registerShell is called by ContextShell. Without a shell (the page tests, a page that has not
// mounted yet), switchContext falls back to a document load.
export function registerShell(): () => void {
  shells++;
  return () => { shells--; };
}

// switchContext moves to `href`, an address of any context ("/gloucester/apply", "/towns"),
// without a document load. It pushes the address and sends popstate: ContextShell reads the new
// context, and React Router reads the new path. A move to another context remounts the router
// under the new base path (ContextShell). It replaces piece 1's rule "a change of town is a
// document load" (spec 2026-11-06, decision 4).
export function switchContext(href: string, opts: { replace?: boolean } = {}): void {
  if (shells === 0) {
    if (opts.replace) window.location.replace(href);
    else window.location.assign(href);
    return;
  }
  const leaving = tenantSlugFromPath(href.split(/[?#]/)[0]) !== current;
  if (opts.replace) window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
  syncContextFromLocation();
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  if (leaving) window.scrollTo(0, 0);
}
```

`web/src/tenant/ContextShell.tsx` (new):

```tsx
import { useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { BrowserRouter } from "react-router";
import { FlashProvider } from "../flash/FlashProvider";
import { ContextSlugCtx, currentSlug, registerShell, subscribeContext, syncContextFromLocation } from "./context";

// ContextShell holds the context above the router (spec 2026-11-06, section 2). FlashProvider is
// above the router, so a flash set before a switch survives it. Each context has its own router,
// keyed by the town: a switch remounts the router, the theme and AuthProvider, which reads
// /auth/me for the new town. The CSRF token is one per session, so it stays.
export function ContextShell({ children }: { children: ReactNode }) {
  const slug = useSyncExternalStore(subscribeContext, currentSlug, currentSlug);
  // A layout effect runs before any passive effect of a child (LeaveFor), so a redirect on the
  // first render already finds the shell.
  useLayoutEffect(() => registerShell(), []);
  useEffect(() => {
    syncContextFromLocation(); // the address may have changed before the shell mounted
    const onPop = () => syncContextFromLocation();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return (
    <FlashProvider>
      <ContextSlugCtx value={slug}>
        <BrowserRouter key={slug ?? "root"} basename={slug ? `/${slug}` : "/"}>
          {children}
        </BrowserRouter>
      </ContextSlugCtx>
    </FlashProvider>
  );
}
```

`web/src/main.tsx`:

```tsx
<React.StrictMode>
  <ErrorBoundary>
    <ContextShell>
      <App />
    </ContextShell>
  </ErrorBoundary>
</React.StrictMode>
```

`web/src/App.tsx`: remove `FlashProvider` (it is in the shell now). `App` keeps
`TenantThemeProvider` → `AuthProvider` → `Routes`. Update the comment at the top.

`web/src/test/renderWithProviders.tsx`: no change in behavior. Fix its comment: the order is
now `FlashProvider` → (router) → `TenantThemeProvider` → `AuthProvider`; MemoryRouter outside
the two providers is the same for these tests.

`web/src/auth/AuthProvider.tsx`: on unmount, end the Stripe Connect sessions
(`useEffect(() => () => clearConnectSessions(), [clearConnectSessions])`). A switch unmounts the
provider, and its embedded Stripe sessions belong to the old town's connected account. Add a
test in `ContextShell.test.tsx` only if a fake instance is easy to retain; otherwise one case in
an AuthProvider test: unmount calls `logout` on a retained fake instance.

`web/src/test/setup.ts`: `window.scrollTo = () => {}` (jsdom prints "Not implemented").

`web/src/App.town.test.tsx`: render `<ContextShell><App /></ContextShell>` instead of
`<BrowserRouter basename={…}><App /></BrowserRouter>`. The "sign-in pages in a town" cases
stay on `MemoryRouter` + `stubLocation` until Task 5.

### Risks to check in this task

- React Router 8 `BrowserRouter` listens to `popstate` and reads `window.location` (the
  history module). Test 5 and test 1 prove it. If it does not, the fallback is a router on a
  history object that `switchContext` also drives (`unstable_HistoryRouter` with one
  `createBrowserHistory` per context). Stop and report before that change.
- `history.pushState(null, …)` drops React Router's `idx` from `history.state`. The new router
  writes `idx: 0` when it mounts. Back then has `idx` from the older entries. Test 5 covers it.
- `useSyncExternalStore` with StrictMode: subscribe runs twice. `subscribeContext` returns an
  idempotent unsubscribe; fine.

### Commands

```bash
pnpm --filter web exec vitest run src/tenant src/App.town.test.tsx src/auth
pnpm --filter web exec tsc --noEmit -p .
```

### Docs

- `docs/architecture/overview.md`, the web-context bullet: add `ContextShell`,
  `switchContext`, Back and Forward, and "a change of town is a client move; the router,
  the theme and `AuthProvider` remount; the flash and the CSRF token stay".
- The spec, section 2: a line "Built on <date> without `MapFrame` (deferred)."

### Commit

```
feat(web): change town without a page load

ContextShell holds the context above a router keyed by the town. switchContext pushes the
address and remounts the router, the theme and AuthProvider. A flash survives the move. Back
and Forward work across towns. Without a shell, switchContext still loads the document.

Refs #263

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## Task 5 — Every cross-context move uses `switchContext`

### The moves

| Where | Today | After |
|---|---|---|
| `pages/Region.tsx:46` | `window.location.assign("/" + slug)` | `switchContext(contextHref(slug, "/"))` |
| `pages/ChooseMunicipality.tsx:67,96,109` | `<a href={\`/${slug}\`}>` | `<ContextLink href={\`/${slug}\`}>` |
| `pages/ChooseMunicipality.tsx:145` (`TownsPage` in a town) | `<LeaveFor href="/towns" />` | unchanged; `LeaveFor` now switches |
| `auth/safeNext.ts` `goNext` | `location.assign/replace(next)` for a town | `switchContext(next, opts)` when `tenantSlugFromPath(next) !== currentSlug()`; else `nav(next, opts)` |
| `auth/LeaveFor.tsx` | `location.assign(href)` | `switchContext(href, { replace: true })` (D4) |
| `App.tsx` `ToRootAuth` | `LeaveFor` | unchanged; `LeaveFor` now switches |
| `auth/guards.tsx` `loginRedirect` in a town | `LeaveFor` | unchanged |
| `pages/Municipalities.tsx:147`, `pages/Municipality.tsx:133` | `<a href={\`/${m.slug}\`}>` | `ContextLink` |
| `tenant/NoSuchMunicipality.tsx:13` | `<a href="/">` | `ContextLink` |
| `nav/ResidentBar.tsx:105,106,149,150` | `<a href={authPageHref(...)}>` | `ContextLink` |

`ContextLink` (new, `web/src/tenant/ContextLink.tsx`):

```tsx
// ContextLink is a link to a page of another context (another town, or the root). It is a real
// anchor (a new tab and a copied link work), and a plain click moves with switchContext, so the
// page does not load again.
export function ContextLink({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      {...rest}
      href={href}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || rest.target === "_blank") return;
        e.preventDefault();
        switchContext(href);
      }}
    />
  );
}
```

`leavesRootRouter` in `safeNext.ts` keeps its name and meaning for `rootAuthHref`. `goNext`
compares with `currentSlug()`, so it is correct in any context.

### Tests first

Update the tests that captured a document load. They run without a shell, so `switchContext`
falls back to `assign` or `replace`:

- `auth/guards.test.tsx`, `auth/unauthorized.test.tsx`, `pages/ChooseMunicipality.test.tsx`
  (the `TownsPage` case), and `App.town.test.tsx` (sign-in pages): `LeaveFor` now uses
  `replace`. Change `expect(assign)…` to `expect(replace)…` with the same address.
- `pages/Login.test.tsx`, `Register.test.tsx`, `SetPassword.test.tsx`: unchanged
  (`goNext` still calls `assign`, or `replace` with `{ replace: true }`).
- `pages/Region.test.tsx` "opens a town…": unchanged expectation (`assign("/provincetown/")`
  — note the trailing slash from `contextHref`; update the string).

New tests with the shell (in `web/src/tenant/ContextShell.moves.test.tsx`, root project, jsdom
at `/`; add the file to `ROOT_TESTS` in `web/vitest.config.ts`). Render
`<ContextShell><App /></ContextShell>`:

1. "a click on a town in the chooser opens it without a load": at `/towns`, memberships with
   `provincetown`. Click the link. Expect the Provincetown harbor page (the `Harbor` `<h1>`),
   `location.pathname` `/provincetown`, and no `assign`.
2. "sign-in with a next in a town lands there without a load": at
   `/login?next=%2Fprovincetown%2Fapplications`, sign in (MSW `POST */api/v1/auth/login` 200).
   Expect `/provincetown/applications` and the page heading of `MyApplications`.
3. "a town's sign-in page moves to the root sign-in without a load" (town project, in
   `App.town.test.tsx`): at `/provincetown/login?next=%2Finvoices%2Finv-9` with the shell.
   Expect `location.pathname + location.search` `/login?next=%2Fprovincetown%2Finvoices%2Finv-9`
   and the Login heading. `history.length` did not grow (`replace`).
4. "Region opens a town without a load": at `/`, signed in, towns fixture; fire the map click on
   the Provincetown feature. Expect `/provincetown/` and the town heading.
5. "the console's address link opens the town": at `/admin/municipalities/provincetown` as a
   super admin; click the address link.
6. `nav/ResidentBar` in a town, signed out: click "Sign in". Expect `/login?next=…` at the root
   with no load.
7. A ctrl-click on a `ContextLink` does not call `switchContext` (the default action stays).

### Docs

- `docs/architecture/auth.md`: the chooser shows links that move with `switchContext` (no page
  load). `goNext` and `LeaveFor` move with `switchContext`. `LeaveFor` replaces the history
  entry.
- `docs/architecture/maps.md`: "`Region` then loads `/<slug>` as a new document" becomes
  "`Region` moves to `/<slug>/` with `switchContext` (no page load)".
- `lib/appBase.test.ts`: update the comment of `HREF_ROOT_ALLOWED` ("links to ANOTHER town,
  through ContextLink").
- The spec, decision 4: add "Built on <date>".

### Commit

```
feat(web): every move to another town or to the root is a client move

The chooser, the console's town links, the sign-in doors, goNext, LeaveFor and the root map's
town click use switchContext (ContextLink for anchors). LeaveFor replaces the history entry, so
Back does not return to a redirect.

Refs #263

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## Task 6 — Prefixed layer ids and the tree on each inventory feature (no visible change)

### Tests first

`web/src/map/harborLayers.test.ts` (new, or add to `HarborMap.test.tsx` if it already covers
`renderHarborLayers`). Use the fake map directly (`new FakeMap({})` from the mock):

1. `renderHarborLayers(map, data, "#000", { prefix: "t:glou:", rasters: false })` creates only
   ids that start with `t:glou:` (every source and every layer id, read from the fake's
   records).
2. Two towns coexist: render `t:glou:` and `t:ptown:` on one map. Each has its own
   `moorings-pt`. Neither changes the other's source data.
3. With prefix `""` the ids equal today's ids (snapshot the id list from `HARBOR_LAYER_NAMES`).
4. `removeHarborLayers(map, "t:glou:")` removes every `t:glou:` layer and source and keeps
   `t:ptown:`.
5. A prefixed render applies the inventory group zoom filter to `t:glou:inventory-groups-pt`
   and ignores the saved layer preferences (`localStorage` hides a tree in the current town;
   the other town's tree still has no tree filter).

`web/src/inventory/mapLayer.test.ts`: group and unit features carry `treeSlug` (the root node's
`slug`). `withInventory(data, list)` returns `data` unchanged for an empty list, and adds
`inventoryGroups`, `inventoryUnits` and `inventoryTrees` otherwise.

### Implementation

`web/src/map/harborLayers.ts`:

```ts
// layerId is the ONLY place that builds a source or layer id. The prefix "" gives today's ids;
// the region map draws another town with the prefix "t:<slug>:" (map/regionClick.ts).
export function layerId(prefix: string, name: string): string {
  return prefix + name;
}
export const HARBOR_SOURCE_NAMES = ["approved", "harbors", "restricted", "mooring-field", "moorings", "mooring-circles", "eelgrass", "mooring-blocks", "inventory-groups", "inventory-units"] as const;
export const HARBOR_LAYER_NAMES = ["approved-fill", "harbor-line", "restricted-fill", "restricted-line", "mooring-field-fill", "mooring-field-line", "moorings-pt", "moorings-label", "mooring-circles-fill", "mooring-circles-line", "eelgrass-line", "mooring-blocks-pt", "inventory-groups-pt", "inventory-groups-label", "inventory-units-pt", "inventory-units-label"] as const;

export function renderHarborLayers(map, data, brand, opts: { rasters?: boolean; prefix?: string } = {}) {
  const prefix = opts.prefix ?? "";
  applyData(map, data, brand, prefix ? false : (opts.rasters ?? true), prefix);
}

// removeHarborLayers removes one prefixed town's layers, then its sources.
export function removeHarborLayers(map: maplibregl.Map, prefix: string): void {
  for (const n of [...HARBOR_LAYER_NAMES].reverse()) if (map.getLayer(layerId(prefix, n))) map.removeLayer(layerId(prefix, n));
  for (const n of HARBOR_SOURCE_NAMES) if (map.getSource(layerId(prefix, n))) map.removeSource(layerId(prefix, n));
}
```

In `applyData`, wrap every literal source and layer id with `const id = (n: string) =>
layerId(prefix, n)`: `upsertSource(map, id("approved"), …)`, `{ id: id("approved-fill"),
source: id("approved"), … }`, and the `beforeId` arguments (`id("moorings-pt")`). The rasters
keep their ids (only prefix `""` draws them). The last line becomes:

```ts
if (data.inventoryGroups || data.inventoryUnits) {
  const hidden = prefix ? [] : hiddenInventoryRoots(data.inventoryTrees, loadLayerPrefs());
  applyInventoryFilters(map, hidden, prefix);
}
```

`web/src/map/layerToggles.ts`: `applyInventoryFilters(map, hiddenRootIds, prefix = "")` and
`applyMooringStatusFilter(map, showHidden, prefix = "")` set the filter on
`layerId(prefix, id)`. The panel and its fixed lists stay on prefix `""`.

`web/src/inventory/mapLayer.ts`: in both builders, find the root slug once per list entry:

```ts
const rootSlug = new Map(t.nodes.filter((n) => n.id === n.rootId).map((n) => [n.id, n.slug]));
// … properties: { …, rootId: node.rootId, treeSlug: rootSlug.get(node.rootId) ?? "" }
```

Add `withInventory`:

```ts
// withInventory adds the inventory layers of /inventory/available to a town's /map data, the way
// the harbor page draws them. The root map uses it for the other towns.
export function withInventory(data: MapData, list: AvailableInventory[] | null | undefined): MapData {
  if (!list || list.length === 0) return data;
  return { ...data, inventoryGroups: inventoryGroupFeatures(list), inventoryUnits: inventoryUnitFeatures(list), inventoryTrees: inventoryTrees(list) };
}
```

`web/src/pages/Harbor.tsx`: keep the `list` in state and compute `mapData` with
`withInventory(data, list)`. `Harbor.inventory.test.tsx` must still pass unchanged.

### Commands

```bash
pnpm --filter web exec vitest run src/map src/inventory src/pages/Harbor
```

### Docs

`docs/architecture/maps.md`, the harbor layers section: "`layerId(prefix, name)` builds every
id. Prefix `""` is the town's own harbor; `t:<slug>:` is another town on the root map (vector
layers only)." Inventory features carry `treeSlug`.

### Commit

```
refactor(map): build every harbor layer id with layerId, so two towns can share a map

renderHarborLayers takes a prefix. removeHarborLayers removes one town. Inventory features
carry the slug of their tree, and withInventory merges /inventory/available into the map data.

Refs #263

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## Task 7 — The town home opens one mooring from `?mooring=<id>`

### Tests first

`web/src/pages/Harbor.test.tsx`: at `/?mooring=m-7`, with `/map` that has mooring `m-7` at
`[-70.18, 42.05]` (label "A-7"):

- The map starts at that point at `FOCUS_ZOOM` (15) or closer (`mapMock.last().options`).
- A pop-up opens with the mooring card (the fake popup's HTML contains "A-7").
- An unknown id: the map starts on the harbor's start view, and no pop-up opens.

`web/src/map/HarborMap.test.tsx`: `openMooring="m-7"` opens the pop-up once, after the layers
draw; a new `data` (a refetch) does not open it again.

### Implementation

`web/src/pages/Harbor.tsx`:

```ts
const mooringId = search.get("mooring");
const mooringAt = useMemo(() => {
  const f = (data?.moorings as GeoJSON.FeatureCollection | undefined)?.features.find((x) => x.properties?.id === mooringId);
  const c = (f?.geometry as GeoJSON.Point | undefined)?.coordinates;
  return c ? { lng: c[0], lat: c[1] } : null;
}, [data, mooringId]);
// … focus={focus ?? mooringAt} openMooring={mooringAt ? mooringId : null}
```

`web/src/map/HarborMap.tsx`, new prop `openMooring?: string | null` ("Open the card of this
mooring once, after the harbor is drawn"). New effect after the render effect:

```ts
const openedRef = useRef(false);
useEffect(() => {
  const map = mapRef.current;
  if (!map || !ready || !harbor || !data || !props.openMooring || openedRef.current) return;
  const f = (data.moorings as GeoJSON.FeatureCollection | undefined)?.features.find((x) => x.properties?.id === props.openMooring);
  const c = (f?.geometry as GeoJSON.Point | undefined)?.coordinates;
  if (!f || !c) return;
  openedRef.current = true;
  new maplibregl.Popup({ closeButton: true, maxWidth: "260px" }).setLngLat([c[0], c[1]]).setHTML(mooringPopupHTML(f.properties ?? {})).addTo(map);
}, [mapRef, ready, harbor, data, props.openMooring]);
```

### Docs

`docs/architecture/maps.md`, the harbor page: "`/?mooring=<id>` starts on that mooring and opens
its card (the root map uses it)."

### Commit

```
feat(map): the harbor page opens one mooring from ?mooring=

Refs #263

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## Task 8 — `HarborMap` draws other towns and routes their clicks

### Tests first

`web/src/map/regionClick.test.ts` (pure):

- `prefixSlug("t:gloucester:moorings-pt")` is `"gloucester"`; `prefixSlug("moorings-pt")` is
  `null`.
- `regionDestination` with each hit kind, and the order (a unit dot and a mooring at the same
  point → the unit dot wins; a mooring and approved water → the mooring):
  - unit or group with `treeSlug: "kayak-racks"` → `{ slug, path: "/inventory/kayak-racks" }`;
  - a group with an empty `treeSlug` → `{ slug, path: "/available" }`;
  - a mooring `id: "m-7"` → `{ slug, path: "/?mooring=m-7" }`;
  - approved water at `{ lng: -70.123456789, lat: 42.1 }` →
    `{ slug, path: "/?lng=-70.123457&lat=42.100000" }`;
  - only a town fill → `null`.

`web/src/map/clickTarget.test.ts`: `otherTown: true` → `"other-town"`; it loses to an own
mooring pop-up and to picking; it wins over `town`.

`web/src/map/HarborMap.test.tsx`:

1. `others=[{ slug: "glou", brand: "#b91c1c", data }]` draws `t:glou:moorings-pt` and no layer
   panel row for it, and no raster.
2. A new `others` without `glou` removes its layers.
3. A click whose `queryRenderedFeatures` returns a hit on `t:glou:moorings-pt` calls
   `onTownClick({ slug: "glou", name: "", path: "/?mooring=m-7" })`.
4. The prefixed mooring layers get the public status filter (expired and derelict hidden).

### Implementation

`web/src/map/regionClick.ts` (new):

```ts
import { layerId } from "./harborLayers";

// The prefix of another town's layers on the root map.
export function townPrefix(slug: string): string { return `t:${slug}:`; }
export function prefixSlug(id: string): string | null {
  const m = /^t:([a-z0-9]+(?:-[a-z0-9]+)*):/.exec(id);
  return m ? m[1] : null;
}
// The layers of another town that answer a click, in click order.
export const REGION_CLICK_NAMES = ["inventory-units-pt", "inventory-groups-pt", "moorings-pt", "approved-fill"] as const;

type Hit = { layer: { id: string }; properties?: Record<string, unknown> | null };

// regionDestination names the page that a click on another town opens: an inventory dot opens
// its tree's page, a mooring opens the town home on that mooring, approved water opens the town
// home at that point (its apply action takes it from there). Pure, so tested.
export function regionDestination(hits: Hit[], at: { lng: number; lat: number }): { slug: string; path: string } | null {
  for (const name of REGION_CLICK_NAMES) {
    const h = hits.find((x) => { const s = prefixSlug(x.layer.id); return s !== null && x.layer.id === layerId(townPrefix(s), name); });
    if (!h) continue;
    const slug = prefixSlug(h.layer.id)!;
    const p = h.properties ?? {};
    if (name === "moorings-pt") return { slug, path: `/?mooring=${encodeURIComponent(String(p.id ?? ""))}` };
    if (name === "approved-fill") return { slug, path: `/?lng=${at.lng.toFixed(6)}&lat=${at.lat.toFixed(6)}` };
    const tree = typeof p.treeSlug === "string" ? p.treeSlug : "";
    return { slug, path: tree ? `/inventory/${encodeURIComponent(tree)}` : "/available" };
  }
  return null;
}
```

`web/src/map/clickTarget.ts`: `otherTown?: boolean` in `ClickHits`; `"other-town"` in
`ClickTarget`; `if (!h.drawing && h.otherTown) return "other-town";` after `popup-block` and
before `town`. Update the numbered comment (step 5 becomes "another town's harbor", step 6 the
town, step 7 the depth).

`web/src/map/HarborMap.tsx`:

- New prop: `others?: { slug: string; brand: string; data: MapData }[]` ("The harbors of other
  towns on the root map: vector layers only, no layer panel rows.").
- `onTownClick` becomes `(t: { slug: string; name: string; path: string }) => void`. The town
  step passes `path: "/"`.
- A new effect draws and removes:

```ts
const drawnRef = useRef(new Set<string>());
useEffect(() => {
  const map = mapRef.current;
  if (!map || !ready) return;
  const want = new Set((props.others ?? []).map((o) => o.slug));
  for (const slug of drawnRef.current) if (!want.has(slug)) removeHarborLayers(map, townPrefix(slug));
  for (const o of props.others ?? []) {
    renderHarborLayers(map, o.data, o.brand, { prefix: townPrefix(o.slug), rasters: false });
    applyMooringStatusFilter(map, false, townPrefix(o.slug));
  }
  drawnRef.current = want;
}, [mapRef, ready, props.others]);
```

- In the click handler: add the prefixed click layers of the drawn towns to the
  `presentLayers` list (`[...drawnRef.current].flatMap((s) => REGION_CLICK_NAMES.map((n) =>
  layerId(townPrefix(s), n)))`). Compute `const dest = p.others?.length ?
  regionDestination(hits, ev.lngLat) : null`. Pass `otherTown: !!dest && !!p.onTownClick`. New
  case: `case "other-town": p.onTownClick?.({ slug: dest!.slug, name: "", path: dest!.path });
  return;`.
- The pointer: on `mousemove`, when `p.others?.length`, query the prefixed click layers at the
  point and set `cursor = "pointer"` on a hit (the existing town pointer stays for the fill).
  Keep it in `useTownLayers` if that reads better; one handler, not two that fight.

`renderHarborLayers` re-renders every drawn town on each `others` change. The sources update in
place, so the cost is small with at most six towns. If it shows up in a profile, compare `data`
identity per slug in a ref and skip unchanged towns.

### Docs

`docs/architecture/maps.md`: a bullet "**Other towns on the root map.** `HarborMap` `others`
draws each town with the prefix `t:<slug>:` (vector layers only, the public mooring filter, no
panel rows). `regionDestination` routes a click: an inventory dot → `/<slug>/inventory/<tree>`,
a mooring → `/<slug>/?mooring=<id>`, approved water → `/<slug>/?lng=…&lat=…`, the rest of a
linked town → `/<slug>/`." Update the click-order list.

### Commit

```
feat(map): the root map can draw other towns' harbors and route their clicks

HarborMap others draws each town with its own layer prefix and removes a town that leaves the
list. A click on another town's inventory, mooring or approved water names the page to open.

Refs #263

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## Task 9 — `useRegionTowns` and the root map shows each town's harbor

### Tests first

`web/src/map/useRegionTowns.test.tsx` (`renderHook`; MSW for `*/glou/api/v1/map`,
`*/glou/api/v1/inventory/available`, the same for `ptown`, each counting its calls):

1. Zoom 10 with Gloucester in view: no request.
2. Zoom 11 with Gloucester in view: one `/glou/api/v1/map` and one
   `/glou/api/v1/inventory/available`; `others` is `[{ slug: "glou", brand: <its color>, data }]`
   with the inventory merged (`inventoryGroups` present).
3. A town out of view is not loaded. An unlinked town (no `slug`) is never loaded.
4. Pan away and back: no second request (the cache).
5. Seven linked towns seen in order: `others` holds the six most recent; the first one seen is
   dropped. Seeing it again puts it back without a request.
6. A `/map` that fails (500): that town is not in `others`, and the hook does not ask again in
   the same session.
7. A new identity (sign-in as someone else) asks again (the cache key carries the identity).

`web/src/pages/Region.test.tsx`:

- "draws a town's harbor when the person zooms in": fire `moveend` on the fake map after
  `jumpTo({ center: [-70.66, 42.61], zoom: 12 })`. Expect `t:glou:moorings-pt` to exist.
- "a click on another town's mooring opens that town on the mooring": with the shell, render
  `<ContextShell><App /></ContextShell>` at `/` (root project file
  `ContextShell.moves.test.tsx`), zoom in, set `queryRenderedFeatures` to return a hit on
  `t:glou:moorings-pt` with `id: "m-7"`, fire `click`. Expect `location.pathname + search`
  `/glou/?mooring=m-7`, the Gloucester harbor page, and the mooring card pop-up.
- "a click on another town's inventory dot opens its tree's page": `/glou/inventory/kayak-racks`.
- "a click on a town that does not use HarborMaster still shows its card" (existing behavior).

`web/src/map/HarborMap.test.tsx` (towns layer): the linked fill opacity is a zoom
interpolation (read the layer's paint from the fake).

### Implementation

`web/src/map/useRegionTowns.ts` (new):

```ts
import { useEffect, useMemo, useRef, useState } from "react";
import type { AvailableInventory } from "@harbor/core";
import { clientFor } from "../auth/csrf";
import { bboxOf, bboxIntersects, type Bbox } from "../lib/geoBounds";
import { withInventory } from "../inventory/mapLayer";
import type { MapData } from "./useMapData";
import { TOWN_STYLES } from "./featureStyles";

export const REGION_MIN_ZOOM = 11;
export const REGION_MAX_TOWNS = 6;
export type RegionTown = { slug: string; brand: string; data: MapData };

// The harbors read in this session, by identity and town. A failed read is kept as null, so the
// hook does not ask again. A page load clears it.
const cache = new Map<string, Promise<MapData | null>>();
export function resetRegionCache() { cache.clear(); } // tests

function loadTown(identity: string, slug: string): Promise<MapData | null> {
  const key = `${identity}|${slug}`;
  let p = cache.get(key);
  if (!p) {
    const c = clientFor(slug);
    p = Promise.all([c.GET("/map"), c.GET("/inventory/available", {}).catch(() => ({ data: undefined }))])
      .then(([m, inv]) => (m.data ? withInventory(m.data as MapData, inv.data as AvailableInventory[] | undefined) : null))
      .catch(() => null);
    cache.set(key, p);
  }
  return p;
}

// useRegionTowns loads, for the root map, the harbor of each linked town whose boundary is in
// view at zoom 11 or more (its own /map and /inventory/available, so the town's privacy setting
// applies). It keeps the six towns seen most recently; the least recently seen is dropped.
export function useRegionTowns(opts: {
  towns: GeoJSON.FeatureCollection | null;
  view: { zoom: number; bounds: Bbox } | null;
  identity: string;
}): RegionTown[] {
  const { towns, view, identity } = opts;
  // The linked towns, with their boxes, computed once per towns list.
  const linked = useMemo(
    () => (towns?.features ?? []).flatMap((f) => {
      const slug = typeof f.properties?.slug === "string" ? f.properties.slug : "";
      const box = bboxOf(f.geometry);
      const color = typeof f.properties?.color === "string" ? f.properties.color : TOWN_STYLES.linkedFallback;
      return slug && box ? [{ slug, box, color }] : [];
    }),
    [towns],
  );
  const seen = useRef(new Map<string, number>()); // slug → tick when last in view
  const tick = useRef(0);
  const [loaded, setLoaded] = useState<Record<string, MapData | null>>({});
  const [order, setOrder] = useState<string[]>([]);

  useEffect(() => {
    if (!view || view.zoom < REGION_MIN_ZOOM) return;
    const t = ++tick.current;
    for (const l of linked) if (bboxIntersects(l.box, view.bounds)) seen.current.set(l.slug, t);
    const top = [...seen.current.entries()].sort((a, b) => b[1] - a[1]).slice(0, REGION_MAX_TOWNS).map(([s]) => s);
    setOrder((prev) => (prev.join() === top.join() ? prev : top));
  }, [view, linked]);

  useEffect(() => {
    let live = true;
    for (const slug of order) {
      if (slug in loaded) continue;
      void loadTown(identity, slug).then((d) => { if (live) setLoaded((m) => (slug in m ? m : { ...m, [slug]: d })); });
    }
    return () => { live = false; };
  }, [order, identity, loaded]);

  // A new identity reads every town again (an admin sees more of their town than a visitor).
  useEffect(() => { setLoaded({}); }, [identity]);

  return useMemo(
    () => order.flatMap((slug) => {
      const d = loaded[slug];
      const l = linked.find((x) => x.slug === slug);
      return d && l ? [{ slug, brand: l.color, data: d }] : [];
    }),
    [order, loaded, linked],
  );
}
```

Keep the returned array stable when nothing changes (the `useMemo`), so `HarborMap` does not
redraw on every pan.

`web/src/pages/Region.tsx`:

```tsx
const { me } = useAuth();
const [view, setView] = useState<{ zoom: number; bounds: Bbox } | null>(null);
const others = useRegionTowns({ towns, view, identity: me?.id ?? "anon" });
// …
<HarborMap
  size="full" layers="none" brand="#0f172a" start={NEW_ENGLAND} label="Map of the towns of New England"
  towns={towns} fit={fit} others={others}
  onViewChange={(v) => setView({ zoom: v.zoom, bounds: v.bounds })}
  onTownClick={({ slug, path }) => switchContext(contextHref(slug, path))}
/>
```

Change the panel text to "Click a colored town to open it. Zoom in to see its harbor."

`web/src/map/useTownLayers.ts` and `featureStyles.ts`: fade the linked fill as the harbors
appear, so the town tint does not hide the approved waters:

```ts
// TOWN_STYLES
linkedFillOpacity: 0.25,      // to zoom 10
linkedFillOpacityNear: 0.06,  // from zoom 12, where the town's harbor draws
// useTownLayers fill-opacity. MapLibre allows ["zoom"] only as the input of a top-level
// interpolate or step, so the case goes inside each stop.
"fill-opacity": ["interpolate", ["linear"], ["zoom"],
  10, ["case", linked, TOWN_STYLES.linkedFillOpacity, TOWN_STYLES.otherFillOpacity],
  12, ["case", linked, TOWN_STYLES.linkedFillOpacityNear, TOWN_STYLES.otherFillOpacity]],
```

Check it in the browser on the PR preview; the fake map does not validate expressions.

### Docs

- `docs/architecture/maps.md`: "**Loading other towns.** `map/useRegionTowns.ts`: at zoom 11
  or more, each linked town whose boundary box meets the view loads `/<slug>/api/v1/map` and
  `/<slug>/api/v1/inventory/available` (`clientFor(slug)`), cached for the page session by
  identity and town. At most six are drawn; the least recently seen is dropped. A failed read
  is not asked again until the page loads again." Update the towns-layer bullet (the fade).
- `docs/design-system/tokens.json` and `README.md`: the town fill tokens (0.25 to zoom 10,
  0.06 from zoom 12), convention 22.
- The spec, Delivery: mark phase (c) parts built (prefixed ids, `others`, loading, the clicks,
  `?mooring=`); name what is still open (`PUT /admin/towns/{geoid}`, the region map for a
  signed-out visitor, `MapFrame`).
- `dev.local/HANDOFF.md`: current work, files, validation, and the remaining work.

### Commands (the full gate before the push)

```bash
pnpm --filter web exec vitest run
git add <the files of this task, by name>
git commit
scripts/check.sh
```

### Commit

```
feat(map): the root map shows the harbor of each town in view

At zoom 11 or more the root map reads each linked town's /map and /inventory/available in view,
keeps the six seen most recently and draws them with their own layer prefix. A click on a
mooring, an inventory dot or approved water opens that town at that page without a page load.

Refs #263

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## Validation on the PR preview and on staging

The preview runs `/migrate`, so it has migration 0110 and the towns. Check at desktop and at
phone width:

1. Sign in as a boater with an application in Provincetown only: the root map frames
   Provincetown. Sign in as a person with no permit: New England.
2. At `/towns`, click a town: the address changes, the town's harbor shows, the browser does not
   reload (the network panel shows no document request; the flash of a prior action stays).
   Back returns to `/towns`; Forward returns to the town.
3. In a town, signed out, click "Sign in": the root sign-in page, no reload. Sign in: back in the
   town, with the town's role (the admin bar for an admin).
4. At `/`, zoom in on Provincetown and Gloucester: both harbors draw, each in its brand color.
   Click a Gloucester mooring: `/gloucester/?mooring=<id>` with its card open. Click a kayak-rack
   dot: the tree's page. Click approved water: the town home focused on that point.
5. The brand color resets at the root after a visit to a town.
6. A super admin goes from the console to a town and back (`Exit admin` → `/towns`).

---

## Risks

1. **Stale context.** Any read of the town that is kept in a module or a ref goes stale after a
   switch. Task 3 removes every one found (table in Task 3) and adds two guard tests. Remaining
   holders that are correct by design: `purchaseToken` (one invoice, any town; it was global
   before too), `checkoutReturn` (a Stripe return is a document load), `layerPrefs` (reads at
   call time).
2. **The remount.** A switch unmounts every page, hook and provider of the old town. Effects
   with a late `then` must check that they are still live (most do, with `cancelled`/`live`).
   `useMapData` gets a slug check as insurance.
3. **React Router 8 and synthetic `popstate`.** The plan depends on `BrowserRouter` reading
   `window.location` on `popstate`. Task 4's tests prove it before any call site changes.
4. **History entries.** `pushState(null, …)` has no React Router `idx`. Back across a switch
   uses the browser's history, not the router's, which is what we want. A route blocker
   (`useBlocker`) would not see a cross-context move. Search: `grep -rn useBlocker web/src`
   (none today).
5. **Effect order on the first render.** A child's `LeaveFor` effect runs before a parent's
   passive effect. `ContextShell` registers in a layout effect, and it reads the store with
   `useSyncExternalStore`, which re-reads after a change between render and subscribe.
6. **Stripe Connect sessions.** `AuthProvider` remounts per town. Task 4 ends the old town's
   embedded sessions on unmount.
7. **The towns layer over the harbors.** The linked tint at 0.25 hides the approved waters at
   zoom 12. Task 9 fades it; check it on the preview.
8. **Load on other towns' APIs.** Each town in view costs two reads, once per page session and
   identity. The six-town limit and zoom 11 keep it small. `/map` is not cached by the server;
   if a town has many moorings, watch the response time on staging.
9. **Migration number.** `0110` is free on `town-map` and on `origin/staging` today. Check
   again before Task 1.
10. **Rollback.** The new function is a superset; old code works with it. After a rollback of
    the code alone, it still works. A rollback of the migration (down) with the new code
    running fails `GET /auth/memberships`; roll back the code first.
11. **The super admin's Platform links inside a town** (`PLATFORM_GROUP` in `AdminNav`) go to
    `/<slug>/admin/municipalities`, a console page under a town. That is the behavior today;
    this plan does not change it. Follow-up: make them `ContextLink`s to the root (D6).

## Open decisions (the spec does not settle these)

- **D1. `MapFrame` and `useFrameMap`.** Recommendation: defer to a later task. No part needs
  them, and they change the town home and the visibility of every page.
- **D2. `/` for a signed-out visitor.** Recommendation: keep `Landing` (the user's choice) and
  keep `/about` out of this work. Part 3 then shows harbors only to a signed-in person. When
  the map becomes public, move `Landing` to `/about` and add `routeTable` entries then.
- **D3. `switchContext` signature.** The spec writes `switchContext(slug, path)`. Most callers
  hold a full address (`next`, `LeaveFor href`). Recommendation: `switchContext(href, opts)`
  plus `contextHref(slug, path)`. Update the spec text in Task 4.
- **D4. `LeaveFor` replaces the history entry.** Today it pushes (a document load with
  `assign`), so Back returns to a page that redirects again. Recommendation: `replace`.
  `goNext` keeps its own `replace` option.
- **D5. What counts as activity.** Recommendation: a permit of any status or an application of
  any status (also withdrawn and rejected). A narrower rule (active permits, open applications)
  is one `WHERE` clause; decide before Task 1.
- **D6. Super admin Platform links in a town.** Out of scope; a follow-up issue.
- **D7. `PUT /admin/towns/{geoid}` and its console control.** Spec phase (c), not in these
  three parts. Recommendation: its own small task after Task 9.
- **D8. Pull requests.** The spec wants one PR per phase. `town-map` already holds phase (a).
  Recommendation: PR 1 = phase (a) + Tasks 1 and 2; PR 2 = Tasks 3 to 5; PR 3 = Tasks 6 to 9.
  Each PR is tested on its preview, then merged into `staging`.
- **D9. The issue number.** The commits say `Refs #263` (the root map issue). If the board has
  separate issues for phase (b) and (c), use them.
- **D10. The fit padding.** Recommendation: 48 px on each side, max zoom 12. On a desktop the
  panel covers the top left (20 rem); a left padding of 360 px on wide screens keeps the towns
  clear of it. Decide on the preview.

## Decided on 2026-11-06

The recommendation of each open decision is taken: D1 defer the map frame; D2 keep `Landing`
at `/` for a visitor who is not signed in; D3 `switchContext(href, opts)` with `contextHref`;
D4 `LeaveFor` replaces the history entry; D5 a permit or an application of any status counts;
D6 and D7 are follow-ups; D9 `Refs #263`; D10 is checked on the preview. D8: the work stays on
the branch `town-map`, and each task passes `scripts/check.sh` before it is pushed.
