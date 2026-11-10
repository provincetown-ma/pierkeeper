# The town map and the landing by role (design)

Date: 2026-11-06. Status: design, approved in brainstorming, spec review applied. Pieces 2 and
3 of the "one platform, many towns" change, built together because a resident's landing IS
the map of the towns. Piece 1 (one host, towns by path) is on staging since `dd4d72b`
(`2026-11-05-one-host-towns-by-path-design.md`). Pieces 4 (the town-waters fence for the
harbormaster) and 5 (applying anywhere with one account) follow in their own specs.

## What the person sees

- **Anyone at `harbormaster.boats`** sees one map of New England. Every town has a thin,
  muted boundary and, closer in, its name. A town that runs HarborMaster has a faint tint in
  its brand color.
- **Zoomed into a customer town**, the person sees that town's harbor content as on the
  town's own page: harbors, approved waters, restricted areas, mooring fields, moorings,
  places. The read is the town's own `/map`, so the town's privacy setting applies, and a
  signed-in admin of that town sees what they see on the town's own page.
- **A click on a mooring, a place, or empty water in a customer town** moves the person into
  that town without a page reload: the address becomes `/<town>/...` and the map flies there.
- **A click in a town that does not use HarborMaster** opens a card that says so, with a link
  to the town's website when we have one. It offers no apply.
- **After sign-in at the root**, each person lands by role (section 5).

## Decisions

1. **The town is the unit.** The map shows towns, not the 42 sketched harbor points of the
   `one-app` branch's directory. A customer town's harbors come from its own data.
2. **Every New England town** (CT, RI, MA, NH, VT, ME) comes from the Census TIGER/Line county
   subdivisions, not the cartographic files, which are clipped at the shore. Piece 4 needs a
   town's waters; the plan's first task confirms that coastal polygons cover them.
3. **The map lives above the router** and is mounted once per session. Each context (the root,
   or one town) has its own router, remounted with the right base path when the context
   changes. Piece 1's routes, links and base-path helpers stay.
4. **This replaces one rule from piece 1:** "a change of town is a document load, never a
   client navigation" (piece 1 spec section 4; the comment in `web/src/tenant/base.ts`; the
   chooser's `reloadDocument`). A change of town is now a client move through `switchContext`.
   The comment, `docs/architecture/overview.md` and the chooser change with it.
   Built on 2026-11-06 (issue #263): every cross-context move uses `switchContext`, and an
   anchor to another context is a `ContextLink` (`web/src/tenant/ContextLink.tsx`).
5. **The map shows only on a context's home.** The region home (`/`) and a town's home
   (`/<slug>/`) show the persistent map. Every other page renders as today, full page, with the
   map kept mounted but hidden (not unmounted, so its view and data survive). The pages that
   draw their own small map (editors, pickers, thumbnails, the apply map) keep it.
6. **Each town's data comes from its own API** (`/<slug>/api/v1/map` for the harbor, and
   `/<slug>/api/v1/inventory/available` for the places such as kayak racks, merged the way
   `Harbor.tsx` merges them today), read with a per-town client (`apiFor(slug)`). One host makes that a same-origin read. No new cross-town
   harbor endpoint.
