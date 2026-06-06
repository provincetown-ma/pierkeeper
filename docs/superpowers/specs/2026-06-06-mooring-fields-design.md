# Mooring fields + field-constrained mooring requests — design

**Date:** 2026-06-06
**Status:** Design (approved to write spec)
**Builds on:** the geospatial domain (`claim_boxes`, `ValidateMooringPoint`) and the mooring
application lifecycle. Two coupled changes: (1) **rename "claim box" → "mooring field"**
end-to-end (contract-first), and (2) make a new mooring requestable **only inside a mooring
field**, never anywhere in the harbor.

## 1. Summary

A "claim box" today is an admin-drawn polygon (tenant-wide) that a boater can request a mooring
inside of. It is exactly a **mooring field**. We rename it everywhere and make the field the
*only* place a new mooring may be requested: the old "place a mooring anywhere in the harbor"
path is removed. The harbor boundary stops being the placement gate; the mooring field becomes
the gate. Admin direct placement stays unconstrained (admins are authoritative).

## 2. Locked decisions (with the user)

1. **Full rename**, contract-first (DB table/column, kind value, API endpoints, Go identifiers,
   sqlc queries, UI labels, seeds), same discipline as the products→permit_types rename.
2. **Field-only placement.** Remove the place-anywhere path; a new mooring is always inside a
   field. Collapse the `point` + `claim_box` apply kinds into a single `point` kind (remove
   `claim_box`); `claim_existing` is unchanged.
