# Reusable map editor — edit mooring fields, restricted areas & moorings — design

**Date:** 2026-06-07
**Status:** Design (approved to write spec)
**Builds on:** the harbor draw/edit experience in `AdminHarbor.tsx` (Terra Draw select-mode editing)
and the geospatial backend (PUT endpoints already support geometry updates).

## 1. Summary

Extract the harbor draw/edit machinery into ONE reusable Terra Draw abstraction parameterized per
feature (geometry type + style + save callbacks), refactor harbor editing onto it, and reuse it to add
editing for **mooring fields**, **restricted areas** (polygons), and **moorings** (point + reserved
radius). Because all four features run through the same abstraction, improving the editing experience
once propagates to every feature. **All frontend** — the backend already supports every update.

## 2. Locked decisions (with the user)

1. **One generalized Terra Draw editor**, parameterized (color, border/dash, geometry type, save
   endpoints) — improvements made once propagate to every feature that uses it.
2. **Harbor is the first consumer, not a separate path** — extract *from* today's harbor editor, then
   **refactor harbor editing onto the new abstraction** so it inherits future improvements too.
3. **Mooring = full editor**: drag the point to reposition + a form for reserved radius / status /
   owner / label (saved together). The two polygon types replicate the harbor edit flow.
4. **Admins exempt** from placement re-validation on move (consistent with the established rule).
5. **All frontend** — no OpenAPI/backend/migration change (`AreaUpdate` + `MooringUpdate` already
   support geom + the other fields; the sqlc updates are partial COALESCE).

## 3. The abstraction — `web/src/map/useMapEditor.ts` (the single source of the Terra Draw behavior)

A hook (+ a small controller object) that owns ALL Terra Draw behavior in one place, so per-feature
code is just configuration:

- **Owns:** the Terra Draw instance config (modes + `TerraDrawSelectMode` flags), the gestures (drag
  white vertex, **pull-and-morph** orange midpoints, right-click delete a vertex, drag the body, drag a
  point), the **"select-mode `finish` ignored / drawing-mode `finish` auto-saves"** rule, the live
  **lat/long mirror** (`draw.on("change")` → text; ring for polygons, single coord for points), and the
  draw→create / edit→update / `exitEdit` save flow.
