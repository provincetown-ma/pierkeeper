# Inventory Import, Codes and Map Picking — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Towns load their inventory from a spreadsheet, units carry the town's code, the "Add units" form builds irregular racks in one go, and residents pick inventory from the harbor map.

**Architecture:** One migration adds `inventory_nodes.code`. The inventory service gains multi-row bulk with codes and one transactional import endpoint. The web parses the CSV in the browser (pure `importParse.ts`) and sends only place columns. The harbor map draws unit dots and makes group markers clickable, opening the existing apply side box.

**Spec:** `docs/superpowers/specs/2026-10-01-inventory-import-design.md` (read it first — every rule there applies). Background: CLAUDE.md "Inventory (built …)" section.

**Tech/commands/rules:** as in `docs/superpowers/plans/2026-10-01-inventory-slice1.md` header: OpenAPI first + `make generate` (PATH=$(go env GOPATH)/bin:$PATH); SQL in `backend/queries` + sqlc; ErrorResponse{message, field}; admin_audit_log; integration tests (MSW+RTL); Simplified Technical English; tests on this Mac use `HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable'` (run the full backend suite with `-p 2` to spare the nearly full disk). Do not push.

---

### Task 1: Unit codes + multi-row "Add units" (backend)

**Files:** `backend/migrations/0080_inventory_codes.{up,down}.sql`, `backend/sqlc.yaml` (add 0080), `backend/internal/db/migrate_inventory_codes_test.go`, `backend/queries/inventory.sql`, `backend/internal/inventory/{mutate.go,service.go,tree.go}`, `backend/queries/granted_permits.sql` (+ any other unit-label SQL), `openapi/openapi.yaml`, `backend/internal/api/inventory_handlers.go`, tests in `internal/inventory` and `internal/api/inventory_e2e_test.go`.