3. **Boater requests only.** The field requirement gates the mooring-application lifecycle
   (submit / counter-proposal / grant's moved point). The admin's **direct** `/admin/moorings`
   editor CRUD is **exempt** — admins place anywhere.
4. **Leave `claim_existing` as-is.** That "claim" (take a placed mooring) is a different verb
   from the zone; `ClaimMooringIfAvailable` and the `claim_existing` kind keep their names.
5. **Server resolves the field.** The apply request sends only the point; the server resolves
   which mooring field contains it (authoritative) and stores it. `claimBoxId` drops from the
   request body.

## 3. Data model (migration 0030)

- **Rename table** `claim_boxes` → `mooring_fields` (carries its `name`, `geom Polygon 4326`,
  GiST index, `tenant_id` index, RLS enable+force + `tenant_isolation` policy — all preserved
  by `ALTER TABLE ... RENAME`; rename the index/policy identifiers for cleanliness too).
- **Rename FK column** `permit_applications.claim_box_id` → `mooring_field_id` (still
  `REFERENCES mooring_fields(id) ON DELETE SET NULL`).
- **Collapse kinds:** in this order — (1) `UPDATE permit_applications SET kind='point' WHERE
  kind='claim_box';` **then** (2) swap the CHECK. The constraint is the **stale auto-named
  `mooring_applications_kind_check`** (created inline in `0016`, NOT renamed by the 0025 table
  rename — the same way `mooring_applications_status_check` survived). So:
  `ALTER TABLE permit_applications DROP CONSTRAINT mooring_applications_kind_check;` then
  `ADD CONSTRAINT permit_applications_kind_check CHECK (kind IS NULL OR kind IN
  ('point','claim_existing'));` (kind is nullable since 0025 — write the `kind IS NULL OR …`
  predicate explicitly). The column/table renames are independent objects and can happen before
  or after the CHECK swap. Existing `claim_box` rows already carry `requested_point` + the
  (renamed) `mooring_field_id`, so they convert losslessly.
- **Down migration** reverses: rename table + column back, then re-add a CHECK widened to
  include `claim_box` (re-using the original constraint name `mooring_applications_kind_check`
  for an exact round-trip). Widening a CHECK never rejects existing `point`/`claim_existing`
  rows, so the `claim_box→point` rows are not un-migrated — document this as the accepted,
  non-lossy asymmetry.
- Grandfathered: pre-existing `point` applications/moorings whose point is not inside any field
  are untouched (validation gates only *new* requests).

## 4. Spatial validation (the placement change)

`ValidateMooringPoint` (`backend/queries/spatial.sql` + `internal/spatial`) changes from
"inside harbor boundary, outside restricted, not too close" to:

> **inside some mooring field, outside every restricted area, not within any existing mooring's
> reserved radius.**

- The mooring field **replaces** the harbor boundary as the containment gate (a field is the
  new "where moorings may go"). Reason codes become **`outside_mooring_field`** (new, replaces
  `outside_harbor`), plus the unchanged `in_restricted_area` and `too_close_to_mooring`. The old
  query used `bool_or(ST_Covers(harbors.geom, point))`; the new one uses
  `bool_or(ST_Covers(mooring_fields.geom, point))` — **boundary-inclusive `ST_Covers`** (not
  `ST_Contains`) to match prior behavior so a point exactly on a field edge is accepted.
- **Empty-tenant fail-closed (intended):** `bool_or` over zero fields is `false`, so a tenant
  with **no mooring fields drawn** rejects *every* new-mooring request (`outside_mooring_field`)
  until the HM draws at least one field. This is the desired effect of "only inside a field" —
  call it out so it isn't a surprise; the apply UI should make "no fields yet" legible.
- Containment for the boolean is "inside *any* field." The same validation resolves the
  **containing field id** for storage at submit deterministically:
  `SELECT id FROM mooring_fields WHERE ST_Covers(geom, point) ORDER BY created_at LIMIT 1`
  (overlapping fields are allowed; the oldest wins the tiebreak). Returned (nullable) alongside
  the booleans so `Submit` records it without a second query.
- Drives both the live preview (`POST /moorings/validate`) and `Submit`. Clicking open water
  previews red (`outside_mooring_field`); inside a field previews green unless restricted/too-close.
- `internal/spatial` `ReasonsFor` is updated for the new boolean/reason. **Also update the
  hardcoded `outside_harbor` fallback in the `ValidateMooring` handler**
  (`internal/api/map_handlers.go` — the no-tenant/no-body fallback returns
  `Reasons:["outside_harbor"]`) → `outside_mooring_field`.

## 5. Application lifecycle

- **Kinds:** `point` (new mooring at a chosen point — now always inside a field; carries
  `mooring_field_id`) and `claim_existing` (unchanged). `claim_box` removed — delete the
  `KindClaimBox = "claim_box"` constant (`internal/applications/statemachine.go`) and clean up
  its references in `service.go` (the claim_box arm of the submit switch, the `PointInClaimBox`
  call, and any kind-label/validation sites).
- **Submit** (`internal/applications/service.go`, `spatialMooring` branch): for a `point`
  request, validate via the new `ValidateMooringPoint`; on success store the resolved
  `mooring_field_id`. The separate `PointInClaimBox` second-check is removed (folded into the
  one validation). `claim_existing` path unchanged (`ClaimMooringIfAvailable`).
- **Counter-proposal** (`propose`) and **grant's optional moved point** re-validate against the
  same rule (→ 422 `outside_mooring_field` if the HM moves it outside a field). This is part of
  *finalizing a boater request*, so the field requirement applies here (distinct from §6).
- The grant still creates the mooring at the validated point and assigns it (unchanged
  otherwise).

## 6. Admin scope (exempt)

The standalone admin mooring editor (`/admin/moorings` create/update) is **not** field-gated —
admins place moorings anywhere. Drawing/editing mooring fields and restricted areas is
unconstrained. Only the boater-facing application lifecycle (§5) enforces the field rule.

## 7. API

- Rename endpoints: `GET/POST /admin/mooring-fields`, `PUT/DELETE /admin/mooring-fields/{id}`
  (were `/admin/claim-boxes`). Same shapes.
- `MapData.claimBoxes` → `mooringFields` (FeatureCollection of named fields) — including the
  **`required` array** entry (`required: [settings, restrictedAreas, moorings, claimBoxes]` →
  `mooringFields`) and the Go DTO (`spatial.Service` `ClaimBoxes` field + its `json:"claimBoxes"`
  tag, the `newFC()` init, and the map-assembly loop).
- `ApplyRequest`: remove the `claim_box` kind from the `kind` description and **remove the
  `claimBoxId` field** (server resolves the field). `point`/`claim_existing` remain; `point`
  + `point`-geometry semantics unchanged except it must now fall in a field.
- `POST /moorings/validate` response: the reasons array now can include `outside_mooring_field`
  instead of `outside_harbor`.
- Regenerate both ends (`make generate`); `git diff` clean after.

## 8. Web

- **`map/MapView.tsx`:** rename the `claim` source/layer → `mooring-field` (keep the green
  zone styling). Remove the dedicated `claim_box` `MapPick` variant: in apply mode every click
  on water is a candidate `point` (validated live); a click on a placed mooring stays
  `claim_existing`. Validity (incl. `outside_mooring_field`) comes from the preview call.
- **`map/ApplyPanel.tsx`:** one "Apply for a mooring here" affordance using the validity/reason;
  remove the "Apply within this pre-approved zone" copy and the `claimBoxId` body field.
- **`pages/AdminHarbor.tsx`:** the claim-box draw/list/rename/delete target becomes **Mooring
  fields** (`Target` `"claim"` → `"mooring-field"`, list title/noun, default name "Mooring
  field N", endpoints). Drawing a field is unchanged mechanically.
- **`pages/MyApplications.tsx` / `pages/AdminApplications.tsx`:** drop the `claim_box` kind
  label; `point` reads as "New mooring."

## 9. Seeds

`backend/seed/seed.sql` + `prod_ptown.sql`: the demo "claim box" inserts target
`mooring_fields` and read as mooring fields (names unchanged or lightly reworded). The seeded
demo moorings already sit inside these zones in most cases; any that don't are grandfathered.

## 10. Testing

- **Spatial unit test** (`internal/spatial`): a point inside a field + clear → placeable; a
  point outside every field → `outside_mooring_field`; restricted / too-close still flagged;
  the resolved field id is returned for an inside point. **Update the shared `seedHarbor`
  fixture** to insert a `mooring_fields` polygon enclosing the existing "valid" coordinates —
  otherwise every legacy positive assertion regresses to `outside_mooring_field`. Flip the
  existing `outside_harbor` assertions (`validate_test.go`, `internal/api/map_e2e_test.go`) to
  `outside_mooring_field`, and **rewrite/remove `TestSubmitClaimBox`** (it exercises
  `KindClaimBox` + `PointInClaimBox`) as a `point`-inside-a-field case.
- **Apply e2e:** `point` inside a field → submits & grants (mooring created, `mooring_field_id`
  recorded); `point` on open water → 422 `outside_mooring_field`; `claim_existing` unaffected;
  the HM grant with a moved point outside a field → 422.
- **Admin exemption:** `/admin/moorings` create outside any field still succeeds.
- **Migration 0030** down-reversibility test (sibling pattern); the `claim_box→point` backfill
  is non-lossy.
- The cross-tenant **isolation test** stays green (renamed table keeps RLS forced).
- Slices 1–3 + the existing mooring/applications suites stay green.

## 11. Files (indicative)

- `backend/migrations/0030_mooring_fields.{up,down}.sql`, `backend/sqlc.yaml`.
- `backend/queries/{spatial,applications}.sql` (rename CRUD + the map union + extend
  `ValidateMooringPoint`; remove `PointInClaimBox`).
- `backend/internal/spatial/service.go` (rename + `ReasonsFor` + the field-resolving validate),
  `backend/internal/applications/service.go` (Submit/propose/grant validation + store field id;
  drop the claim_box branch), handlers + `internal/api` + `router.go`.
- `openapi/openapi.yaml` + regen.
- `web/src/map/{MapView,ApplyPanel}.tsx`, `web/src/pages/{AdminHarbor,MyApplications,AdminApplications}.tsx`.
- `backend/seed/*.sql`.
- `CLAUDE.md` (geospatial + applications sections: rename, the field-only placement rule, the
  new reason code, the admin exemption).

## 12. Out of scope / future

- **Rich editing of mooring fields & restricted areas** with the same Terra Draw select-mode
  gestures as harbor boundaries (drag white vertices, pull orange edge-midpoint handles to
  add+morph nodes, right-click to delete a vertex, drag the body; live lat/long mirror; explicit
  Save). Today only harbor boundaries are editable that way; fields/restricted are draw-only.
  **This is the user's stated next task — a separate spec → plan → build.**
- Renaming `claim_existing` / `ClaimMooringIfAvailable` (deliberately deferred).
- Per-field capacity/policy (a mooring field is just a zone today; capacity lives on permit
  types via the capacity-waitlists work).

## 13. Definition of done

"Claim box" is gone from the product — DB, API, code, and UI all say "mooring field." A boater
can request a new mooring **only** by picking a point inside a mooring field; open water
previews and submits as invalid (`outside_mooring_field`); `claim_existing` is unchanged; the HM
can still place moorings anywhere via the admin editor. Migration 0030 renames + collapses the
kinds reversibly, the isolation test stays green, and CLAUDE.md reflects the new model.
