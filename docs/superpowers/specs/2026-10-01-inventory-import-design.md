# Inventory import, unit codes and map picking (design)

Date: 2026-10-01. Status: approved. Builds on `2026-10-01-inventory-design.md` (slice 1, built).

## Why

A town already keeps its inventory in a spreadsheet. Provincetown's "Property" export lists
240 kayak-rack spots (codes 001–240, 11 locations, levels Top / Middle Upper / Middle Lower /
Bottom, 2–9 spots per level), floating-dock slips (`N. Floating 1–15`, `S. Floating 1–27`),
fixed-pier berths, excursion float spaces, a dinghy area (`Grace Hall Spot 1–16`), a trailer
lot (`Jerome Smith Lot Space 600–616`), aquaculture spaces and moorings. Building that by hand
in the slice-1 builder takes hundreds of actions. And a customer looking at the harbor map
cannot pick a rack spot or a slip there, as they can a mooring.

## Decisions

1. **Places only.** The import never reads or sends person data (names, emails, phones,
   vessels, balances). Permits are seasonal, so every place is open in January; holders
   appear as people buy.
2. **Every unit may carry a town code** — its identity on the sticker and in the office.
3. **Import is the main creation tool**; the "Add units" form grows codes, traits and
   several rows at once for later additions.
4. **The harbor map is a picker** for inventory, like moorings: group markers with open
   counts and units with their own GPS are clickable, and picking fills the map's apply box.
5. **"Buy" stays "apply" here.** Instant purchase is the next project (inventory slice 3).
6. **Moorings are out of scope** (their own model; a mooring import is a separate task).
7. **No real data in the repository.** Tests use a made-up CSV with the same columns and
   quirks.

## 1. Unit codes

- Migration 0080: `inventory_nodes.code text NOT NULL DEFAULT ''` and a partial unique
  index `inventory_nodes_tenant_code_key ON (tenant_id, code) WHERE code <> ''`. Down drops
  both.
- A code is trimmed, at most 50 characters. It is allowed on units only (a group's code
  stays empty; a non-empty group code → 400 `field: code`). A duplicate → 409
  `field: code` "Code 097 is already used by Ryder St. › 097."
- Create / bulk / update accept `code`; PATCH can change it. `InventoryNode` carries `code`.
- Display: wherever a unit is named, show the code first when it has one:
  "097 · Ryder St. · Bottom" (the web helper `unitTitle`), and the permit `spotLabel` /
  path label uses the code for the unit segment when present.

## 2. Spreadsheet import

### Web wizard (`/admin/inventory/import`, "Import places")

All parsing happens in the browser. Only the mapped place columns are sent.

1. **Upload** a CSV. Parse with a real CSV parser (quoted fields, embedded commas,
   CRLF). The sheet may have a title row before the header (Provincetown's first line is
   "Table 1", the second "Property,,,…"): the header is the first row whose cells are mostly
   non-empty and unique; the admin can pick another header row.
2. **Choose rows**: an optional filter "column = value" (e.g. Type = Kayak Rack, with the
   distinct values offered). Rows with an empty code or a code of `test` (any case) are
   skipped and listed.
3. **Map columns**
   - **Inventory**: an existing root, or a new root by name ("Kayak racks").
   - **Code** ← a column. Option "take the leading code before ' - '" (on by default when
     most cells match `^\S+\s+-\s+`): "001 - Washington Ave Top" → "001".
   - **Group** ← a column, or "the code without its trailing number"
     (`N. Floating 3` → `N. Floating`; `Jerome Smith Lot Space 605` →
     `Jerome Smith Lot Space`; whitespace collapsed). Empty → units go straight under the
     root. One group level only in this version.
   - **Traits** (zero or more): name, type (select/text/number/boolean), and a source:
     a column, or **"find one of these choices in column X"** — the admin lists the choices
     (Top, Middle Upper, Middle Lower, Middle, Bottom) and the importer takes the LONGEST
     choice found in the cell (case-insensitive, word boundaries), so "Middle Upper" wins
     over "Middle". No match → the trait is left empty and the row is flagged.
   - **Location** ← an optional GPS column. Parsed formats: degrees-and-decimal-minutes
     `N 42 3.087 , W 70 10.996`; decimal degrees `42.04354, -70.19080` (also with a stray
     space, e.g. `-70 .19080`). Unparseable → no point, row flagged.
4. **Preview**: the tree (root → groups with unit counts), the trait values found, and the
   problems: skipped rows, rows without a trait match, unparseable GPS, duplicate codes in
   the file (blocking), codes that already exist (shown as "will update"). Group names that
   occur only once are flagged as possible typos ("Middle - Upper: 4 spots").
5. **Import** → `POST /admin/inventory/import`; then show the result counts and link to the
   tree.

