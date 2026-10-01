# Inventory — places a permit can sell (design)

Date: 2026-10-01. Status: approved. Builds slice 1. Records the decisions for slices 2–4.

## The problem

A town sells permits for physical places: slots on kayak racks along a beach, spaces in
several parking lots, slips on docks. A resident wants a place near home, and sometimes a
particular kind of place (a slot near the ground, a covered space, a slip that fits a 30 ft
boat). Today a permit type in `spots` mode has a flat list of labeled points. It has no
groups, no traits, and no public view of what is open.

**A defect in the current model.** Saving a permit type with spots deletes every spot and
inserts them again (`internal/permits/service.go`, `DeletePermitSpots`). The foreign key
`permits.permit_spot_id` is `ON DELETE SET NULL`, so each save unlinks every holder from
their spot, and the spot then reads as free. Slice 1 fixes this.

## Decisions (all slices)

1. **A tree of any depth.** Town Beach → Rack 3 → Bottom row → Slot 7. A node is a group or
   a unit. Only a unit holds a permit.
2. **Typed traits on units**, defined once per root (for example "Level: ground / middle /
   top", "Max boat length (ft)").
3. **Inventory stands on its own.** A permit type links to one or more nodes and sells every
   active unit under them. Two types may share units (resident and non-resident parking).
   A unit holds at most one active permit, whichever type sold it.
4. **Ranked choices (slice 2).** An application carries an ordered list. Each choice is an
   exact unit, or a node plus optional trait filters.
5. **First come, first served (slice 2).** When a unit opens, the offer goes to the person
   who joined the waitlist first among everyone whose choices match that unit. Rank decides
   only which unit a person gets when several match at once.
6. **Upgrade requests (slice 2).** A person who accepts a lower choice may stay in line for
   their higher choices. When they move, their old unit is released.
7. **Instant purchase (slice 3), per permit type.** A type is either "Sell instantly" or
   "Harbormaster reviews first". For an instant type, a person who finds a free unit pays
   and owns the permit at once. The permit starts with an empty number ("Permit # pending").
   The harbormaster fills in the number when they hand over the sticker (the existing
   assign-number flow). An instant type needs online payment, so it falls back to review
   when the town cannot take online payments. A $0 type grants at once. The checkout hold
   lasts 30 minutes. There is no cart.
8. **Moorings stay in their own model (slice 4)**, but a mooring application also takes
   ranked choices: an exact mooring, a mooring field, or any open mooring. Placing a new
   mooring at a point is unchanged.
9. **For review types (slice 2)**, the best free choice is held at submit, the same way a
   mooring shows "applied for" today. A reject or withdraw releases it.

## Slices

1. **Inventory + browse** (this spec, in full).
2. Ranked choices, holds, waitlist matching, upgrade requests.
3. Instant purchase (folds in the instant-purchase part of finance slice 3b).
4. Ranked choices for moorings.

---

## Slice 1 — Inventory + browse

### Data model (one migration, reversible)

**`inventory_nodes`** — tenant-scoped, RLS `ENABLE` + `FORCE`, `tenant_isolation` policy.

| column | type | notes |
|---|---|---|
| `id` | uuid PK | |
| `tenant_id` | uuid NOT NULL → tenants | |
| `parent_id` | uuid NULL → inventory_nodes ON DELETE RESTRICT | null = a root |
| `root_id` | uuid NOT NULL | the root of this node's tree (itself for a root) |
| `path` | uuid[] NOT NULL | ancestors from the root, then itself; GIN index |
| `kind` | text CHECK (`group`, `unit`) | a root is always a group |
| `name` | text NOT NULL | |
| `position` | int NOT NULL DEFAULT 0 | order among siblings |
| `active` | bool NOT NULL DEFAULT true | retired = false |
| `geom` | geometry(Geometry,4326) NULL | a point or a polygon; GiST index |
| `traits` | jsonb NOT NULL DEFAULT '{}' | trait values, keyed by trait key; units only |
| `created_at` | timestamptz | |

A unit has no children (the service checks it; a group may be empty).

**`inventory_trait_defs`** — RLS. `id, tenant_id, root_id → inventory_nodes ON DELETE
CASCADE, key, label, field_type (text|number|select|boolean), options jsonb, position`,
`UNIQUE(root_id, key)`. Unit traits are validated with `internal/fields`
(`ValidateFieldValues`; no trait is required).

**`permit_type_inventory`** — RLS. `(tenant_id, permit_type_id → permit_types ON DELETE
CASCADE, node_id → inventory_nodes ON DELETE RESTRICT)`, PK `(permit_type_id, node_id)`.

**One active permit per unit:** a partial unique index
`permits_active_unit_key ON permits(inventory_unit_id) WHERE status = 'active'`.

**`spatial_mode`:** `spots` is replaced by `inventory`. `capacity_mode = 'inventory'` now
means "one per active unit under the linked nodes".

**Migrating today's spots** (in the same migration):
- For each permit type with `spatial_mode = 'spots'`: insert a root group named after the
  type (`geom` NULL), then one unit per `permit_spots` row under it, **with the same id**,
  `name = label` (blank → "Spot N"), `geom` = the spot point, `position` by `created_at`.
  Link the type to the root. Set `spatial_mode = 'inventory'`.
- Rename `permits.permit_spot_id` and `permit_applications.permit_spot_id` to
  `inventory_unit_id`; move their foreign keys to `inventory_nodes(id) ON DELETE SET NULL`.
- Pre-check: if two active permits share a spot, the migration fails with a clear message
  (the unique index would fail anyway).
- Drop `permit_spots`.
- Down: recreate `permit_spots` from the units of the types' linked trees (same ids, point
  geometry required — a unit with no point or a polygon gets its root's centroid or
  `POINT(0 0)`), rename the columns back, restore `spots`, drop the new tables. The down
  migration refuses if any unit sits under more than one linked type, because `permit_spots`
  cannot express it. It sets `inventory_unit_id` to NULL on any permit or application whose
  unit is not under a linked tree before it restores the foreign key.