- [ ] Migration 0080 per spec §1 (column + partial unique index `inventory_nodes_tenant_code_key`), up/down test (index exists; duplicate non-empty code refused; empty codes allowed many times; down drops).
- [ ] `code` on create, update (PATCH), duplicate (copies get EMPTY codes — codes are unique), and the read (`InventoryNode.code`, admin + public).
- [ ] Validation: trim; ≤ 50; units only (group → 400 `field: code`); duplicate → 409 `field: code` "Code 097 is already used by Ryder St. › 097." (map the unique violation by constraint name; also pre-check to name the holder node).
- [ ] Bulk gains `rows: [{prefix, start, count, codeStart?, traits?}]` (one tx, ≤ 500 total; the old single-row body still works). `codeStart` keeps width: "0097"+1 → "0098", "240"+1 → "241"; a non-numeric codeStart → 400 `field: codeStart`. Any collision → 409 naming the code; nothing written.
- [ ] Unit labels: the path label (granted_permits lateral label, `PathLabel`-style SQL, the public read's names) uses the unit's code for the unit segment when it is not empty: "Kayak racks › Ryder St. › 097". Keep `name` as is.
- [ ] Tests: service tests for code rules, multi-row bulk with codes + traits, width-keeping; e2e: PATCH code, 409 duplicate, bulk rows; the permit `spotLabel` shows the code.
- [ ] Full backend suite + web build (OpenAPI changed). Commit.

### Task 2: Import endpoint (backend)

**Files:** `openapi/openapi.yaml` (`POST /admin/inventory/import`, schemas `InventoryImportRequest`, `InventoryImportUnit`, `InventoryImportResult`, `InventoryImportRowError`), `backend/internal/inventory/import.go` (+ `import_test.go`), `backend/queries/inventory.sql` (find unit by code, find group by name under root, etc.), `backend/internal/api/inventory_handlers.go`, `backend/internal/api/inventory_import_e2e_test.go`.

- [ ] Implement spec §2 "Server" exactly: rootId xor rootName; trait-def merge (add missing keys; existing key keeps its type else 400 `field: traitDefs`; new select options appended); group find-or-create by trimmed name; unit find-by-code in tenant → create (name = code) / update (merge traits, point, move group) / error when under another root; ≤ 5000 units; duplicate codes in the request → row errors; points through the existing geometry check (as GeoJSON Point); all-or-nothing; 400 body = ErrorResponse + `rowErrors` (≤ 100: index, code, field, message); success `{rootId, created, updated, groupsCreated}`; audit `inventory.import` with counts; locks as the other structural mutations (root lock; root-order advisory lock when creating a root).
- [ ] e2e per spec "Tests" (made-up data only; build it in the test).
- [ ] Full backend suite + web build. Commit.

### Task 3: Import parsing (web, pure)

**Files:** `web/src/inventory/importParse.ts`, `importParse.test.ts`, `web/src/inventory/__fixtures__/places.csv`. Add a CSV parser dependency (`papaparse` + `@types/papaparse`) to `web/package.json` (pnpm).

- [ ] Fixture per spec "Tests" (invented values; a "Table 1" title row; the Provincetown column header; kayak rows like `001 - Harbor Rd Top` with Location, Type `Kayak Rack`; a typo location used once; a `Test` row; dock rows `N. Floating 3` with GPS `N 42 3.087 , W 70 10.996`; one decimal GPS `42.04354, -70 .19080`; person columns with fake values like `Fake, Person`, `fake@example.invalid`).
- [ ] Functions (each unit-tested): `parseCsv(text)`, `detectHeaderRow(rows)`, `distinctValues(rows, col)`, `extractCode(cell, leadingCode)`, `groupFromCode(code)`, `matchChoice(cell, choices)` (longest, case-insensitive, word boundaries), `parseGps(cell)` → `[lng, lat] | null`, `buildImport(rows, mapping)` → `{request, preview: {groups:[{name,count}], skipped:[], unmatched:[], badGps:[], duplicateCodes:[], singletonGroups:[]}}`. The request contains ONLY code, group, traits, point.
- [ ] Tests incl. a check that no fake person value appears anywhere in `JSON.stringify(request)`. Commit.

### Task 4: Import wizard + Add units rows + code display (web)

**Files:** `web/src/pages/AdminInventoryImport.tsx` (+ split step components under `web/src/inventory/import/` if large), `AdminInventoryImport.test.tsx`, `web/src/inventory/InventoryNodeActions.tsx` (Add units rows), `web/src/inventory/tree.ts` (`unitTitle(node, nodes)`), `BrowserList.tsx`, `InventoryTreeList.tsx`, `InventoryNodePanel.tsx` (code field, editable for units), `App.tsx` route `/admin/inventory/import`, an "Import places" button on `AdminInventory.tsx`, `backend/internal/webui/embed.go` routeTable ("Import places") + test.

- [ ] Wizard per spec §2 steps 1–5 (file input; header-row picker; filter select with distinct values; mapping form: inventory root select or new name, code column + leading-code toggle, group source, trait rows with "column" or "find one of these choices in column X", GPS column; preview with counts + warnings; Import button disabled while duplicates exist; result with link). Server rowErrors shown in a list.
- [ ] `usePageTitle("Import places")`.
- [ ] Add units: rows UI (prefix, count, code start pre-filled from the highest numeric code in the tree, trait selects), "+ Add another row", sends `rows`.
- [ ] Code display: `unitTitle` = code when set, else name; used in BrowserList, the tree list, the panel heading, `/available`, apply's "Chosen" line. Panel: a Code input for units (SaveButton, 409 shown inline).
- [ ] Tests: the wizard on the fixture (the POST body has no fake person values; preview shows group counts, the typo warning, the skipped Test row); Add units two rows → POST `rows`; code edit + 409.
- [ ] Web test + build; webui test. Commit.

### Task 5: Pick inventory on the harbor map (web)

**Files:** `web/src/pages/Harbor.tsx`, `web/src/map/MapView.tsx`, `web/src/inventory/mapLayer.ts` (+ tests), `web/src/permitform/{ApplyQuickForm,usePermitChoice}.tsx/ts` if needed, `web/src/pages/Harbor.test.tsx`.

- [ ] `mapLayer.ts`: also build unit-dot features (units with their own Point geom: id, code, status, permitTypeIds) — pure + tested; group markers carry their node id + the permit types that sell them.
- [ ] MapView: layer `inventory-units-pt` (green open / gray taken, `minzoom 16`) + a code label (`minzoom 17`); group markers hidden from zoom 16 when ALL their units have points; click handlers call new props `onInventoryGroupClick(nodeId, permitTypeIds)` / `onInventoryUnitClick(unitId, permitTypeIds, status)` (handlers through refs; the map is created once).
- [ ] Harbor.tsx: group click → open the side box (apply) with that permit type (if several, show permit chips first) and the browser at that group; unit click (open) → the same with `initialUnitId`; unit click (taken) → a small popup "097 · Taken". Reuse the existing side box + `ApplyQuickForm`; extend `usePermitChoice` with a way to set type + unit after mount if needed (`choose(typeId, unitId?)`). Group focus: InventoryBrowser gains an optional `initialLevelId`.
- [ ] Tests with the map mocked: invoking the group-click prop opens the box at that group; unit-click opens the form with that unit chosen; a taken unit shows the Taken note; two permit types → chips first.
- [ ] Web test + build. Commit.

### Task 6: Docs, gate, push, load Provincetown (controller)

- [ ] CLAUDE.md: extend the "Inventory (built …)" section: codes, multi-row Add units, the import (endpoint + wizard + parsing rules + privacy rule), map picking; architecture/route lists.
- [ ] Full backend (`-p 2`) + web test + build. Push `staging`.
- [ ] After the deploy is live on staging: extract ONLY Property/Location/Type/GPS for Type = Kayak Rack from the user's sheet (locally, never committed), and import it into the Provincetown tenant on staging through the import endpoint (root "Kayak racks", group = Location, Level trait by longest match of Top / Middle Upper / Middle Lower / Middle / Bottom in Property). Verify the counts (240 spots, 11–12 groups) in the admin tree and on `/available`.