7. **Borrowed from `one-app`**, rewritten for towns by path: the idea of the map frame that
   never remounts, the region view and its town card (design: Pete's canvas "Chart of New
   England", https://claude.ai/artifact/KjorFRFwPXD55wPVSqS7wb). The glass pages over the map
   are NOT part of this piece. The `one-app` branch is not merged.

## 1. Town boundaries as platform data

**Table `towns`** (migration; platform data like `tenants`: no tenant column, no row-level
security, read on the plain pool):

| column | type | notes |
|---|---|---|
| `geoid` | text PK | the Census county-subdivision id (10 digits) |
| `name` | text | for example "Provincetown" |
| `state` | text | `CT`, `RI`, `MA`, `NH`, `VT`, `ME` |
| `geom` | geometry(MultiPolygon, 4326) | the TIGER/Line polygon, water included, simplified to about 10 m |
| `display_geom` | geometry(MultiPolygon, 4326) | computed at import: `ST_SimplifyPreserveTopology(geom, ~0.001)` |
| `website` | text NULL | the town's own site |

GiST index on both geometries. Migration 0108 creates the table. Migration 0109 limits
`harbor_app`: it can read the towns and update only `website` and `updated_at`. Only
`/migrate` (the owner) changes the name, the state and the polygons.

**The link lives on the municipality:** `tenants.town_geoid` (text NULL, UNIQUE, FK
`towns(geoid)` ON DELETE SET NULL; a plain key: the column is new and empty). A municipality points at its town, so the
order of the migration, the seed and the import does not matter: the demo seed sets
`town_geoid` on its tenants, and the console sets it for real towns (audited, convention 11).
`/migrate` imports the towns before the preview seed runs, because the seed runs only once per
preview database and links a town only when it exists. The import never deletes a town.

**The data file.** `scripts/towns/build.sh` (documented in its header) downloads the six
states' TIGER/Line county-subdivision files, drops the rows with `COUSUBFP = 00000`
("county subdivisions not defined"), simplifies to about 10 m with `mapshaper` (run as
`pnpm dlx mapshaper@0.7.96`; it is not a project dependency, so the web build does not install
it), and writes
`backend/internal/towns/new-england.geojson.gz`. The file is committed and must stay under
5 MB; tune the tolerance to meet that.

**The import runs inside `/migrate`.** The data file is embedded in the binary
(`go:embed` in `internal/towns`). After the migrations, `cmd/migrate` calls
`towns.SyncURL(ctx, databaseURL)`, which calls `towns.Sync(ctx, db, fsys, name)` with the
embedded file: it compares the file's SHA-256 with the one stored in a one-row table
`towns_import` and, when they differ, upserts every town by `geoid` (name, state, `geom`;
recomputes `display_geom`; never touches `website`) in one transaction, then stores the new
hash. Unchanged file → nothing happens. Railway already runs `/migrate` before each deploy,
and the PR preview runs it too, so every environment gets the towns with no new step.
`towns.Sync` takes an `fs.FS` and a file name, so tests use a three-town fixture
(Provincetown, Truro, Wellfleet). It runs before the preview seed, which sets `town_geoid` on the
demo municipalities.

**API.** `GET /api/v1/towns` (public, root and any town): a GeoJSON FeatureCollection of
`display_geom` with `{geoid, name, state, website?, slug?, municipality?, color?}`, the last
three only for a town that a municipality points at. The server keeps the built response in
memory for one minute (each process has its own copy) and sends
`Cache-Control: private, max-age=300`, because a session cookie can come with the response.

**The console.** The municipality page gets a "Town" field: a search over `towns` by name and
state (`GET /api/v1/admin/towns?q=`, super admin), which sets `tenants.town_geoid`, and a
field for the town's website (stored on `towns.website`). Both audited.

## 2. The map frame and the context above the router

Built on 2026-11-06 (issue #263): `tenant/ContextShell.tsx` and `switchContext`. Built on
2026-11-10 (issue #263, decision D1): `MapFrame`, `useFrameMap` and `FrameMapProvider`
(`web/src/map/MapFrame.tsx`, `useFrameMap.ts`, `frameStore.ts`). Two details differ from the text
below. The frame moves its map into the slot of the page (`FrameStore`), and into a hidden park on
other pages, instead of a layer behind the routes with `pointer-events: none`; so the page panels
sit over the map as before and the map gets its clicks. The page that shows the map renders an empty
slot. See `docs/architecture/maps.md`, "One map".

Piece 1 mounted one `BrowserRouter` with `basename=/<slug>` per page load. Now:

- `main.tsx` renders `ContextShell`. It reads the context from the address
  (`tenantSlugFromPath`) into state and renders, in this order:
  `FlashProvider` (above the router, so a flash set before a switch survives it),
  `MapFrame` (the persistent map), and
  `<BrowserRouter key={slug ?? "root"} basename={slug ? "/" + slug : "/"}>` containing
  `TenantThemeProvider slug={slug}` → `AuthProvider` → the routes.
- **`AuthProvider` stays inside the router**, so a switch remounts it and it reloads
  `/auth/me` for the new town (the role and permissions are per town). The CSRF token is one
  per session, so it survives.
- `switchContext(href, opts)` (in `tenant/context.ts`) pushes the new address (or replaces it
  with `{ replace: true }`) and sends `popstate`. `contextHref(slug, path)` builds the address.
  In this spec, `switchContext(T, path)` means `switchContext(contextHref(T, path))` (decision
  D3 of the plan). `ContextShell` also listens to `popstate`, so Back and Forward across towns
  work. The old router may see a foreign path for one render; that is expected, and a test
  covers it. Without a mounted shell, `switchContext` loads the document.
- `tenant/base.ts`: `tenantSlug` and `basePath` become functions (`currentSlug()`,
  `currentBasePath()`) that read the context `ContextShell` sets before the router renders.
  The shared `api` client becomes a getter over `apiFor(currentSlug())`, which already caches
  one client per town with the same middleware (`auth/csrf.ts`). The inventory event check
  reads `currentBasePath()`. `TenantThemeProvider`'s module client goes the same way.
  `lib/appBase.ts` already reads at call time. The three guard tests in `lib/appBase.test.ts`
  still pass.
- `TenantThemeProvider` resets `--brand` to the default when the slug is null.
- Every cross-context move that today loads a document calls `switchContext` instead: the
  chooser's links, `goNext` to a town, `LeaveFor`, `ToRootAuth`, the console's town links.
  Built on 2026-11-06: also the root map's town click, the sign-in doors of a town's top bar
  and the link on "No such municipality". `LeaveFor` replaces the history entry.
- **When the frame shows:** a provider above the router (`FrameMapProvider`) holds the options of the
  page that called `useFrameMap`; the frame is visible only while a page holds them, and it calls
  `map.resize()` when it becomes visible again. A page layer over the frame map uses
  `pointer-events: none` except on its panels, so the map gets its clicks.
- **`MapFrame`** renders one `HarborMap` (size `full`) behind the routes. It is visible on a
  context's home and hidden (`visibility: hidden`, still mounted) on every other page. A
  page tells the frame what to draw through `useFrameMap(options)`: the town home (today's
  `Harbor.tsx`) passes the props it gives its own `HarborMap` today (places, selection, pin,
  pick, overlays) and stops drawing a map of its own. The region home passes the region
  options (section 3).

## 3. The region map

`HarborMap` learns two things, and every map in the app keeps drawing through it (the one-map
guard stays):

- **Prefixed layer ids.** `renderHarborLayers(map, data, brand, opts)` gains `opts.prefix`.
  Every source and layer id it creates becomes `prefix + name` (prefix `""` keeps today's ids,
  so every other map is unchanged). The fixed id lists in `layerToggles.ts`,
  `INVENTORY_CLICK_LAYERS`, `MOORING_FILTER_LAYERS`, the click hit-test in `HarborMap.tsx` and
  `clickTarget.ts` take the prefix the same way. A helper `layerId(prefix, name)` is the only
  place ids are built.
- **A `region` prop:** `{ towns: FeatureCollection, others: { slug, data, brand }[] }`. The
  map draws the towns layer (below) and each entry of `others` with the prefix `t:<slug>:`,
  vector layers only (no depth or sonar rasters, no layer-panel rows). A town that is the
  current context is never in `others`, so it is never drawn twice.

**The towns layer:** built on 2026-11-06 (issue #263) with a different look: a linked town
has a 2 px line and a fill of 0.25 to zoom 10 that fades to 0.06 at zoom 12, where its harbor
draws; no labels yet. The design: every boundary as a 1 px muted slate line, labels from zoom 9; a linked
town also gets its brand color as a fill at about 0.06 opacity and a 1.5 px line. Add
`map-town-*` tokens in `docs/design-system/` (convention 22).

**Loading other towns:** built on 2026-11-06 (issue #263): `map/useRegionTowns.ts`. `Region`
loads `/api/v1/towns` and passes it in; the hook reads each town through `clientFor(slug)`
and keeps the cache for the page session, by identity and town. A failed read is not asked
again until the page loads again.

The design: `useRegionTowns()` loads `/api/v1/towns` once; when the zoom is 11
or more, it loads `/map` and `/inventory/available` for each linked town whose boundary
intersects the view (through `apiFor(slug)`, cached for the session), and builds the inventory
features with the same helper `Harbor.tsx` uses (`inventory/mapLayer.ts`; each feature carries
its tree, so a click can name the tree's page) and keeps at most six drawn; the least recently seen
is dropped.

**Clicks** (the click order gains a town step; a hit's layer prefix names its town). Built on
2026-11-06 (issue #263): `map/regionClick.ts` (`regionDestination`), the `other-town` step of
`clickTarget`, and `?mooring=` on the town home. Changed on 2026-11-10 (issue #263, the product
owner's words: "it is all one map"): the click is gentle. A click anywhere inside the boundary of
another linked town, whatever is under it, does `switchContext(T, "/")` and nothing else: no
`?mooring`, no tree page, no `?lng`, no card, no move of the camera. The old town fades and the new
town brightens (`setHarborStrength`, 300 ms). `regionDestination` is removed; `whichTown` replaces
it. The list below is the old behavior, kept for the record; `?mooring=<id>` and `?lng=&lat=`
still work as links and focus the map once.
- a mooring of town T → `switchContext(T, "/?mooring=<id>")` (the town home opens that mooring's
  pop-up; the town home learns this parameter);
- an inventory dot of town T → `switchContext(T, "/inventory/<treeSlug>")`;
- empty water inside T's approved waters → `switchContext(T, "/?lng=<lng>&lat=<lat>")` (the town
  home already focuses a point from these parameters; its existing apply action takes it from
  there);
- anywhere in a town no municipality points at → the not-a-customer card (section 6);
- anywhere else in a linked town → `switchContext(T, "/")`.

## 4. Pages and paths at the root

- `/` is the region map for everyone at the root.
- The marketing page (`Landing`) moves to `/about`, linked from the region map's top bar.
- The chooser (`ChooseMunicipality`) moves to `/towns`; it lists the signed-in person's towns,
  with the platform console for a super admin. `about` and `towns` are already reserved.
- `routeTable` in `internal/webui` follows (convention 13).

## 5. The landing by role

The landing applies ONLY at sign-in at the root, when the sign-in link names no page (no
`next`). Opening `/` never redirects anyone: any person can choose to go to the root. A
signed-in person at `/` sees the map of the towns, and a link to the list of municipalities
(`/towns`). After sign-in:

- **A super admin** → the platform console (`/admin/municipalities`), which links into each
  municipality's admin.
- **An admin of exactly one town** → that town's admin home
  (`/<slug>/admin/permits?tab=queue`). An admin of several towns → `/towns`.
- **A person with exactly one town** → that town (`/<slug>`).
- **Everyone else** → the region map, framed to fit the towns where they hold a permit or an
  application; with none, all of New England.

A person who is not signed in sees the marketing page at `/` (until it moves to `/about`).

Built on 2026-11-06 (issue #263): `web/src/auth/landing.ts` (`landingFor`) and `Login.tsx`.
Built on 2026-11-09 (issues #263 and #281): `Register.tsx` has no municipality step. It posts to the root and
lands by role with `landingFor` when `next` is not set.
`ChooseMunicipality` no longer forwards. Built on 2026-11-06: migration 0110, `hasActivity`,
and `Region` frames those towns.

`GET /auth/memberships` gains, per membership, `hasActivity` (a permit, an application, a purchase, an invoice or a charge
there; migration 0111 added the last three). A migration replaces the SECURITY DEFINER function `identity_memberships()` to return
it. It reads `permits`, `permit_applications`, `sales`, `invoices` and `charges`, whose row-level security is forced; it works
because the function's owner (the migration superuser) bypasses row-level security, and it
stays safe because it returns only the passed identity's rows. A test with two towns proves
that. The web frames the map on the union of those towns' boundaries from `/api/v1/towns`.

## 6. Towns that do not use HarborMaster

The card shows the town name and state, "This town does not use HarborMaster yet.", and
"Visit the town's website" when `website` is set. No apply anywhere outside a customer town's
approved waters.

Phase (a) sets a website only through the link of a municipality
(`PUT /admin/tenants/{id}/town`). In phase (c), a super admin sets the website of a town that
does not use HarborMaster (`PUT /admin/towns/{geoid}` and a small console control).

## Delivery

One spec, delivered in three phases, each its own pull request into `staging`, each tested
on its PR review environment before it merges:

- **(a) Towns data:** the `towns` table, `tenants.town_geoid`, the build script and the
  committed file, `towns.Sync` in `/migrate`, `GET /api/v1/towns`, the console link and search.
- **(b) The context above the router:** `ContextShell`, `switchContext`, the dynamic base and
  client, `MapFrame` with `useFrameMap`, the town home on the frame map, `/about` and `/towns`.
  No region features yet: `/` at the root shows the frame map with no harbor data.
- **(c) The region map:** prefixed ids, the `region` prop, the towns layer, loading other
  towns, the clicks, the not-a-customer card, the landing by role and `hasActivity`. Also: a
  super admin sets the website of a town that does not use HarborMaster
  (`PUT /admin/towns/{geoid}` and a small console control).
  Built on 2026-11-06 (issue #263): the prefixed ids, `others` (in place of a `region` prop),
  the towns layer and its fade, loading other towns, the clicks, `?mooring=`, the
  not-a-customer card, the landing by role and `hasActivity`. Still open:
  `PUT /admin/towns/{geoid}` and its console control, the region map for a visitor who is not
  signed in (with `/about`), and `MapFrame` with `useFrameMap`.

## Testing

- Migrations: up and down for `towns`, `tenants.town_geoid`, `towns_import`, the
  `identity_memberships()` change (two towns, only the passed identity's activity).
- `towns.Sync`: imports on a new hash, does nothing on the same hash, keeps `website` and every
  `town_geoid`, recomputes `display_geom`.
- API: `GET /api/v1/towns` shape and headers, linked and unlinked fields; the console search
  and link (audited); memberships carry `hasActivity`.
- Web: `ContextShell` (one map mount across a switch; Back and Forward across towns; the theme
  resets at the root; a flash survives a switch; `/auth/me` reloads per town);
  `renderHarborLayers` with a prefix creates only prefixed ids and two towns coexist; the
  towns layer; loading other towns at zoom 11 within the view (MSW for `/<slug>/api/v1/map`);
  each click route; the card; the landing for each role; the one-map guard.
- The PR review environment runs `/migrate`, so it imports the towns; the verifier checks
  there before each merge.

## Out of scope

- The town-waters fence for the harbormaster (piece 4).
- Applying anywhere with one account, beyond what exists (piece 5).
- Glass pages over the map (the Chart design's depths); claiming a harbor; the market facts of
  listed towns; harbor points for non-customer towns.
- Depth and sonar rasters of other towns on the region map.
- Route-level code splitting.