- The migration rewrites `permit_types_spatial_mode_check` (`spots` → `inventory`).
  `PermitLocation.kind` keeps its value `spot`.

### Server (`internal/inventory`)

`Service{store}`, every method in `WithTenantTx`.

- `ListRoots`, `GetTree(rootID, forAdmin)`, `CreateRoot`, `SaveTraitDefs(rootID, defs)`
  (removing a key still present on any unit → 409 naming the trait),
  `CreateNode`, `BulkCreateUnits(parentID, prefix, start, count, traits)` (max 500),
  `Duplicate(nodeID, newName)` (copies the subtree, new ids, no permits), `UpdateNode`
  (name, position, geom, traits, active, parentId → move), `DeleteNode`.
- **Move:** the new parent must be a group in the same tenant, not the node itself or a
  descendant. The subtree's `path` and `root_id` are rewritten in one statement. A move to a
  different root re-validates the subtree's traits against the new root's schema; any
  failure refuses the move (400).
- **Delete:** only when no unit in the subtree is referenced by any permit or application
  (any status), and no permit type links to a node in it. Else 409: "Retire it instead."
- **Retire** (`active=false` on a group retires its subtree). Allowed with an active permit;
  the permit stays valid.
- **Unlink** (a permit-type update drops a node). Allowed with active permits under it. Those
  permits stand and stop counting toward that type's capacity; renewal still extends them (a
  renewal keeps its unit). The builder warns with the count first.
- Every place that names `spots` today changes to `inventory`: the `spatialSpots` constant
  (applications/service.go), the checks in permits/service.go, the capacity and `case
  "spots"` in permit_handlers.go, and the expiration sweep's branch.
- **Availability** — one query: the active units under a set of linked node ids
  (`path && $nodes`), LEFT JOIN active permits, rolled up per ancestor via `unnest(path)`.
  `computeCapacity` (`internal/permits`) uses the same count for `capacity_mode='inventory'`.
- **Race:** a unique violation on `permits_active_unit_key` maps to
  `ErrUnitTaken` → 409 "That spot was just taken. Choose another." (`field:
  inventoryUnitId`) on apply, grant and issue.
- `NextAvailableUnit(permitTypeID)` replaces `NextAvailableSpot` (lowest path order,
  active, not taken, under the linked nodes).
- `SpotHasActivePermit` → `UnitHasActivePermit`; a submit/grant also checks the unit is
  active and under one of the type's linked nodes (else 400 `field: inventoryUnitId`).
- Admin mutations write `admin_audit_log` (`inventory.root.create`, `inventory.node.*`,
  `inventory.traits.save`).

### API (OpenAPI first)

Admin (`RequireAdmin`):
- `GET /admin/inventory` → `[InventoryRoot]` (`id, name, openCount, totalCount`).
- `POST /admin/inventory {name}` → `InventoryRoot`.
- `GET /admin/inventory/{rootId}` → `InventoryTree` (`root, traitDefs, nodes[]` flat with
  `parentId`; each node `openCount/totalCount`, unit `status`, admin-only `holder {permitId,
  permitNumber, name, periodEnd}`, `linkedPermitTypes`).