Pure parsing lives in `web/src/inventory/importParse.ts` (unit-tested): header detection,
code extraction, group derivation, longest-match trait, GPS parsing, building the request.

### Server (`POST /admin/inventory/import`, admin)

Request:
```
{ rootId?: uuid, rootName?: string,           // exactly one
  traitDefs: [{key,label,fieldType,options}], // merged into the root's schema (added if missing; an existing key must keep its type)
  units: [{ code, group?: string, traits?: object, point?: [lng,lat] }] }  // ≤ 5000
```
One `WithTenantTx`, under the root lock (`LockInventoryRoot`, and the root-order advisory
lock when it creates a root):
- create the root if `rootName`; merge trait defs (a type change on an existing key → 400
  `field: traitDefs`); new select options are appended to existing select defs;
- find-or-create each group by name under the root (exact, trimmed match; new groups get
  the next positions);
- for each unit: find by `code` in the tenant. Not found → create under its group with the
  next position, name = code. Found under the same root → update traits (merge, non-empty
  values win) and point (when given), and move it to the named group if it differs. Found
  under a DIFFERENT root → row error.
- traits validated against the merged schema; points through the existing `CheckGeoJSON`
  path (Point).
- Any row error → nothing is written; the response is 400 with `rowErrors: [{index, code,
  field, message}]` (at most 100) plus an `ErrorResponse` message.
- Success → `{rootId, created, updated, groupsCreated}`; one `admin_audit_log` row
  `inventory.import` with the counts.
Duplicate codes inside the request → 400 (row errors).

## 3. "Add units", improved

The admin "Add units" form becomes rows: each row has a prefix (name), a count, an
optional **code start** (pre-filled with "next after the highest numeric code in this
tree", width kept: 240 → 241, `0097` → `0098`) and the root's traits as selects. The bulk
endpoint gains `rows: [{prefix, start, count, codeStart?, traits?}]` and writes all rows in
one transaction (max 500 units total), so a submit is one request. The single-row body stays valid. Codes are `codeStart + i`, keeping
leading zeros; a collision → 409 `field: code` naming the code.

## 4. Picking on the harbor map

- **Data.** `GET /inventory/available` already returns every node with `markerPoint`,
  counts and unit status. A unit's own point is its `geom` (Point) — present when imported
  with GPS or drawn.
- **Group markers** (the "Available" layer): clicking one opens the harbor map's side box
  with that group's units in the `InventoryBrowser` (apply mode), the permit type chosen,
  and the group as the current level.
- **Unit dots**: units that have their own point render as dots (layer
  `inventory-units-pt`), green when open, gray when taken, label = code at high zoom
  (`minzoom 16`). Clicking an open one picks it: the side box opens the apply form for that
  type with the unit chosen. A taken one shows "097 · Taken" in a popup.
- **Zoom.** Group markers show below zoom 16; unit dots from zoom 16 (a group whose units
  have no points keeps its marker at every zoom).
- **The apply box** is the existing `ApplyQuickForm` (compact) in `Harbor.tsx`, with the
  inventory type preselected and `initialUnitId` set; the picked unit can be changed in the
  browser inside the box. When more than one permit type sells the clicked group/unit, the
  box first asks which permit (chips).
- **Privacy**: codes, levels, open/taken only; never a holder.
- MapLibre drawing is the jsdom carve-out; the click → side box → form flow is tested with
  the map mocked (as `Harbor.test.tsx` does for moorings).

## Tests

- Migration 0080 up/down + unique-code index.
- Server e2e `inventory_import_e2e_test.go`: import a made-up kayak sheet (2 locations, 4
  levels, 20 units, codes `001`…) → tree, codes, traits, points; re-import with a changed
  level and a moved unit → updates, no duplicates; a code owned by another root → 400 row
  error and nothing written; duplicate codes in the request → 400; trait type clash → 400;
  > 5000 units → 400; non-admin 403; audit row. Multi-row bulk with codes; code collision 409.
- Web unit tests: `importParse.ts` (header row detection with a title row, code
  extraction, group-from-code, longest-match trait, both GPS formats incl. `-70 .19080`,
  skipped Test rows).
- Web integration: the import wizard on a fixture CSV (filter Type, map columns, preview
  counts + warnings, POST body has no person columns); Add units with two rows; the harbor
  map: clicking a group marker opens the side box at that group, clicking a unit dot opens
  the form with the unit chosen (map mocked).
- Fixture: `web/src/inventory/__fixtures__/places.csv` — invented codes/locations, the
  Provincetown column layout, a title row, a "Test" row, a typo location, GPS in both
  formats, and person columns filled with obviously fake values (to prove they are never
  sent).

## Loading Provincetown (after the build)

The real Provincetown sheet is loaded into STAGING only, through the wizard (or the same
import endpoint), with Type = Kayak Rack. Only the place columns (Property, Location, Type,
GPS) are used; the file itself is never committed.
