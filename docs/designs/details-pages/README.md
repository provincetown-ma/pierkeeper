# Details and Index pages (harbormaster view): design draft 1

**Canvas (live, private until shared):** https://claude.ai/artifact/CQo3qzJ2W54ayyyYR4WWvP
**Date:** Oct 27, 2026
**Status:** Proposed, draft for review. This design does not change application code.
**Input:** the vessel detail brief (`docs/designs/vessel-details/`), the mooring details brief on the shared drive (`designs/mooring-details-page/README.md`) and `docs/design-system/information-architecture.md`. The mockups keep the admin bar and side menu of the Management Panel.
**Design system:** Harbor Master (https://claude.ai/artifact/HE3JmkK3ETxKqyQEja5N3D) and `docs/design-system/`.
**Issue:** #151 says what `master` has today and what is left to build. For Person Details in Tideline, see [`docs/designs/person-details/README.md`](../person-details/README.md) (`#462`).

The design has two parts:

- **Details Pages:** one layout for every record that the harbor office manages (moorings, permits, vessels, and related records; Person Details moved to `docs/designs/person-details/`).
- **Index Pages:** one list for every kind of record, drawn by one shared component, `IndexPage`.

## The screens

The pictures were rendered at 1 device pixel per CSS pixel, then reduced to 256 colors. A desktop picture is 1440 px wide and a phone picture is 390 px wide. The MessageComposer picture is 640 px wide.

### Details pages

| File | Width | State | What it shows |
|---|---|---|---|
| `screens/details-pattern-desktop.png` | 1440 | Normal | The pattern: the layout, what fills each slot on each page, the boxes and their default positions, and the order to build the other records. |
| `screens/mooring-desktop.png` | 1440 | Assigned | The Mooring page for M-114: the buoy picture, the field map with the swing circle, Mooring details, Tackle, Related people, Vessels, Permits, the message box and the Logbook. |
| `screens/mooring-available-desktop.png` | 1440 | Available | A banner with "Offer to the next person" and "Issue a permit". There is no holder, and the message box is off. |
| `screens/mooring-phone.png` | 390 | Assigned | The Mooring page in one column. |
| `screens/mooring-available-phone.png` | 390 | Available | The available state at phone width. |
| `screens/message-composer-desktop.png` | 640 | Normal | The one message box: Send by (In app, Email, SMS not set up), Add photos, Ask for a reply, and the note that says how the message goes. |

### Index pages

| File | Width | State | What it shows |
|---|---|---|---|
| `screens/index-pattern-desktop.png` | 1440 | Normal | The pattern: the numbered parts of an index, the table of every index, and the new Records group in the side menu. |
| `screens/people-index-desktop.png` | 1440 | Normal | The People index: saved views as tabs with counts, search, filters, columns and pages of 25. |
| `screens/people-index-selected-desktop.png` | 1440 | Rows selected | The bar for acting on many rows: Message, Export and the actions for the kind. |
| `screens/people-index-columns-desktop.png` | 1440 | Columns panel open | Staff choose and order the columns. |
| `screens/people-index-phone.png` | 390 | Normal | Each row becomes a card. Columns and the bar for many rows are desktop only. |
| `screens/vessels-index-desktop.png` | 1440 | Normal | The Vessels index. |
| `screens/moorings-index-desktop.png` | 1440 | List | The Moorings index as a list. |
| `screens/moorings-index-map-desktop.png` | 1440 | Map | The same records on the harbor map, colored by status. |
| `screens/places-index-desktop.png` | 1440 | Normal | The Racks, slips and dock boxes index. |
| `screens/permits-index-desktop.png` | 1440 | Normal | The Permits and licenses index. It opens on "Needs your action". |
| `screens/waitlists-index-desktop.png` | 1440 | Normal | The Waitlists index: one tab for each waitlist, sorted by place in line. |
| `screens/areas-index-desktop.png` | 1440 | List | The Mooring fields and areas index as a list. |
| `screens/areas-index-map-desktop.png` | 1440 | Map | The same areas on the harbor map. |

## Main design decisions

These are the canvas's "Decisions to review" notes.

### Details pages

1. Every Details page has two columns on desktop. Column A, the left third, holds facts and related records. Column B, the right two thirds, holds mainly the message box and the Logbook. On a phone, A comes first, then B. This replaces §0 of the mooring details brief.
2. FactsBox is the header, at A0. It spans both columns and stays at the top. It has three zones: a picture, who or what it is, and where it is on the map.
3. Every box is a component with a default position (A0, then A1, A2… and B1, B2…). Arrange boxes lets staff drag them. The layout of each staff member is saved for each page type.
4. "Type details" (FieldsBox, for example "Mooring details") always means the record's own facts. On the vessel page, "Person Details" becomes "Related people" and "Insurance" becomes "Documents".
5. Every linked row links to its own page and shows a role and where the link comes from.
6. One Logbook. It shows this record and the records linked to it, while they were linked. An entry about another record carries that record as a tag.
7. One MessageComposer. It writes to the person responsible for the thing.
8. Header pills show derived states only.
9. A banner shows a lifecycle state: vessel removed, person without an account, mooring available.

### Index pages

1. One component, `IndexPage` ([`#177`](https://github.com/arelplane/harbormaster/issues/177)), draws every index. On `1440 px` desktop viewports, it uses the shared [`#417`](https://github.com/arelplane/harbormaster/issues/417) Tideline sortable table instead of the older draft row layout. On `390 px` phone viewports, it keeps stacked cards and hides desktop-only column choosers, row checkboxes, and bulk bars.
2. Saved views are tabs with server-computed counts. The first tab is the default. Permits open on "Needs your action".
3. Staff choose and order optional columns inside [`#417`](https://github.com/arelplane/harbormaster/issues/417) ([`#197`](https://github.com/arelplane/harbormaster/issues/197)). The primary link column stays locked.
4. Every row opens its Details page, or the spatial editor for fields and areas. Other names in the row link to their own pages.
5. Staff select rows on desktop to message, export, or act on many records at once. Sending selected invoices (`I29`) and logging bulk inspections (`I33`) require a review step before saving.
6. Moorings and areas have List or Map (`HarborMap`), using identical filter predicates.
7. A Records group in the side menu holds every index. Users becomes People.
8. Organizations are a tab of People, not an index of their own.
9. All unbuilt fields (`Season`, `Rate class`, `Residency`, renewals, `Rules`, `HIN`, and `Depth`) wait for schema before shipping. Never fabricate defaults or guess values from free text.

## Tweaks

| Artboard | Tweaks |
|---|---|
| `Main`, `IndexPattern` | Brand color. |
| `Mooring`, `MooringPhone` | Brand color, phone layout, state (assigned or available), logbook filter (All, Inspections, Photos, Messages). |
| `IndexPage` and each index artboard | Kind of record, brand color, phone layout, rows selected, columns panel, and Map for moorings and areas. |
| `MessageComposer` | Recipient, "about", Add photos, Ask for a reply, Send by choices, SMS (not set up or available), a reason that replaces the form, brand color. |

## Fits with

- **The vessel detail brief** (`docs/designs/vessel-details/`). This pattern controls the vessel page too. To match it, the vessel page:
  - uses the two columns and this default layout: A0 FactsBox, A1 Vessel details, A2 Related people, A3 Permits, A4 Documents, B1 MessageComposer, B2 Logbook. FactsBox spans both columns.
  - renames "Person Details" to "Related people", and "Insurance" to "Documents", with the policy as the first row.
  - shows a tag on a logbook entry about another record, such as "M-114".
  - gets Arrange boxes.

  Issue #134 and its child issues build the vessel page from the older brief. Update them to follow this pattern.
- **The mooring details brief** (shared drive). Its §0 put the activity in the main column and the details in a right rail. Decision 1 above replaces it.
- **Information architecture** (`docs/design-system/information-architecture.md`):
  - Every Thing and Agreement gets a Details page. Happenings show in the Logbook. Invoices keep their own page.
  - Tackle is an Item, shown as a card on the Mooring page, not a page.
  - An Organization is a kind of Person.
  - The IA says today's code has no links between people, no Items and no organizations. The design needs all three.
- **The side menu.** The design names the groups Work, Records and Setup. The code names them Helm Station, Manifest and Engine Room (`web/src/nav/navLinks.ts`, migration 0095). The Details page mockups also show older link names ("Users", "Inventory", "Permits & applications"). Decide the names before the menu changes.
- **The code today.** Issue #151 compares each part of this design with `master` at `7ae7774`.

## Not designed yet

The pattern gives a default layout for these pages, but the canvas does not draw them:

- Permit and license (marked "next"), and Organization (marked "next").
- Rack slot, slip and dock box; Waitlist entry; Mooring field and other areas (marked "later").

The canvas shows these as buttons, but does not design them:

- The edit forms: Edit on each box, + Add a vessel, + Add a document.
- Send an invitation, Offer to the next person, Log inspection and Record a payment.
- Dragging a box, and the keyboard menu (Move up, Move down, Move to the other column).
- The photo viewer, and "Show earlier entries".
- What Message and Export do after staff select rows, and the filter menus.
- The resident's own view of these pages. Only the harbormaster's view is drawn.
- A phone index for any kind except People.

## Data in the mockups

All the data is sample data:

- The people, organizations and staff: Maria, Ana and Luis Costa, Robert Silva, Flyer's Mooring Service and Dana Reyes.
- The record numbers: M-114, K-017, W-0341, the application and invoice numbers, and the Harborline Mutual policy.
- The address and the counts, for example 461 moorings and 41 people waiting.
- "$[FEE]" stands for a mooring fee that the design does not set.
- "Imported from LynxLog" shows a planned import (#68). Nothing imports from LynxLog today.

Phone numbers use 555, and emails use example.com.

## Changes

- Oct 27, 2026: copied into the repository at `docs/designs/details-pages/`. The files in `canvas/` match canvas version 1793074955-9df0. The pictures in `screens/` were rendered from those files.
- Dec 09, 2026: added physical evidence rules from issue [`#195`](https://github.com/arelplane/harbormaster/issues/195) ([`docs/architecture/maps.md`](../../architecture/maps.md)).
- Dec 09, 2026: added the bounded index data source matrix and bulk action contracts from issue [`#160`](https://github.com/arelplane/harbormaster/issues/160).
- Dec 10, 2026: documented Mooring Details inspection status, inline `Log inspection` and `Correct inspection` `FormShell` layout, and `Logbook` history rules from issue [`#481`](https://github.com/arelplane/harbormaster/issues/481).
- Dec 10, 2026: documented the inline mooring position-check form layout and map overlay rules for issue [`#480`](https://github.com/arelplane/harbormaster/issues/480).

## Physical evidence rules for the mooring page (issue #195)

- **Inspections:** an inspection record requires a date, an inspector name, and a result (`pass`, `needs_work`, or `fail`). Corrections supersede the prior record instead of overwriting history. Incomplete records never display as passed.
- **Position checks:** an observed position records the offset in meters against the municipality tolerance (`10` meters by default) without moving the permitted mooring point. Only a Town Admin can adopt an observed point after spatial validation passes.
- **Depth readout:** the mooring page shows surveyed `MLLW` depth as the primary depth when available. It falls back to manual `measured_depth_m` when no survey covers the point, and displays `unknown` without a default value when neither exists.
- **Mooring photos:** inspection and hardware photos on a mooring are always visible to Town Admins and the current permit holder. Non-holders, former holders, and other municipalities cannot see them.

## Mooring inspection status, inline FormShell, and Logbook rules ([`#481`](https://github.com/arelplane/harbormaster/issues/481))

Under Tideline `DetailsLayout` (`docs/design-system/brief.md`), `MooringPage` (`web/src/moorings/MooringPage.tsx`) surfaces mooring inspection status, inline logging, and correction history in one record view:

- **`FactsBox` header status (`GET /api/v1/admin/moorings/{id}/inspections`):** renders a shape-first `StateGlyph` pill (`Current` -> `held`, `Needs work` -> `asked_for`, `Failed` -> `lapses_soon`, `Overdue` -> `lapses_soon`, `Uninspected` -> `open`) and a `.tideline-tabular` `Next inspection due` date (`—` when uninspected or missing).
- **Inline `Log inspection` and `Correct inspection` layout (`web/src/moorings/InspectionForm.tsx`):**
  - Clicking the Chart-magenta (`#C8197C`) `Log inspection` action in `FactsBox` or `Correct` on an active inspection in `Logbook` opens an inline `Depth 2` frosted panel (`tideline-glass-task`) in the right column above `Logbook`.
  - The form wraps inputs in `FormShell` (never nested inside another `<form>`), uses `min-h-11` (`44 px`) touch targets at `1440 px` and `390 px`, and labels the `#C8197C` primary submit button `Log inspection` (create) or `Correct` (supersession).
  - Fields include inspection date (`inspectedAt`), inspector name (`inspectorName`), result (`pass`, `needs_work`, `fail`), notes (`notes`), and an optional report document (`reportDocumentId`).
  - Client validation and server `ErrorResponse { message, field }` responses map inline to the matching field with `aria-invalid`, preserve all unsaved draft values, and offer an inline `Retry` control.
  - Saving (`POST /api/v1/admin/moorings/{id}/inspections`) or correcting (`POST /api/v1/admin/moorings/{id}/inspections/{inspectionId}/correct`) refreshes `FactsBox` summary, inspection history, and `Logbook` immediately.
- **`Logbook` history (`scope={{ kind: "mooring", id }}`):** lists active and superseded inspection records alongside mooring feed events with `.tideline-tabular` timestamps, `StateGlyph` result pills, supersession badges (`Superseded` on replaced rows and correction context on replacement rows), authorized report links (`/admin/documents/{id}` for Authority Admins only), and `Correct` actions on active inspections.

### Inline position-check layout on Mooring Details (issue #480)

1. **`FactsBox` (`A0`):** Town Admins see a shape-first `StateGlyph` pill (`On position`, `Off position`, or `Position: Unchecked`) and the latest observed offset in `.tideline-tabular` using the Authority's unit (`ft` or `m`). Load failures render an inline alert with **Try again**.
2. **Column A (left third on `1440 px`, first on `390 px`):** holds **Mooring details** (including the autosaved **Physical state** selector) and **Custom fields** (`FieldsBox` / `FormShell`).
3. **Column B (right two thirds on `1440 px`, second on `390 px`):** holds **Mooring photos**, **Position checks**, and the mooring-scoped **Logbook** for Town Admins. Customer and Visitor views omit Admin inspection, position-check, and Logbook controls and render zero form inputs.
4. **Inline `PositionCheckForm` (`FormShell`):** clicking the Chart magenta (`#C8197C`) **Record position check** button opens a Depth 2 Task frosted panel (`.tideline-glass-task`) inside the card flow. `FormShell` accepts `embedded` so the tree never nests a `<form>` inside another `<form>`.
5. **Fields and draft preservation:** **Observed latitude**, **Observed longitude**, and optional **GPS accuracy (m)** use `Geist Mono` (`.tideline-mono`). A blank accuracy input submits `accuracyM: null`. Server `ErrorResponse { message, field }` errors and request failures render inline and preserve all typed draft values.
6. **Separate map overlay and refresh:** `HarborMap` (`size="panel"`) keeps `moorings.geom` unchanged and renders the selected observation in a separate `observed-position-*` layer controlled by **Show observed point on map** and per-row **Inspect on map** buttons. Saving a check collapses the form and refreshes `FactsBox`, `HarborMap`, and `Logbook` (`mooring.position_checked` with `.tideline-tabular` distance in the Authority's unit). All interactive controls meet the `44 px` (`min-h-11`) dock touch target.

## Bounded index data sources and bulk action contracts ([`#160`](https://github.com/arelplane/harbormaster/issues/160), `GH151-I00`)

This contract locks the data sources, null rules, access checks, filters, and bulk actions for all seven record indexes. Dependent issues ([`#165`](https://github.com/arelplane/harbormaster/issues/165), [`#177`](https://github.com/arelplane/harbormaster/issues/177)–[`#185`](https://github.com/arelplane/harbormaster/issues/185), [`#197`](https://github.com/arelplane/harbormaster/issues/197), [`#199`](https://github.com/arelplane/harbormaster/issues/199)–[`#204`](https://github.com/arelplane/harbormaster/issues/204), [`#247`](https://github.com/arelplane/harbormaster/issues/247), [`#248`](https://github.com/arelplane/harbormaster/issues/248), [`#249`](https://github.com/arelplane/harbormaster/issues/249), [`#253`](https://github.com/arelplane/harbormaster/issues/253)–[`#255`](https://github.com/arelplane/harbormaster/issues/255), [`#477`](https://github.com/arelplane/harbormaster/issues/477), [`#478`](https://github.com/arelplane/harbormaster/issues/478)) cite these rules before locking OpenAPI or SQL plans.

### 1. Settled product rules ([`#160`](https://github.com/arelplane/harbormaster/issues/160))

1. **Desktop layout ([`#417`](https://github.com/arelplane/harbormaster/issues/417)):** The shared [`#417`](https://github.com/arelplane/harbormaster/issues/417) Tideline sortable table replaces the older [`#177`](https://github.com/arelplane/harbormaster/issues/177) desktop row layout. Phone views (`390 px`) keep stacked cards and omit `Columns`, row checkboxes, and header `Export CSV`.
2. **Unbuilt fields wait for schema:** `Season`, `Rate class`, `Residency`, renewals, `Rules`, `HIN`, and `Depth` wait for schema before shipping. The server and web client never fabricate defaults or parse values from free text.
3. **Global vessel counts in People ([`#180`](https://github.com/arelplane/harbormaster/issues/180)):** The `People` index counts all global vessels owned by each identity, not only usage inside one municipality. The directory query enforces Admin authorization and town membership inside `WithTenantTx`. `ListTenantUsers` in [`auth.sql`](../../../backend/queries/auth.sql) counts global `vessels` by `identity_id`, and [`#180`](https://github.com/arelplane/harbormaster/issues/180) adds `removed_at IS NULL`. The query returns only the integer count and never exposes foreign vessel records.
4. **Explicit review for bulk actions (`I29`, `I33`):** Sending selected invoices (`I29`) and logging bulk inspections (`I33`) require an explicit review step before saving. Clicking the selection bar button never writes records or sends emails immediately.

### 2. Global index invariants ([`#165`](https://github.com/arelplane/harbormaster/issues/165))

- **Path tenancy and RLS:** Every directory and bulk endpoint derives the municipality from the URL path through `tenancy.FromContext`. All queries run inside `db.Store.WithTenantTx` with forced row-level security (`RLS`).
- **Admin gate first:** Handlers check Admin (or allowed Mooring Servicer for `I33`) permissions before running count or row queries. Unauthorized callers receive `401` or `403`.
- **Null and zero distinction:** Missing, unconfigured, or unmeasured values display as `—` or `unknown`. Boolean `false` and numeric `0` stay distinct from `null` or `unknown`.
- **Deterministic paging and sort:** Every index uses `page` (default `1`), `pageSize` (default `25`, server-bounded), and appends a deterministic `id` tie-break to every sort clause. Invalid parameters return `400 ErrorResponse { message, field }`.
- **Existing array endpoints stay intact:** Unpaged endpoints (`GET /api/v1/admin/users`, `GET /api/v1/admin/vessels`, `GET /api/v1/admin/inventory/{rootId}`, `ListMoorings`, `ListPublicMoorings`) stay intact for pickers and maps.

### 3. Cross-slice data contracts (`I37`–`I42`)

#### `I37`: Season filter

- **Schema check ([`schema.sql`](../../../backend/internal/db/schema.sql)):** `harbor_settings.season` stores one free-text label (`text`). `moorings.season` stores nullable text. `permits` stores `period_start` and `period_end` (`date`), with no `seasons` table and no `season_id` column.
- **Contract:** The `Season` filter on `Permits and licenses` is `Schema pending`. Never infer seasons from `harbor_settings.season`, `permit_types.billing_period`, or date substrings.
- **Target rule:** A future tenant-scoped `seasons` table (`RLS` forced) will store `id`, `name`, `starts_on`, and `ends_on` with inclusive `[starts_on, ends_on]` bounds. Permits without a `season_id` display `unknown` (`—`) and never default to the active season.

#### `I38`: Rate class

- **Schema check ([`schema.sql`](../../../backend/internal/db/schema.sql)):** `moorings.use_class` stores a nullable text value ([`#164`](https://github.com/arelplane/harbormaster/issues/164) adds validated definitions). `permit_types` stores flat or per-foot pricing, with no `rate_classes` table and no `permits.rate_class_id`.
- **Contract:** `Rate class` on `Permits and licenses` and `Waitlists` is `Schema pending` and stays separate from `Residency` (`I39`).
- **Target rule:** A future `rate_classes` table and assignment record (`rate_class_id`, `effective_from`, `effective_to`) will hold explicit municipal rate tiers (`Resident`, `Non-resident`, `Commercial`, `Municipal`). Only a Town Admin edits rate classes inside `WithTenantTx`. Never infer `Rate class` from `mailing_address`, `commercial`, or free text.

#### `I39`: Residency and contact summaries

- **Schema check ([`schema.sql`](../../../backend/internal/db/schema.sql)):** `identities.profile_values` holds `mailing_address` and `seasonal_address` (`profile_fields`). No `residency_status` column exists on `users` or `identities`. [`evidence_records`](../../../backend/migrations/0137_typed_evidence.up.sql) supports `evidence_kind = 'residency'` with `subject_kind = 'person'`, `verification_state` (`unverified` | `checked`), `effective_on`, `expires_on`, and `superseded_at IS NULL`.
- **Contract:** The `Residency` column and filter on `People` are `Schema pending` until a bounded residency rule or [`#193`](https://github.com/arelplane/harbormaster/issues/193) residency-evidence workflow ships.
- **Target rule:** Read residency only from configured residency fields or active `evidence_records` (`evidence_kind = 'residency'`, `superseded_at IS NULL`). Show `checked` records within `[effective_on, expires_on]` as verified, `Customer` uploads as `Unverified`, and absent records as `Unknown` (`—`). Never guess residency from city or ZIP codes in `mailing_address`. Contact summaries read only `identities.email` and `identities.phone`.

#### `I40`: Renewals and offers in queues

- **Schema check ([`schema.sql`](../../../backend/internal/db/schema.sql)):** `permit_applications` stores `status` (`waitlisted` | `offered`), `waitlisted_at`, `offered_mooring_id`, and `rejected_mooring_offers`. `permit_application_events` stores status transitions. [`#53`](https://github.com/arelplane/harbormaster/issues/53) adds superseding renewal records on `permits`, and no waitlist seasonal-renewal table exists yet.
- **Contract:**
  - `This season` and the `Renewed` filter are `Schema pending` ([`#53`](https://github.com/arelplane/harbormaster/issues/53) and waitlist renewal schema). Never fabricate renewal status from `permit_applications.updated_at` or `charges`.
  - `Offer` reads `permit_applications.status = 'offered'`, `offered_mooring_id` (plus mooring label), and latest offer/decline rows in `permit_application_events`.
  - Queue rank (`#`) always orders by `waitlisted_at ASC NULLS LAST, id ASC` across the full queue before search or paging. Declining an offer with `stay = true` preserves `waitlisted_at`.

#### `I41`: Area sources (`Kind`, `Rules`, `Waiting`)

- **Schema check ([`schema.sql`](../../../backend/internal/db/schema.sql)):** Spatial areas live in `mooring_fields`, `restricted_areas`, `harbors`, and `permit_types` (`spatial_mode = 'area'`, `area_geom`). Waitlists attach only to `permit_types` (`permit_applications.permit_type_id`), not to `mooring_fields` ([`#4`](https://github.com/arelplane/harbormaster/issues/4)). No area-rules table exists.
- **Contract:**
  - `Kind` maps strictly to the source table (`mooring_fields` -> `Mooring field`, `restricted_areas` -> `Restricted`, `permit_types` with `spatial_mode = 'area'` -> `Permit area`, `harbors` -> `Harbor`).
  - `Rules` is `Schema pending` (structured area-rule schema alongside [`#164`](https://github.com/arelplane/harbormaster/issues/164)). Never parse rules from `harbor_settings.description` or area names.
  - `Waiting` is `Schema pending` ([`#4`](https://github.com/arelplane/harbormaster/issues/4)). Waitlists per field require [`#4`](https://github.com/arelplane/harbormaster/issues/4). Never copy the permit-wide `CountWaitlistedApplications` count onto each mooring field. Restricted areas always show `—` (`not applicable`).

#### `I42`: Optional columns across all seven indexes

| Index | Optional column | Authorized source or schema gate | Null / unknown rule | Readiness |
|---|---|---|---|---|
| `People` | `Customer since` | `users.created_at` (formatted date) | Never null (`NOT NULL`) | `Built on staging` |
| `People` | `Mailing address` | `identities.profile_values->'mailing_address'` | `—` when absent or empty object | `Built on staging` |
| `People` | `Preferred contact` | No column or built-in profile key in [`profile/catalog.go`](../../../backend/internal/profile/catalog.go) | `unknown` (`—`); never infer from email or phone | `Schema pending` |
| `Vessels` | `Hull ID` (`HIN`) | Configurable `vessels.field_values->>'hull_id'` (first-class identity `HIN` waits for schema) | `unknown` (`—`) when absent or unconfigured | `Schema pending` (first-class `HIN`; JSONB key exists in [`vessels/catalog.go`](../../../backend/internal/vessels/catalog.go)) |
| `Vessels` | `Draft` | `vessels.field_values->>'draft_ft'` (numeric, unit `ft`) | `unknown` (`—`) when absent; `0` stays `0` | `Built on staging` |
| `Vessels` | `Make and model` | `vessels.field_values->>'make'` and `vessels.field_values->>'model'` | Join non-empty parts; `—` if both empty | `Built on staging` |
| `Moorings` | `Depth at MLLW` | Survey `DepthAtPoint` (`depth_surveys`), fallback `moorings.measured_depth_m` ([`#195`](https://github.com/arelplane/harbormaster/issues/195)) | `unknown` (`—`) when neither exists | `Schema built (0138)`; API pending ([`#247`](https://github.com/arelplane/harbormaster/issues/247)) |
| `Moorings` | `Rated to` | `moorings.rated_capacity_ft` (`numeric(6,2)`) | `unknown` (`—`) when null; `0` stays `0` | `Schema built (0135)`; API pending ([`#196`](https://github.com/arelplane/harbormaster/issues/196), [`#247`](https://github.com/arelplane/harbormaster/issues/247)) |
| `Moorings` | `Anchor` | No `anchor` column or `tackle` table in [`schema.sql`](../../../backend/internal/db/schema.sql) | `unknown` (`—`) | `Schema pending` |
| `Places` | `Level`, `Width`, `Power` | Configured `inventory_trait_defs` (`key`) and `inventory_nodes.traits` (`jsonb`) on that root | `unknown` (`—`) when key absent; `false`/`0` distinct | `Built on staging` (configurable traits) |
| `Permits` | `Rate class` | Future `rate_classes` assignment (`I38`) | `unknown` (`—`) | `Schema pending (I38)` |
| `Permits` | `Applied on` | `permit_applications.created_at` | `—` for backfilled permits (`application_id IS NULL`) | `Built on staging` |
| `Permits` | `Conditions` | `permits.conditional`, `permits.standard_conditions`, `permits.special_conditions` | `None` when `conditional = false` and texts empty | `Built on staging` |
| `Waitlists` | `Entry number` | `permit_applications.application_number` (`YYYY-NNNN`) | Never null (`NOT NULL`) | `Built on staging` |
| `Waitlists` | `Fee paid` | Sum of `charges` (`kind = 'waitlist_fee'`, `status = 'paid'`) per `application_id` | `—` when fee is `$0.00` or uncharged; `$0.00` if zero | `Built on staging` |
| `Areas` | `Depth range` | Min/max MLLW depth from `depth_surveys` over area polygon | `unknown` (`—`) when no survey covers area | `Schema pending` ([`#185`](https://github.com/arelplane/harbormaster/issues/185)) |
| `Areas` | `Notices` | No `harbor_notices` table in [`schema.sql`](../../../backend/internal/db/schema.sql) | `unknown` (`—`) | `Schema pending` |

---

### 4. Bounded contract matrix for all seven indexes

#### 4.1 People (`/console/users` — [`#180`](https://github.com/arelplane/harbormaster/issues/180), [`#199`](https://github.com/arelplane/harbormaster/issues/199))

- **Saved views:** `All`, `Holders` (has `permits.status = 'active'`), `Waiting` (has `permit_applications.status IN ('waitlisted', 'offered')`), and `Balance due` (sum of `charges.status = 'owed'` > `0`). Also includes `No account` (`identities.password_hash IS NULL` or phone-only) and `Organizations` (`Schema pending`, [`#168`](https://github.com/arelplane/harbormaster/issues/168)).
- **Search:** Case-insensitive match on `identities.display_name`, `identities.profile_values->>'full_name'`, `identities.email`, and `identities.phone`.
- **Default sort:** Name ascending (`COALESCE(NULLIF(display_name, ''), email, phone), users.id`).

| Column / Filter | Authorized DB source | Null / unknown rule | Access & tenancy rule | Filter & sort rule | Schema readiness |
|---|---|---|---|---|---|
| `Name` | `identities.display_name` (fallback `email`, `phone`); `users.id` link; kind sublabel | Never blank (`personLabel`); kind waits on [`#168`](https://github.com/arelplane/harbormaster/issues/168) | `WithTenantTx` on `users` (`RLS`); joins `identities`; Admin only | Searchable; default sort key + `users.id` tie-break | `Built on staging` (organizations [`#168`](https://github.com/arelplane/harbormaster/issues/168) pending) |
| `Residency` (col & filter) | Future residency field or verified [`evidence_records`](../../../backend/migrations/0137_typed_evidence.up.sql) (`I39`) | `Unknown` (`—`) when unverified or missing | `WithTenantTx`; Admin only; never read foreign town records | Exact filter on resolved residency code once schema ships | `Schema pending (I39)` |
| `Contact` | `identities.email`, `identities.phone` | `—` when field is null/empty; phone-only shows phone | Admin only inside `WithTenantTx`; PII excluded from unauthenticated paths | Searchable; not sortable | `Built on staging` |
| `Holds` (col & filter) | Active `permits` (`permit_number` / location label) and active `waitlisted`/`offered` apps (`application_number`) | `—` when zero active permits and zero waitlist rows | `WithTenantTx` on `permits` and `permit_applications` (`RLS`) | Filter by `Any hold` / `Active permit` / `Waitlisted` / `None` | `Built on staging` |
| `Vessels` | `COUNT(v.id)` from global `vessels` (`ListTenantUsers` in [`auth.sql`](../../../backend/queries/auth.sql)); [`#180`](https://github.com/arelplane/harbormaster/issues/180) adds `v.removed_at IS NULL` | `0` stays `0` (not `—`); never null | Global owner count per [`#160`](https://github.com/arelplane/harbormaster/issues/160); Admin directory only; returns integer count only | Sortable numeric count; never leaks foreign vessel details | `Built on staging` (`ListTenantUsers`); `removed_at` filter pending ([`#180`](https://github.com/arelplane/harbormaster/issues/180)) |
| `Balance` | Sum of `charges.amount_cents` where `holder_user_id = users.id AND status = 'owed'` | `$0.00` when zero owed; `—` if no billing history | `WithTenantTx` on `charges` (`RLS`); Admin only | Drives `Balance due` view; sortable numeric | `Built on staging` |
| `Account` (col & filter) | `users.status`, `users.role`, `identities.password_hash IS NOT NULL`, `identities.email_verified_at` | `No account` when `password_hash IS NULL`; `No email` when `email IS NULL` | Admin only; never expose `password_hash` or auth tokens | Filter by `Active`, `Deactivated`, `No account`, `Staff` | `Built on staging` (invite flag in [`#169`](https://github.com/arelplane/harbormaster/issues/169)) |
| `Kind` (filter) | Individual vs Organization record ([`#168`](https://github.com/arelplane/harbormaster/issues/168)) | `Individual` only until [`#168`](https://github.com/arelplane/harbormaster/issues/168) lands | `WithTenantTx`; Admin only | Exact filter `individual` / `organization` | `Schema pending` ([`#168`](https://github.com/arelplane/harbormaster/issues/168)) |
| Optional: `Customer since`, `Mailing address`, `Preferred contact` | `users.created_at`; `identities.profile_values->'mailing_address'`; `Preferred contact` unbuilt | `—` for empty address or unbuilt `Preferred contact` | Admin only; `mailing_address` PII restricted to town Admins | Display only; no sort on address | `Built` except `Preferred contact` (`Schema pending`) |

#### 4.2 Vessels (`/console/vessels` — [`#181`](https://github.com/arelplane/harbormaster/issues/181), [`#200`](https://github.com/arelplane/harbormaster/issues/200))

- **Saved views:** `All`, `On a location` (active permit with `mooring_id` or `inventory_unit_id`), `Insurance needed` (missing or expired required policy), and `Removed` (`vessels.removed_at IS NOT NULL`).
- **Search:** Case-insensitive match on `vessels.name`, `vessels.field_values->>'registration_number'`, and `vessels.field_values->>'hull_id'`.
- **Default sort:** Vessel name ascending (`vessels.name, vessels.id`).

| Column / Filter | Authorized DB source | Null / unknown rule | Access & tenancy rule | Filter & sort rule | Schema readiness |
|---|---|---|---|---|---|
| `Vessel` | `vessels.name`, `vessels.vessel_type_name`, `vessels.hero_photo_id`, `vessels.removed_at` | Never blank; `Removed` badge when `removed_at IS NOT NULL` | Rooted in `tenant_vessel_usage` (`security_invoker=true`) inside `WithTenantTx`; never read unlinked global vessels | Searchable; default sort `vessels.name, vessels.id` | `Built on staging` ([`vessels.sql`](../../../backend/queries/vessels.sql)) |
| `Owner` | `identities.display_name` (fallback `email`, `phone`) via `vessels.identity_id`; `users.id` link in current town | `Owner unknown` when `vessels.identity_id IS NULL` | `LEFT JOIN identities`; town record link only when `users` row exists here; Admin only | Searchable via owner or sortable by owner label | `Built on staging` |
| `LOA` | `vessels.length_ft` (`double precision`, unit `ft`) | Never null (`CHECK > 0`) | Usage-linked via `tenant_vessel_usage`; Admin only | Sortable numeric (`length_ft`) | `Built on staging` |
| `Registration` | `vessels.field_values->>'registration_number'` | `—` when absent or empty | Usage-linked via `tenant_vessel_usage`; Admin only | Searchable; sortable text | `Built on staging` |
| `On` (`Location` filter) | Active `permits` (`mooring_id` -> `moorings.label`; `inventory_unit_id` -> unit path label) linked via `permit_applications.vessel_id` | `—` when no active permitted location | `WithTenantTx` on `permits` and `permit_applications` (`RLS`) | Filter `On a location` vs `Not on a location` | `Built on staging` |
| `Insurance` (col & filter) | `vessels.insurance_policy_id` -> `insurance_policies.expiry_date`, plus `vessel_types.insurance_required` and `vessels.commercial` | `Not needed` when type policy is optional; `Not checked` / `Missing` when required and null | `LEFT JOIN insurance_policies` only for vessels in `tenant_vessel_usage` | Filter `Valid`, `Expiring`, `Expired`, `Missing`, `Not needed` | `Built on staging` |
| `Type` (filter) | `vessels.vessel_type_id` / `vessel_types` (current town catalog) | Never null (`NOT NULL`) | `WithTenantTx` on `vessel_types` (`RLS`) | Exact filter by `vessel_type_id` | `Built on staging` |
| `Commercial` (filter) | `vessels.commercial` (`boolean`) | `false` stays `No` (`false` distinct from `unknown`) | Usage-linked via `tenant_vessel_usage`; Admin only | Exact boolean filter (`true` / `false`) | `Built on staging` |
| Optional: `Hull ID` (`HIN`), `Draft`, `Make and model` | `vessels.field_values->>'hull_id'`, `draft_ft`, `make`, `model` | `unknown` (`—`) when absent; numeric `0` distinct | Usage-linked via `tenant_vessel_usage`; Admin only | `Hull ID` searchable; `Draft` sortable numeric | `Built` as JSONB keys; first-class `HIN` `Schema pending` |

#### 4.3 Moorings (`/console/moorings` — [`#247`](https://github.com/arelplane/harbormaster/issues/247), [`#253`](https://github.com/arelplane/harbormaster/issues/253))

- **Saved views:** `All`, `Assigned` (`status = 'assigned'`), `Available` (`status = 'available'`), and `Inspection due` (no passing active inspection or past cadence). `Off position` shows moorings whose latest `mooring_position_checks` row has `off_position = true` and `adopted_at IS NULL`.
- **Modes:** `List` and `Map` (`HarborMap`), sharing identical filter predicates.
- **Search:** Case-insensitive match on `moorings.label`, `moorings.permit_number`, holder name, and vessel name.
- **Default sort:** Mooring label ascending (`moorings.label, moorings.id`).

| Column / Filter | Authorized DB source | Null / unknown rule | Access & tenancy rule | Filter & sort rule | Schema readiness |
|---|---|---|---|---|---|
| `Mooring` | `moorings.label`, plus spatial containment in `mooring_fields.name` | `—` for field sublabel if outside all `mooring_fields` | `WithTenantTx` on `moorings` and `mooring_fields` (`RLS`) | Searchable; default sort `moorings.label, moorings.id` | `Built on staging` ([`spatial.sql`](../../../backend/queries/spatial.sql)) |
| `Holder` | Active `permits.holder_user_id` -> `users`/`identities` (or `moorings.owner_user_id` during migration) | `—` when unassigned (`available`, `expired`, `removed`) | `WithTenantTx` (`RLS`); Admin read; public map obeys `ownership_visibility` | Searchable; sortable text | `Built on staging` (dated tenure [`#176`](https://github.com/arelplane/harbormaster/issues/176), [`#232`](https://github.com/arelplane/harbormaster/issues/232) pending) |
| `Vessel` | Active permit application's `vessels` (`name`, `length_ft`) or `moorings.vessel_name`/`vessel_loa_ft` | `—` when unassigned or no vessel linked | `WithTenantTx`; usage-linked vessel read | Searchable; sortable by vessel name | `Built on staging` |
| `Use class` (col & filter) | `moorings.use_class` (`text`, nullable) | `unknown` (`—`) when null | `WithTenantTx` (`RLS`); Admin only | Exact filter on validated classes ([`#164`](https://github.com/arelplane/harbormaster/issues/164)) | `Schema built (0135)`; definitions pending ([`#164`](https://github.com/arelplane/harbormaster/issues/164), [`#196`](https://github.com/arelplane/harbormaster/issues/196)) |
| `Next inspection` (`Inspection` filter) | Latest active `mooring_inspections` (`superseded_at IS NULL`) + `harbor_settings.mooring_inspection_interval_months` | `Uninspected` / `—` when no active inspection exists (`passed = false`) | `WithTenantTx` (`RLS`); Admin and assigned Servicers ([`#44`](https://github.com/arelplane/harbormaster/issues/44)) | Filter `Due`, `Overdue`, `Passed`, `Needs work`, `Failed`, `Uninspected`; sortable date | `Schema built (0138)`; directory API pending ([`#230`](https://github.com/arelplane/harbormaster/issues/230), [`#247`](https://github.com/arelplane/harbormaster/issues/247)) |
| `Status` (col & filter) | `moorings.status` (tenure), `moorings.physical_state` ([`#159`](https://github.com/arelplane/harbormaster/issues/159)), and latest `mooring_position_checks.off_position` | `physical_state` defaults to `unknown`; never invent installed tackle | `WithTenantTx` (`RLS`); Admin read | Filter by tenure `status` and `physical_state` | `Schema built (0135, 0138)`; API pending ([`#219`](https://github.com/arelplane/harbormaster/issues/219), [`#247`](https://github.com/arelplane/harbormaster/issues/247)) |
| `Field` (filter) | Spatial `ST_Covers(mooring_fields.geom, moorings.geom)` | `Outside fields` option for exempt admin moorings | `WithTenantTx` (`RLS`) | Exact filter by `mooring_field_id` | `Built on staging` |
| Optional: `Depth at MLLW`, `Rated to`, `Anchor` | `DepthAtPoint` / `moorings.measured_depth_m`; `moorings.rated_capacity_ft`; `Anchor` unbuilt | `unknown` (`—`) when null or off-survey; `0` stays `0` | `WithTenantTx` (`RLS`); Admin only | `Depth` and `Rated to` sortable numeric | `Depth` & `Rated to` in [`schema.sql`](../../../backend/internal/db/schema.sql) ([`#247`](https://github.com/arelplane/harbormaster/issues/247)); `Anchor` `Schema pending` |

#### 4.4 Racks, slips and dock boxes (`/console/inventory-records/:rootId` — [`#183`](https://github.com/arelplane/harbormaster/issues/183), [`#202`](https://github.com/arelplane/harbormaster/issues/202))

- **Saved views:** `All`, one tab per active tree root (`inventory_nodes` where `parent_id IS NULL`), and `Available` (active unit below `capacity` with active ancestors).
- **Search:** Case-insensitive match on `inventory_nodes.code`, `inventory_nodes.name`, ancestor group path, holder name, and vessel name.
- **Default sort:** Place code or name ascending (`COALESCE(NULLIF(code, ''), name), inventory_nodes.id`).

| Column / Filter | Authorized DB source | Null / unknown rule | Access & tenancy rule | Filter & sort rule | Schema readiness |
|---|---|---|---|---|---|
| `Place` | `inventory_nodes.code`, `name`, `path` (`uuid[]` ancestor labels), `shares_location` | Never blank (`unitTitle`: `code` else `name`) | `WithTenantTx` on `inventory_nodes` (`RLS`); rejects foreign `rootId` with `404` | Searchable; default sort by code/name + `id` tie-break | `Built on staging` ([`inventory.sql`](../../../backend/queries/inventory.sql)) |
| `Type` (col & filter) | Root name or linked `permit_types.name` via `permit_type_inventory` over `path` | `Unlinked` (`—`) when no permit type links the subtree | `WithTenantTx` (`RLS`); Admin only | Filter by root or linked `permit_type_id` | `Built on staging` |
| `Holder` | Active `permits.holder_user_id` -> `users`/`identities` (`capacity = 1` shows name; `capacity > 1` or `NULL` shows `"N holders"`) | `—` when `held = 0` | `WithTenantTx` (`RLS`); Admin only (never exposed on public inventory reads) | Searchable; sortable text | `Built on staging` |
| `Vessel` | Active permit's `permit_applications.vessel_id` -> `vessels.name` / `length_ft` | `—` when unheld, no vessel required, or shared pool (`capacity <> 1`) | `WithTenantTx` (`RLS`); usage-linked | Searchable | `Built on staging` |
| `Term` | Active `permits.period_start` to `permits.period_end` | `Open-ended` when `period_end IS NULL` on active permit; `—` when unoccupied | `WithTenantTx` (`RLS`); Admin only | Sortable by `period_end` | `Built on staging` |
| `Status` (col & filter) | Node and ancestor `active` flags (`NOT EXISTS` retired ancestor) + active `permits` count vs `inventory_nodes.capacity` | `Retired` if self or any ancestor in `path` has `active = false`; `Open`, `Occupied`, or `"N of M open"` / `"No limit · N permits"` | `WithTenantTx` (`RLS`); Admin only | Filter `Open`, `Occupied`, `Retired` | `Built on staging` |
| `Site` (filter) | Direct child group or ancestor group in `inventory_nodes.path` | `Root` when unit sits directly under root | `WithTenantTx` (`RLS`) | Filter by ancestor group `node_id` | `Built on staging` |
| Optional: `Level`, `Width`, `Power` | Configured `inventory_trait_defs` (`key`) and `inventory_nodes.traits->>key` | `unknown` (`—`) when trait key absent or null; `false` and `0` stay distinct | `WithTenantTx` (`RLS`); schema validated per `root_id` | Filterable/sortable only when defined on the active root | `Built on staging` (configurable traits) |

#### 4.5 Permits and licenses (`/console/permits` registry — [`#182`](https://github.com/arelplane/harbormaster/issues/182), [`#201`](https://github.com/arelplane/harbormaster/issues/201))

- **Saved views:** `Needs your action` (default: `submitted`, `under_review`, `approved`, `paymentFailed`, or active permit with `permit_number = ''`), `Payment due` (`paymentState = 'open'`), and `Active` (`permits.status = 'active'`). Also includes `Ending in 30 days` (`permits.status = 'active'` with `period_end` within `30` days) and `All`.
- **Search:** Case-insensitive match on `permits.permit_number`, `permit_applications.application_number` (`YYYY-NNNN`), holder name/email, location label, and vessel name.
- **Default sort:** Permit number or application reference (`COALESCE(NULLIF(permit_number, ''), reference), id`).

| Column / Filter | Authorized DB source | Null / unknown rule | Access & tenancy rule | Filter & sort rule | Schema readiness |
|---|---|---|---|---|---|
| `Permit` | Joined `permits` (`id`, `permit_number`) and `permit_applications` (`id`, `application_number`, `created_at`), plus `permit_types.name` | Backfilled permits (`application_id IS NULL`) still render; `Pending #` when `permit_number = ''` | `WithTenantTx` (`RLS`) on `permits` and `permit_applications`; Admin only | Searchable; default sort by number/reference + `id` tie-break | `Built on staging` ([`applications.sql`](../../../backend/queries/applications.sql), [`granted_permits.sql`](../../../backend/queries/granted_permits.sql)) |
| `Holder` | `users`/`identities` (`display_name`, `email`, `phone`) via `permits.holder_user_id` or `permit_applications.user_id` | Never blank (`personLabel`); links to `/console/users/:id` | `WithTenantTx` (`RLS`); Admin only | Searchable; sortable text | `Built on staging` |
| `Location` | `moorings.label` (`mooring_id`), `inventory_nodes` path label (`inventory_unit_id`), or `mooring_fields.name` (`mooring_field_id`) | `—` when `spatial_mode IN ('none', 'area')` and no target assigned | `WithTenantTx` (`RLS`) | Searchable | `Built on staging` |
| `Vessel` | `vessels` (`name`, `length_ft`) via `vessel_id`, fallback `permit_applications.vessel_name` | `—` when type requires no vessel | `WithTenantTx`; usage-linked | Searchable | `Built on staging` |
| `Term` | `permits.period_start`, `permits.period_end` | `—` before grant; `Open-ended` if active with `period_end IS NULL` | `WithTenantTx` (`RLS`) | Sortable by `period_end`; drives `Ending in 30 days` | `Built on staging` |
| `Stage` (col & filter) | `permits.status` (once granted) else `permit_applications.status`, plus `permit_number = ''` and `permits.conditional` | Exact enum badges; never guess status | `WithTenantTx` (`RLS`); Admin only | Filter by `In review`, `Waitlisted`, `Active`, `Pending #`, `Conditional`, `Expired`, `Revoked`, `Rejected`, `Withdrawn` | `Built on staging` ([`records.ts`](../../../web/src/lib/records.ts)) |
| `Payment` | Aggregated `charges` (`owed`/`paid`/`refunded`/`void`) and `payments.ach_failed_at` matched by `permit_id` or `application_id` | `—` (`unbilled`) when no charges exist; `$0.00` never treated as `—` | `WithTenantTx` (`RLS`); Admin only; exclude raw ledger line items from list payload | Drives `Payment due` view; sortable by balance due | `Built on staging` |
| `Type` (filter) | `permit_types.id`, `permit_types.name` | Never null (`NOT NULL`) | `WithTenantTx` (`RLS`) | Exact filter by `permit_type_id` | `Built on staging` |
| `Season` (filter) | Future `seasons` table (`I37`) | `unknown` (`—`) when unlinked | `WithTenantTx` (`RLS`) | Exact filter by `season_id` once schema lands | `Schema pending (I37)` |
| `Rate class` (col & filter) | Future `rate_classes` assignment (`I38`) | `unknown` (`—`) | `WithTenantTx` (`RLS`) | Exact filter by `rate_class_id` once schema lands | `Schema pending (I38)` |
| Optional: `Applied on`, `Conditions` | `permit_applications.created_at`; `permits.conditional` + `standard_conditions` + `special_conditions` | `—` for `Applied on` on backfilled permits; `None` when no conditions | `WithTenantTx` (`RLS`) | `Applied on` sortable timestamp | `Built on staging` |

#### 4.6 Waitlists (`/console/waitlists` — [`#184`](https://github.com/arelplane/harbormaster/issues/184), [`#203`](https://github.com/arelplane/harbormaster/issues/203))

- **Saved views:** One tab per active queue (`permit_types` where `waitlist_mode <> 'none'`, plus per-field queues once [`#4`](https://github.com/arelplane/harbormaster/issues/4) lands), and `All`.
- **Search:** Case-insensitive match on applicant name, email, phone, vessel name, and application reference.
- **Default sort:** Place in line (`waitlisted_at ASC NULLS LAST, permit_applications.id ASC`).

| Column / Filter | Authorized DB source | Null / unknown rule | Access & tenancy rule | Filter & sort rule | Schema readiness |
|---|---|---|---|---|---|
| `#` (Rank) | Server window `rank() OVER (PARTITION BY permit_type_id ORDER BY waitlisted_at NULLS LAST, id)` over full queue | Computed before search, filters, or paging ([`#184`](https://github.com/arelplane/harbormaster/issues/184)) | `WithTenantTx` (`RLS`); never read `/public/waitlist` in Admin views | Default sort `Place in line`; `All` tab orders by `(permit_type_id, waitlisted_at NULLS LAST, id)` | `Built on staging` ([`waitlist.sql`](../../../backend/queries/waitlist.sql)) |
| `Person` | `identities.display_name` (fallback `email`, `phone`) via `users.id` + `application_number` (`YYYY-NNNN`) | Never blank (`personLabel`); links to `/console/users/:id` | `WithTenantTx` (`RLS`); Admin only | Searchable; sortable name (does not alter lifecycle rank) | `Built on staging` |
| `Waiting since` | `permit_applications.waitlisted_at` | `unknown` (`—`) when null; missing timestamps sort last | `WithTenantTx` (`RLS`) | Sortable timestamp | `Built on staging` |
| `Rate class` (col & filter) | Future `rate_classes` assignment (`I38`) | `unknown` (`—`) | `WithTenantTx` (`RLS`) | Exact filter by `rate_class_id` once schema lands | `Schema pending (I38)` |
| `Vessel` | `vessels` (`name`, `length_ft`) via `vessel_id`, fallback `permit_applications.vessel_name` / `vessel_loa_ft` | `—` when no vessel supplied | `WithTenantTx`; usage-linked | Searchable | `Built on staging` |
| `This season` (`Renewed` filter) | Waitlist seasonal renewal record (`I40`, [`#53`](https://github.com/arelplane/harbormaster/issues/53)) | `unknown` (`—`) until schema lands; never infer from `updated_at` | `WithTenantTx` (`RLS`); Admin only | Filter `Renewed`, `Not renewed`, `Unknown` | `Schema pending (I40, #53)` |
| `Offer` (col & filter) | Active `status = 'offered'` (`offered_mooring_id` label) and latest offer/decline row in `permit_application_events` (`I40`) | `—` when never offered | `WithTenantTx` (`RLS`); Admin only | Filter `Offered`, `Declined (kept place)`, `None` | `Built` for active offer; offer-history projection in [`#184`](https://github.com/arelplane/harbormaster/issues/184) |
| Optional: `Entry number`, `Fee paid` | `permit_applications.application_number`; paid `charges` (`kind = 'waitlist_fee'`) | `—` when no waitlist fee applies; `$0.00` distinct from `—` | `WithTenantTx` (`RLS`); Admin only | `Entry number` searchable | `Built on staging` |

#### 4.7 Mooring fields and areas (`/console/areas` — [`#185`](https://github.com/arelplane/harbormaster/issues/185), [`#204`](https://github.com/arelplane/harbormaster/issues/204))

- **Saved views:** `All`, `Mooring fields`, `Restricted`, `Other` (`harbors` and `permit_types` where `spatial_mode = 'area'`).
- **Modes:** `List` and `Map` (`HarborMap`), sharing identical filter predicates.
- **Search:** Case-insensitive match on area `name`.
- **Default sort:** Area name ascending (`name, id`).

| Column / Filter | Authorized DB source | Null / unknown rule | Access & tenancy rule | Filter & sort rule | Schema readiness |
|---|---|---|---|---|---|
| `Area` | `mooring_fields.name`, `restricted_areas.name`, `harbors.name`, `permit_types.name`; parent `harbors.name` via `ST_Intersects` | `Unnamed area` fallback only if empty; opens `/console/harbor` editor | `WithTenantTx` (`RLS`); Admin only; never exposes private holder details to public callers | Searchable; default sort `name, id` | `Built on staging` ([`spatial.sql`](../../../backend/queries/spatial.sql)) |
| `Kind` (col & filter) | Source table tag (`mooring_fields` -> `Mooring field`, `restricted_areas` -> `Restricted`, `permit_types` -> `Permit area`, `harbors` -> `Harbor`) | Never null (`I41`) | `WithTenantTx` (`RLS`) | Exact filter by area kind | `Built on staging` (`I41`) |
| `Moorings` | Spatial count of `moorings.geom` inside `mooring_fields.geom` (`ST_Covers`), grouped by `status` (`assigned`, `available`) | `—` for `Restricted` and non-field areas; `0` stays `0` for empty fields | `WithTenantTx` (`RLS`); Admin only | Sortable numeric total | `Built on staging` |
| `Waiting` | Per-field waitlist count from [`#4`](https://github.com/arelplane/harbormaster/issues/4) (`I41`) | `—` for restricted/non-field areas and until [`#4`](https://github.com/arelplane/harbormaster/issues/4) ships; never reuse permit-wide totals | `WithTenantTx` (`RLS`); Admin only | Sortable numeric once [`#4`](https://github.com/arelplane/harbormaster/issues/4) lands | `Schema pending` ([`#4`](https://github.com/arelplane/harbormaster/issues/4), `I41`) |
| `Rules` (col & filter) | Structured area-rule definition (`I41`, [`#164`](https://github.com/arelplane/harbormaster/issues/164)) | `unknown` (`—`) until schema lands; never parse free text | `WithTenantTx` (`RLS`) | Filter by rule flag once schema lands | `Schema pending` (`I41`) |
| Optional: `Depth range`, `Notices` | Survey MLLW min/max over area `geom`; `Notices` unbuilt (`I42`) | `unknown` (`—`) when no survey covers area or notices unbuilt | `WithTenantTx` (`RLS`); Admin only | Display only | `Depth range` [`#185`](https://github.com/arelplane/harbormaster/issues/185); `Notices` `Schema pending` |

---

### 5. Bulk actions contract

All bulk actions run inside `WithTenantTx` under path tenancy (`tenancy.FromContext`) and verify permissions before resolving or mutating any record. Clients pass only selected record IDs (or active filter parameters for `Export CSV`). Foreign IDs never leak existence across municipalities.

| Action | Indexes | Eligibility & resolution (server) | Review gate & UX rule | Mutability, atomicity & retry rule | Linked issues |
|---|---|---|---|---|---|
| `Export` / `Export CSV` | All 7 | `POST` JSON body (`ids` when selected, else active filter query). Enforces Admin role and streams UTF-8 BOM CSV with RFC 4180 quoting. Prefixes formula triggers (`=`, `+`, `-`, `@`, `\t`, `\r`) and exports visible allowlisted UI columns only. | Opens column options dialog prefilled with visible table columns; confirms before download. | Read-only. Streamed response; safe to retry; never logs PII on error. | [`#216`](https://github.com/arelplane/harbormaster/issues/216), [`#248`](https://github.com/arelplane/harbormaster/issues/248), [`#233`](https://github.com/arelplane/harbormaster/issues/233)–[`#238`](https://github.com/arelplane/harbormaster/issues/238), [`#254`](https://github.com/arelplane/harbormaster/issues/254) |
| `Message` / `Message owners` / `Message holders` / `Message holders in these areas` | All 7 | Resolves selected IDs to unique town `users` and `identities` (`Customer` and `Admin` records; spatial intersection for areas without moorings; unclaimed people with email). Excludes unknown holders, blocked targets, or missing contacts. Organization and related contacts wait on [`#168`](https://github.com/arelplane/harbormaster/issues/168) (`Schema pending`). | Navigates to `/<slug>/console/messages/new` with prefilled resolved recipients and exclusions; requires staff confirmation before calling `SendBroadcast`. | Atomic broadcast creation (`broadcasts` + `broadcast_recipients` + `broadcast_deliveries`). Cancel keeps row selection; failure keeps draft for retry. | [`#179`](https://github.com/arelplane/harbormaster/issues/179), [`#215`](https://github.com/arelplane/harbormaster/issues/215), [`#168`](https://github.com/arelplane/harbormaster/issues/168) |
| `I29`: `Send invoices` | `People`, `Permits and licenses` | Preview resolves selected people (all open unpaid invoices) or selected permits (open unpaid invoices linked to those permits, deduplicated when shared). Excludes voided, paid/zero-balance, missing-email, and recently emailed invoices (`skipSentWithinDays`, overridable). | **Mandatory two-step review:** opens dedicated review route with preview counts and exclusions. Changing selection invalidates preview. Sends zero emails until staff confirm. | Send rechecks state inside `WithTenantTx`, calls `SendInvoice` per invoice, and reports `sent`, `skipped`, and `failed` counts. Safe per-item retry. | [`#218`](https://github.com/arelplane/harbormaster/issues/218), [`#239`](https://github.com/arelplane/harbormaster/issues/239) |
| `I33`: `Log inspections` | `Moorings` | Validates role per mooring (`Admin` or assigned `Mooring Servicer` [`#44`](https://github.com/arelplane/harbormaster/issues/44)) and excludes `removed` moorings. Checks `inspected_at`, `inspector_name`, `result` (`pass`, `needs_work`, or `fail`), and `report_document_id` access. | **Mandatory two-step review:** opens bulk form with shared top defaults and editable per-mooring review table. Cancel writes nothing. | Saves valid rows per mooring inside `WithTenantTx` with `admin_audit_log` and `activity_feed`. Returns per-mooring errors for failed rows and preserves inputs for safe retry. | [`#249`](https://github.com/arelplane/harbormaster/issues/249), [`#255`](https://github.com/arelplane/harbormaster/issues/255) |
| `Ask for insurance` | `Vessels` | Resolves selected vessels via `tenant_vessel_usage`, excludes unknown-owner vessels, removed vessels, exempt vessel types (`insurance_required`), and owners without a contact channel. | Opens scoped message review with eligible recipients and exclusions before sending. | Atomic broadcast send after staff confirm; cancel preserves selection. | [`#477`](https://github.com/arelplane/harbormaster/issues/477) |
| `Ask to renew` | `Waitlists` | Waits on `I40` / [`#53`](https://github.com/arelplane/harbormaster/issues/53) renewal schema. Resolves active `waitlisted`/`offered` entries not yet renewed for the target season and excludes missing contacts. | Opens scoped message review with eligible recipients and exclusions before sending. | Atomic broadcast send after staff confirm; cancel preserves selection. | [`#478`](https://github.com/arelplane/harbormaster/issues/478) |
