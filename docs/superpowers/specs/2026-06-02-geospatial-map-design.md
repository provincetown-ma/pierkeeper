# Harbor Master — Geospatial Domain + Interactive Map (Design)

**Date:** 2026-06-02
**Status:** Approved (design); implementation pending
**Builds on:** scaffold + tenancy spine, auth + roles.

The PostGIS spatial model, the authoritative mooring-placement validation engine, an
**admin map editor** to define a harbor, and the **public full-bleed map** that
renders it. This is the first of (at least) two geospatial slices; the boater
*apply-for-a-mooring* flow + application lifecycle is the next slice.

---

## 0. Scope

**In scope**
- Per-tenant spatial schema (all tenant-scoped, RLS forced, GiST-indexed, SRID 4326):
  harbor settings, harbor boundary, restricted areas, moorings (point + reserved
  radius + status + optional owner), claim boxes.
- The **authoritative server-side placement-validation query** (the engine) + a
  preview endpoint.
- Admin endpoints (CRUD) + an **admin map editor** (draw/edit graphically + lat/long).
- The **public read-only full-bleed map** rendering what the admin defines, with the
  configurable ownership-visibility policy enforced server-side. This becomes the
  **logged-out tenant root**; logged-in users see it too with an adapted overlay.
- Seed the two demo towns with real-ish geometry so both maps are alive immediately.

**Out of scope (next slices)**
- The boater *apply-for-a-mooring* action (point-pick + claim-box) and the application
  lifecycle state machine. The public map carries a stubbed "Get a mooring" CTA.
- Real-time push of admin edits (boaters see changes on reload).
- Nautical chart tiles / a keyed production tile provider.
- A separate logged-in dashboard (root stays the map for now).

### Locked approach decisions

| Concern | Decision |
|---|---|
| Storage | PostGIS `geometry(...,4326)`; cast to `geography` for metric/radius checks (real meters) |
| API representation | GeoJSON (RFC 7946) — `ST_AsGeoJSON` on read, `ST_GeomFromGeoJSON` on write |
| sqlc boundary | Geometry **never** crosses sqlc as a Go type — queries always read `ST_AsGeoJSON(geom)::text` and write `ST_SetSRID(ST_GeomFromGeoJSON($1),4326)`. A sqlc type override maps the `geometry` column type for schema parsing. |
| Validation | One authoritative SQL query, server-side; client may preview only |
| Map | MapLibre GL JS + Terra Draw (MapLibre-native drawing, no Mapbox coupling) |
| Basemap | OSM raster tiles for now; production should swap a keyed vector/nautical provider |

---

## 1. Spatial data model

All tables: `tenant_id uuid NOT NULL REFERENCES tenants(id)`, RLS `ENABLE`+`FORCE`
with the standard `tenant_isolation` policy, and a GiST index on each geometry column.

- **`harbor_settings`** — 1 row per tenant (`tenant_id` is the **PK/UNIQUE**, giving
  the upsert an explicit conflict target):
  - `default_reserved_radius_m numeric NOT NULL DEFAULT 15`
  - `ownership_visibility text NOT NULL DEFAULT 'occupancy_only'
     CHECK (ownership_visibility IN ('occupancy_only','owner_names_public','fully_hidden'))`
  - `center_lng double precision`, `center_lat double precision`, `default_zoom numeric DEFAULT 14`
  - (where the map opens; set per municipality on provisioning).
- **`harbor_boundary`** — 1 row per tenant (`tenant_id` PK/UNIQUE for upsert):
  `geom geometry(MultiPolygon,4326)` — the approved/managed waters outline.
- **`restricted_areas`** — many: `name text`, `geom geometry(Polygon,4326)`.
- **`moorings`** — many: `geom geometry(Point,4326)`, `reserved_radius_m numeric`
  (nullable → falls back to `harbor_settings.default_reserved_radius_m`),
  `status text NOT NULL DEFAULT 'available' CHECK (status IN
  ('available','applied_for','assigned','inactive'))`, `owner_user_id uuid
  REFERENCES users(id)` (nullable), `label text`.
- **`claim_boxes`** — many: `name text`, `geom geometry(Polygon,4326)` — pre-approved
  areas (the apply-in-box behavior is the next slice; here admins only draw them).

**Approved waters** are *derived*, not stored: `ST_Difference(boundary, ∪ restricted)`,
computed in SQL for rendering and used by validation.

A tenant lacking a `harbor_settings` row is treated as defaults by the API (read
returns defaults; first admin write upserts the row).

## 2. The authoritative validation query (built + tested now)

A single server-side query evaluates a candidate point for the current tenant (run
inside `WithTenantTx`, so RLS scopes it). A point is **valid** iff:

1. it is **inside** `harbor_boundary` (`ST_Contains`/`ST_Covers`), and
2. it is **outside every** `restricted_area` (`NOT ST_Intersects`), and
3. it is **not within any existing mooring's reserved radius** —
   `NOT ST_DWithin(m.geom::geography, point::geography,
   COALESCE(m.reserved_radius_m, settings.default_reserved_radius_m))`.

It returns `{valid: bool, reasons: []}` with machine-readable reason codes
(`outside_harbor`, `in_restricted_area`, `too_close_to_mooring`) so the UI can
explain *why* a spot is invalid.

