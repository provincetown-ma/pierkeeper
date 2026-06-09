# Mooring application — swing-circle placement — design

**Date:** 2026-06-09
**Status:** Design (approved to write spec)
**Builds on:** the mooring apply flow (`Harbor.tsx` "Get a mooring" → `ApplyPanel` → `POST /applications`),
the authoritative placement check (`internal/spatial` `ValidateMooringPoint` + `/moorings/validate`),
Phase-1a vessels (`GET /vessels/mine`, `length_ft`), and the grant flow
(`internal/applications` → `CreateAssignedMooring`). PostGIS `::geography` meter distances, SRID 4326.

## 1. Summary

Make placing a mooring tactile and physical: when a boater applies, they **pick one of their vessels**
(or add one inline), the server computes that boat's **swing-circle radius** from its LOA, and a
**draggable dot + live swing circle** appears on the map. They drag it around a mooring field already
**full of other boats' circles**, watching it recolor green/red, until they find a spot where their
circle fits — inside the field, clear of restricted areas, and **not overlapping any neighbor's
circle**. Submit → the HM approves.

This is **Slice 1**: the swing-circle placement. The **depth / draft "too shallow" check is Slice 2**
(deferred — it needs a water-depth data source the system doesn't have); the design leaves the seam.

## 2. The swing radius (verified physics)

A boat on a single mooring swings in a circle around the mooring block; the **radius** is the
horizontal reach = the rode/chain's horizontal length + the boat's LOA (the block is the center, the
boat's far end is the edge). Mooring-field layout draws each boat's swing circle and requires
**adjacent circles not overlap** → center-to-center distance ≥ **R_a + R_b** (the sum of the two
*radii*). (Research confirms the user's "radius, not diameter" intuition; the conservative
non-overlapping-circles rule is the safety standard — boats *do* swing together, but relying on that
to tighten spacing is the riskier optimization, so we use the conservative rule with any
"swing-together" discount deferred as a future harbor knob.)

**Formula (server source of truth, harbor-tunable):**
`R_m = LOA_m + swing_allowance_m`, where `LOA_m = length_ft × 0.3048` and `swing_allowance_m` is a new
per-harbor setting (the rode/chain horizontal reach; **default 5 m**, which makes a typical 30-ft boat
≈ today's flat 15 m radius). A pure helper `SwingRadiusM(loaFt, allowanceM) float64`. (Depth-aware
swing — `√(rode² − depth²) + LOA` — is a natural Slice-2 extension once depth exists.)

## 3. The placement rule (two-sided, conservative)

A candidate mooring at point **P** with radius **R_c** is placeable iff:
1. **The block (P) is inside a mooring field** (`ST_Covers(field.geom, P)`) — the gate, unchanged. (The
   *circle* may graze past the field edge; only the block must be inside — matches real fields where
   edge boats overhang.)
2. **The block isn't in a restricted area, and (when sized) the swing circle clears them** —
   `bool_or(ST_Intersects(r.geom, P) OR (R_c > 0 AND ST_DWithin(r.geom::geography, P::geography, R_c)))`.
   The first term is today's exact point-in-restricted gate (planar `ST_Intersects`); the circle
   clearance is OR-ed in **only when `R_c > 0`** — so a no-radius call is bit-identical to today.
3. **The swing circle doesn't overlap any existing mooring's circle** — `bool_or(ST_DWithin(
   m.geom::geography, P::geography, R_c + COALESCE(m.reserved_radius_m, default)))` (the **two-sided**
   refinement; this term is already `::geography` `ST_DWithin` today, so `R_c = 0` is exactly today's
   one-sided check).

Reason codes are unchanged (`outside_mooring_field`, `in_restricted_area`, `too_close_to_mooring`);
the latter two now also account for the candidate's own circle when `R_c > 0`.

**Back-compat (exact, not approximate):** `ValidateMooringPoint` gains a `candidate_radius` param.
Because the restricted check **keeps `ST_Intersects` and only adds the circle term when `R_c > 0`** (NOT
a blanket `ST_DWithin(…, R_c)` that would diverge from the planar test at the boundary), passing
`candidate_radius = 0` is **bit-identical** to today's validation for the existing no-vessel callers
(the validate endpoint with no vessel, and any legacy path). The `radius=0` regression-guard test
asserts this exactly.

## 4. The apply experience (web)

"Get a mooring" → apply mode:
- **Vessel selection.** Logged-in boaters **pick a vessel** (`GET /vessels/mine`) or **add one inline**
  (saved to their account); that vessel's LOA drives `R_c`. **Anonymous (seamless) applicants keep the
  free-text vessel fields** (name/type/LOA) — `R_c` is computed from the typed LOA, no vessel record —
  so anonymous apply is not regressed. Either path yields an LOA → `R_c`.
- **Server resolves `R_c` (LOA → radius), holder-scoped.** `SubmitInput` gains `VesselID *uuid.UUID`.
  In `Submit`, **before** `ValidateMooringPoint`: if `VesselID` is set, read the vessel **holder-scoped
  to the acting applicant** (a `GetVesselForUser(id, user_id)` query — NOT the unscoped `GetVessel`, so
  one tenant-user can't read another's LOA) → its `length_ft`; else use the free-text `VesselLoaFt`.
  Compute `R_c = SwingRadiusM(loa, allowance)` and pass it into the (now radius-aware)
  `ValidateMooringPoint(point, R_c)`. The application snapshots the vessel name/type/LOA (as today) and
  stores `vessel_id`. **Grant** reads LOA from the application's snapshot `vessel_loa_ft` (already
  present) — no vessel lookup needed there.
- **Draggable dot + live circle.** Place by click, then **drag** the candidate. **Architecture:** the
  candidate marker + its swing circle live in **`MapView`** (which owns the MapLibre map), driven by new
  props/callbacks (`candidate?: {lng,lat,radiusM,valid}`, `onCandidateMove(lng,lat)`) — `Harbor` keeps
  the candidate state + the debounced `POST /moorings/validate`, and `ApplyPanel` stays an overlay. The
  candidate is a `draggable:true` MapLibre marker; a **Turf circle** (`@turf/turf` — new web dep) of
  radius `radiusM` follows it and **recolors green/red** from the latest validate result. (The
  `ApplicationWorkspace` already creates its own map with a draggable proposed pin + `dragend → validate`
  — that half just adds the circle + the two-sided result; only the *public* map needs the new
  `MapView` candidate wiring.) **Every existing mooring renders with its own swing circle** — a faint
  `mooring-circles` GeoJSON polygon layer added in `MapView.applyData`, each a Turf buffer of the
  mooring's `reservedRadiusM ?? defaultReservedRadiusM` — so the boater sees the field "full of boats."
- **Submit** → `POST /applications` with `{ point, vesselId? }` (+ the free-text vessel for anonymous).
  The server re-validates authoritatively with `R_c`.

The `/moorings/validate` endpoint + `ValidationResult` gain an **optional computed `radiusM`** so the
client draws the right circle (server is the source of truth). The validate **request** gains a
nullable `vesselId`; when present the spatial service resolves the holder-scoped LOA → `radiusM` + the
two-sided check. **Anonymous** validate (auth-optional endpoint) has no vessel → it omits `vesselId`,
the server uses `R_c = 0` (today's point check), and the client draws the preview circle from the typed
LOA locally (the authoritative two-sided re-check happens at submit/grant once an LOA is in hand).

## 5. Grant + the HM workspace

- **Grant sets the mooring's radius.** `CreateAssignedMooring` (and the assign path) set
  `reserved_radius_m = SwingRadiusM(vessel_loa_ft, allowance)` (today it's left null → flat default), so
  the field's circles are real per-boat.
- **The workspace** (`ApplicationWorkspace`) already has a draggable "proposed" pin with live validity —
  it gains the **same swing circle + the two-sided check + the neighbor circles**, and re-validates the
  HM's moved point with the application's `R_c`. The HM can still nudge/override (admin mooring CRUD
  stays validation-exempt).

## 6. Data model & seams

- **`harbor_settings.mooring_swing_allowance_m double precision NOT NULL DEFAULT 5`** (migration). Exposed
  in `GET /map` settings (`mooringSwingAllowanceM`) and editable in the admin harbor-settings save
  (`AdminHarbor`).
- **`permit_applications.vessel_id uuid` (nullable FK → vessels, ON DELETE SET NULL)** (migration) — the
  apply flow stores the chosen vessel id (in addition to snapshotting name/type/LOA as today), so
  **Slice 2's depth check can read the vessel's `draft_ft`** without re-asking. Nullable (anonymous /
  free-text applicants have none).
- **Backfill migration:** for existing **assigned** moorings with `reserved_radius_m IS NULL AND
  vessel_loa_ft IS NOT NULL`, set `reserved_radius_m = vessel_loa_ft×0.3048 + tenant allowance` (per the
  formula), so the current field shows accurate per-boat circles immediately. Null-LOA moorings stay
  null → render at the default. (Idempotent `DO`-block per tenant; mirrors the 0033 vessel-types
  backfill pattern.)
- **`GET /map`** already exposes each mooring's `reservedRadiusM` + `settings.defaultReservedRadiusM`
  (used to render existing circles); adds `mooringSwingAllowanceM`. No change to the moorings feature
  shape otherwise.
- **`GetVesselForUser(id, user_id) :one`** — a new holder-scoped vessel query (the existing `GetVessel`
  is unscoped); `Submit` uses it so a vessel's LOA is read only for its owner.
- **OpenAPI (all additive):** `ValidationResult.radiusM` (number, **optional** — omitted when no
  vessel/radius), the validate-request `vesselId` (uuid, nullable), `ApplyRequest.vesselId` (uuid,
  nullable), `MapSettings.mooringSwingAllowanceM` (number). The `ValidateMooring` handler computes +
  returns `radiusM` via the spatial service.

**Build sequencing (for the plan):** split into two checkpoints to isolate the high-risk SQL from the
high-effort map UI — **(A) backend + contract:** the migration pair (harbor allowance + `vessel_id`) +
backfill, `SwingRadiusM`, the two-sided `ValidateMooringPoint(point, radius)` with the radius=0
regression guard, the holder-scoped vessel read + `R_c` in `Submit`, grant sets `reserved_radius_m`, the
validate-handler `radiusM`, and the OpenAPI changes (gate: `go test ./...` + `make generate`); then
**(B) web:** `@turf/turf`, the `mooring-circles` layer, the `MapView` draggable candidate + live recolor,
the `ApplyPanel` vessel picker, and the workspace circle.

## 7. Out of scope / future (Slice 2 and beyond)

- **Depth / draft "too shallow" rejection** — needs a water-depth data source (the leading no-external-
  data option is HM-drawn depth zones with a min-depth, checked against the vessel's `draft_ft`). The
  `vessel_id` link + the swing-radius seam are left ready. Depth-aware swing radius
  (`√(rode²−depth²)+LOA`) also lands here.
- **"Swing-together" spacing discount** — a future harbor knob to tighten spacing using boat alignment;
  v1 is the conservative non-overlap rule.
- **Whole-circle-inside-field** strictness — v1 only gates the block; requiring the full circle inside
  is a possible future toggle.
- **Anonymous inline vessel creation** (creating a saved vessel for an unclaimed account at apply) —
  v1 anonymous keeps free-text; logged-in gets the picker.

## 8. Testing (convention #17)

- **Backend (Go, real PostGIS):** `SwingRadiusM` unit (LOA+allowance, ft→m); the two-sided
  `ValidateMooringPoint(point, radius)` — circle-overlap-with-neighbor → `too_close`, circle-into-
  restricted → `in_restricted_area`, block-outside-field → `outside_mooring_field`, `radius=0` reduces to
  today's behavior (a regression guard), a spot that fits among neighbors → valid; the backfill migration
  (down-reversibility + computes radius from LOA); grant sets `reserved_radius_m` from LOA; apply stores
  `vessel_id` + computes `R_c` from the vessel; the `/moorings/validate` + `/applications` e2e with a
  vessel. RLS isolation stays green.
- **Frontend (Vitest+RTL+MSW):** the apply panel's **vessel picker** (lists `/vessels/mine`, computes/shows
  the circle); the validate round-trip recolors valid/invalid (assert the request carries `vesselId` +
  the panel reflects `valid`/`reasons`); the Turf circle geometry helper unit-tested. The map drag +
  live circle is the MapLibre/jsdom-untestable carve-out (manual smoke), like the other map pages.
- **Gate:** `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build` + clean `make generate`.

## 9. Definition of done

A boater applying for a mooring picks/adds a vessel, sees a swing circle sized to its LOA, drags a dot
around a field rendered full of other boats' circles, and the circle recolors green only where it fits
(block inside the field, circle clear of restricted areas and every neighbor's circle — the two-sided
rule). Submit re-validates authoritatively; grant creates the mooring with its computed radius; the HM
workspace shows the same circles. Existing moorings are backfilled to accurate radii. The harbor's
`mooring_swing_allowance_m` is tunable. Depth/draft is explicitly Slice 2. Tests cover the radius math,
the two-sided validation (incl. the radius=0 regression guard), the backfill, grant, and the apply
vessel-picker; the full gate passes; CLAUDE.md documents the swing-circle model + the depth seam.

---

**Research sources** (mooring-field swing/spacing physics):
- [SunCam — Mooring Field Layout and Design (continuing-ed course)](https://s3.amazonaws.com/suncam/docs/329.pdf)
- [Anchor/mooring swing-circle geometry — MarineGyaan](https://marinegyaan.com/how-you-drawcalculate-the-anchor-swinging-circle/)
- [Mooring design overview — ScienceDirect Topics](https://www.sciencedirect.com/topics/engineering/mooring-design)