- `PUT /admin/inventory/{rootId}/traits {traitDefs}` → `InventoryTree`.
- `POST /admin/inventory/nodes {parentId, kind, name, geom?, traits?}` → `InventoryNode`.
- `POST /admin/inventory/nodes/bulk {parentId, prefix, start, count, traits?}` → `[InventoryNode]`.
- `POST /admin/inventory/nodes/{id}/duplicate {name}` → `InventoryNode`.
- `PATCH /admin/inventory/nodes/{id} {name?, position?, geom?, traits?, active?, parentId?}`
  → `InventoryNode`. An explicit `clearGeom: true` clears the shape (oapi-codegen cannot tell
  an explicit null from a missing field).
- `DELETE /admin/inventory/nodes/{id}` → 204 / 409.
- `PermitType` / `PermitTypeInput`: `spots` removed; `inventoryNodeIds: [uuid]` added. An
  `inventory` type with none → 400. `spatialMode` enum: `spots` → `inventory`.

Public (`RequireTenant`, auth optional, apex → 404):
- `GET /inventory/available?permitTypeId=` → `[AvailableInventory]`, one per active
  permit type with `spatial_mode='inventory'`: `permitTypeId, permitTypeName, slug,
  traitDefs, nodes[]`. `traitDefs` lists each root's defs with their `rootId` (no merging;
  the filter row offers the defs of the root the person is browsing, and at the type level
  only the keys that every linked root defines with the same type) (the linked subtrees, active only, with counts;
  units carry `status open|taken`, traits, geom). **Never a holder.**
- `ApplyPermitType`: `spots` removed; `inventory` (the same node list) added.
- `ApplyRequest.permitSpotId` → `inventoryUnitId`; `IssueRequest` likewise.
- `Permit`/`PermitView`: `spotLabel` keeps its name but now reads the unit's path names
  ("Town Beach › Rack 3 › Slot 7").

### Web

- **`web/src/inventory/InventoryBrowser.tsx`** — drill-down list + map (`PlacePicker`,
  extended to draw polygons and count markers). Props: `nodes`, `traitDefs`, `mode`
  (`public | apply | admin`), `selectedUnitId`, `onSelectUnit`. Breadcrumb navigation,
  per-level open counts, a trait filter row that narrows counts and units. Pure helpers in
  `web/src/inventory/tree.ts` (build tree, roll up counts under a filter, path label).
- **`/available`** ("What's available", resident bar: Map · Available · Apply · My permits).
  Permit-type chips, the browser, and "Apply for this" → `/apply/{slug}?unit={id}`.
- **Apply** (`PermitChoice` / `usePermitChoice`): an `inventory` type renders the browser;
  `?unit=` preselects.
- **Issue a permit**: the browser in `admin` mode.
- **Harbor map**: an "Available" layer toggle with one marker per top-level group showing
  its open count (from `/inventory/available`). A group with no shape is placed at the
  centroid of its descendants' shapes (computed server-side as `markerPoint` on each node);
  a group with no shaped descendant gets no marker.
- **`/admin/inventory`** ("Inventory", Setup) and **`/admin/inventory/:rootId`**: the tree
  (expand/collapse; Add group, Add units, Duplicate, Move to…, Retire/Restore, Delete), a
  detail panel (name, traits via `DynamicField`, map shape via `useMapEditor`, `SaveButton`),
  a holder link for a taken unit, and a Traits tab. Retiring a held unit warns first.
- **Permit-type builder**: an `inventory` type shows a checkbox tree "Sells from".
  `PermitMapEditor` loses its spots mode.
- `usePageTitle` on every page; `internal/webui` `routeTable` entries; `navLinks.ts` entries.

### Tests

- Migration up/down: spot ids and permit links survive; RLS on the three tables; down
  restores `permit_spots`.
- Unit: move path rewrite, roll-up counts, trait validation, web `tree.ts`.
- e2e `inventory_e2e_test.go`: build a beach with two racks and 24 units (bulk +
  duplicate), link two types to overlapping nodes, apply for an exact unit, grant, public
  counts, cross-type double sale → 409, retire/delete rules, no holder on the public read,
  non-admin 403.
- Existing spot e2e tests move to the tree and stay green.
- Web: builder, `/available`, apply and issue with the browser.
- CLAUDE.md: a new "Inventory (built)" section; update "Permit types", "Issue a permit",
  "Capacity-driven waitlists" and "Applications / lifecycle" (generic submit, grant, revoke +
  auto-assign).