- **Owns these refs/state internally** (moved out of `AdminHarbor` so the map's event handlers read
  them via refs under the create-the-map-once pattern): `drawRef` (the Terra Draw instance),
  `editFeatureIdRef`, the current edit target (`{ kind, id } | null`), and the `onCreate`/`onUpdate`
  closures (replacing today's `targetRef`-switch in `saveGeom`). **The page still creates the MapLibre
  map once** and hands it to the hook, which attaches Terra Draw inside the map's `load` — preserving
  the map-created-once invariant.
- **Select-mode flags are keyed per geometry.** Terra Draw 1.x reads select flags by feature `mode`
  (`this.flags[feature.mode]`), so the shared config declares **both** a `polygon` entry (vertex drag +
  `coordinates.midpoints.draggable` pull-and-morph + right-click delete) **and** a `point` entry
  (`{ feature: { draggable: true } }` — whole-feature drag; midpoints are inert for points). A loaded
  point feature is added with `properties:{ mode:"point" }` so the point flags apply, and the
  `change`-mirror branches on geometry: a `Polygon` → ring text, a `Point` → a single `lat, lng` line.
- **Per-feature config (the parameters):**
  ```ts
  type EditableFeature = {
    kind: string;                              // "harbor" | "mooring-field" | "restricted-area" | "mooring"
    geometry: "polygon" | "point";
    style: FeatureStyle;                       // color, fillOpacity, lineDash, lineWidth, vertex/midpoint sizes
    onCreate: (geom: Geometry) => Promise<void>;   // the POST (draw)
    onUpdate: (id: string, geom: Geometry) => Promise<void>; // the PUT (edit) — closures build the full payload
  };
  ```
- **Exposed API (consumed by `AdminHarbor`):** `startDraw(kind)`, `startEdit(kind, id, geom)`,
  `exitEdit()`, `saveDragged()`, `applyCoordText()`, plus the mirror state (`coordText`/`setCoordText`)
  and the current edit target (`{ kind, id } | null`) + hint text. The geometry the editor manages is
  exposed (the live dragged geom) so a feature's `onUpdate` closure can merge it with extra fields.
- **Feature-specific extras stay in the config closures:** e.g. the **mooring** `onUpdate(id, geom)`
  closes over the mooring-form state and PUTs `{ geom, reservedRadiusM, status, ownerUserId, label }`.
  The abstraction stays geometry-focused; the mooring *form* is `AdminHarbor` UI.

## 4. Shared per-kind style config — `web/src/map/featureStyles.ts`

A single `FEATURE_STYLES: Record<kind, FeatureStyle>` (color, fill opacity, line dash, line width,
vertex/midpoint sizes) — **the one place color/border live**. Used by BOTH `useMapEditor` (the Terra
Draw draw/edit styling) AND `renderHarborLayers` (the static MapLibre layers), so a feature looks the
same whether displayed or being edited, and a restyle is one edit. Keep the current colors:
restricted=red (`#dc2626`), mooring-field=green dashed (`#16a34a`, `[2,2]`), mooring=points.

**Scope the extraction to the static per-kind constants only** — two of the current layer paints are
NOT static per-kind values and stay where they are: (a) **harbor + approved-waters + the occupied-
mooring color come from the per-tenant `brand` prop** (runtime), so the harbor/mooring style entries
treat `brand` as an injected parameter rather than a hardcoded color; and (b) the **moorings fill is a
data-driven `["case", …]` expression** keyed on `occupied`/`status` — it keeps its conditional paint.
The approved-waters union is also untouched. So `FEATURE_STYLES` holds the static color/dash/opacity/
width/vertex constants; `brand` and the mooring case-expression remain parameters/local — this keeps
the restyle a bounded edit, not a rabbit hole.

## 5. Per-feature application (`AdminHarbor.tsx`)

- **Harbor** (refactor onto the abstraction; behavior identical): the existing "edit" → select-mode +
  lat/long + Save boundary now flows through `useMapEditor` with the harbor config (polygon, brand
  style, `onCreate`/`onUpdate` → `/admin/harbors`, the **`HarborUpdate`** schema — name + nullable geom;
  the backend's `ST_Multi` MultiPolygon wrapping is unchanged).
- **Mooring fields + restricted areas** (polygons — new): add an **"edit" button** to their
  `FeatureList` rows (the component gains an `onEdit` prop alongside `onRename`/`onDelete`); clicking it
  calls `startEdit(kind, id, geom)`. Configs: polygon, the kind's style, `onUpdate` → `PUT
  /admin/{mooring-fields|restricted-areas}/{id}` with `{ geom }` (the existing rename-by-name PUT stays
  for inline rename). Drawing new ones is unchanged (now also through the abstraction's `startDraw`).
- **Moorings** (point + properties — new): add an **"edit" button** to the mooring rows →
  `startEdit("mooring", id, point)` loads the point as a **draggable point feature** in select mode AND
  opens a **mooring-edit form** in the sidebar (reserved radius, status dropdown, owner picker, label,
  live lat/lng) — the picker/status/radius inputs are **reused from the existing create panel** (owner
  from `GET /admin/harbor/users`; status `available/assigned/applied_for/inactive`), prefilled from the
  admin `/map` payload (`id/label/status/reservedRadiusM/ownerUserId`). The reserved-radius **circle**
  renders on the map for feedback. **Save** → `PUT /admin/moorings/{id}` with `{ geom, reservedRadiusM,
  status, ownerUserId, label }`. **No re-validation** (admins exempt). The existing label-rename + the
  create flow stay. **Owner can be set or changed, but not cleared back to none in this slice:**
  `UpdateMooring` COALESCEs `owner_user_id`, so sending null is a no-op (keeps the current owner) — the
  form notes "to remove an owner, contact support" rather than silently failing; clear-to-none is a
  future backend tweak (sentinel/explicit-null), out of scope here to keep this frontend-only.

## 6. Backend

**None.** Confirmed: `PUT /admin/{harbors,restricted-areas,mooring-fields,moorings}/{id}` all exist;
`HarborUpdate` (harbor name+geom, `ST_Multi`-wrapped), `AreaUpdate` (restricted-area / mooring-field
name+geom), and `MooringUpdate` (geom+reservedRadiusM+status+ownerUserId+label) cover every field; the
sqlc updates are partial COALESCE. No OpenAPI/migration change → `make generate` stays clean. (The one
known COALESCE limitation — clearing a mooring's owner — is documented out of scope in §5.)

## 7. Testing (convention #17 — honestly)

- **Pure helpers get unit tests (Vitest):** the geom↔text parse/format (`ring↔text`, `point↔lat/lng`,
  closure/min-points validation), the `FEATURE_STYLES` config, and any payload builder (the mooring
  update payload). Extract these as pure functions (e.g. `web/src/map/geomText.ts`) so they're testable
  independent of MapLibre/Terra Draw.
- **The Terra Draw + MapLibre orchestration is NOT jsdom-testable** (the map can't init in jsdom — the
  same reason `AdminHarbor` is excluded from integration tests today; harbor editing has no jsdom test
  now either). That orchestration is verified by: (a) it's the SAME code path harbor editing already
  uses in production (the refactor preserves it), (b) the pure-helper tests, (c) `tsc`/build, and (d) a
  **manual smoke** post-merge (edit a harbor, a mooring field, a restricted area, and a mooring on the
  live site). This gap is documented, not hidden.
- Gate: `pnpm --filter web test` + `pnpm --filter web build` + (backend untouched) `go test ./...` + clean
  `make generate`.

## 8. Risk

This **refactors the currently-working, in-production harbor editor** onto the new abstraction — real
regression surface on something that works today. Mitigations: the refactor preserves the exact harbor
code path (the abstraction IS the extracted harbor logic), the pure-helper tests, careful per-task
review, and the manual smoke of harbor editing after. Named explicitly so it's watched.

## 9. Out of scope / future

- Backend re-validation of admin mooring moves (admins are exempt by design).
- Clearing a mooring's owner back to none (needs a backend sentinel/explicit-null; COALESCE keeps the
  current owner today). Setting/changing an owner works now.
- Click-on-map-to-select a feature (selection stays via the sidebar "edit" button, as harbor does today).
- A fully declarative `<MapEditor>` component (the hook/controller fits the imperative MapLibre/Terra
  Draw model; a declarative wrapper is unnecessary).
- Editing claim-box / approved-waters (derived/legacy) — not editable entities.

## 10. Definition of done

One reusable Terra Draw editor (`useMapEditor` + `FEATURE_STYLES`) owns the draw/edit behavior, driven
by per-feature config (geometry + style + save callbacks). **Harbor editing is refactored onto it** and
behaves identically. **Mooring fields, restricted areas, and moorings are now editable** through it —
the two polygons with the full harbor gesture set, moorings with point-drag + a radius/status/owner/
label form — every feature saving via the existing PUTs. Color/border are parameters in one style
config (shared with the static rendering). Pure helpers are unit-tested; the map orchestration's
jsdom gap is documented + smoke-tested. `pnpm test`/`build` + `go test` + clean `make generate` pass.
Improving the editor later updates every feature at once.