This is the engine the future boater apply-flow will gate on. It is exposed now as a
**preview** endpoint and used by the admin editor and public map. **The client may
preview; the server is the source of truth.** Admin mooring placement *warns* on
invalidity but is not blocked — admins record existing reality, which may legitimately
overlap; the strict gate applies to boater applications (next slice).

## 3. API (spec-first, GeoJSON)

**Public on the tenant host (no auth, but tenant required — guarded by
`tenancy.RequireTenant`, the same guard as `GET /tenant`; 404 in platform context):**
- `GET /map` — one payload to render the whole harbor: `settings` (center, zoom,
  visibility, default radius), and GeoJSON FeatureCollections for `boundary`,
  `approvedWaters` (`ST_Difference`), `restrictedAreas`, `moorings`, `claimBoxes`.
  **Ownership visibility is enforced here, server-side:** an admin always gets
  `ownerUserId`/owner name on moorings; anonymous/boater callers get owner info only
  per the tenant's `ownership_visibility` (default `occupancy_only` → `status` but no
  identity; `fully_hidden` → not even status).
- `POST /moorings/validate` — body `{ point: GeoJSON Point }` → `{ valid, reasons }`.

**Admin on the tenant host (`RequireAdmin`):**
- `PUT /admin/harbor/settings` — radius default, visibility, center/zoom.
- `PUT /admin/harbor/boundary` — set/replace boundary (GeoJSON).
- `GET/POST/PUT/DELETE /admin/restricted-areas[/{id}]`
- `GET/POST/PUT/DELETE /admin/moorings[/{id}]` — geom, reserved radius, status, owner.
- `GET/POST/PUT/DELETE /admin/claim-boxes[/{id}]`

All geometry in/out is GeoJSON. Every endpoint is server-side authorized; admin
mutations are tenant-scoped via RLS.

## 4. Admin map editor (web — `/admin/harbor`, `RequireAdmin`)

MapLibre GL JS map (OSM basemap) with **Terra Draw**:
- Polygon tool → boundary, restricted areas, claim boxes; point tool → moorings.
- Select / move / delete existing features; per-layer visibility toggles.
- A side panel for **precise lat/long entry** and per-mooring fields (reserved radius
  override, status, optional owner picker — backed by an admin, RLS-scoped
  tenant-users list endpoint, never an unscoped path).
- Live validation preview (calls `/moorings/validate`) when placing a mooring, shown
  as a non-blocking warning.
- Saves via the `/admin/*` endpoints; the map re-fetches to reflect saved state.

## 5. Public full-bleed map (web — the tenant root)

The **logged-out tenant root** is a full-bleed MapLibre map with an overlaid action
menu (per the product vision). Logged-in users get the same map with an adapted
overlay.
- Renders `GET /map`: boundary outline, approved-waters fill, restricted areas
  (hatched/red), moorings (available vs occupied per policy), claim boxes; centered on
  `settings`, accented with the tenant brand color.
- Overlay: harbor name/logo; **logged-out →** Sign in / Create account / a **"Get a
  mooring" CTA stubbed to "coming soon"**; **logged-in →** account menu + (admins)
  "Manage harbor"; a legend.
- Dynamic: fetches current geometry on load, so admin edits appear on the next visit.

## 6. Seeding the demo towns

Seed Provincetown (~42.049, −70.182) and Gloucester (~42.607, −70.667) with a
real-ish boundary, a couple of restricted areas, several moorings (some `assigned` to
seeded users, some `available`), and a claim box, plus `harbor_settings` (center/zoom,
default radius 15 m, `occupancy_only`). Both demo maps look real out of the box.

## 7. Testing

- **Validation SQL (integration, real PostGIS):** point inside boundary + outside
  restricted + clear → valid; inside a restricted area → invalid `in_restricted_area`;
  outside boundary → invalid `outside_harbor`; within an existing mooring's reserved
  radius → invalid `too_close_to_mooring`; boundary-edge behavior; correct reason
  codes; radius math is meters (geography).
- **GeoJSON round-trip:** write GeoJSON → store → read `ST_AsGeoJSON` returns
  equivalent geometry.
- **RLS isolation on every spatial table:** a tenant cannot read or write another
  tenant's boundary/restricted/moorings/claim-boxes (extends the spine's gate).
- **API e2e:** admin defines settings + boundary + a mooring → public `GET /map`
  returns them; ownership visibility — an anonymous caller sees occupancy but no owner
  name under `occupancy_only`, an admin sees the owner; `/moorings/validate` matches
  the SQL engine.
- **Web:** typecheck + build; manual two-town map verification (draw in the editor →
  see it on the public map).

## 8. Risks / notes

- **sqlc + PostGIS:** geometry stays inside SQL (GeoJSON text crosses the boundary).
  The schema's `geometry(...)` column type needs a sqlc type override so the parser
  accepts it; no query selects a raw geometry column. Resolve the exact override in the
  plan.
- **Basemap rate limits:** OSM raster is fine for dev/low volume; production needs a
  keyed provider (config-driven tile URL so it's a wiring change).
- **Validation symmetry:** rule #3 checks the candidate against each *existing*
  mooring's reserved radius (per the original spec). If we later want it symmetric
  (also enforce the candidate's own radius), it's a one-line change.
