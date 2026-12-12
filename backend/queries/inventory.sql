-- Inventory: the places a permit can sell (tenant-scoped; run inside WithTenantTx so RLS
-- applies). A tree of groups and units in inventory_nodes. A permit type links to nodes in
-- permit_type_inventory and sells every active unit under them. A unit is active when it
-- and every ancestor (its path) are active.

-- name: ListPermitTypeInventoryLinks :many
SELECT l.permit_type_id, l.node_id
FROM permit_type_inventory l
JOIN inventory_nodes n ON n.id = l.node_id
WHERE n.removed_at IS NULL
ORDER BY l.permit_type_id;

-- name: DeletePermitTypeInventoryLinks :exec
DELETE FROM permit_type_inventory WHERE permit_type_id = $1;

-- name: InsertPermitTypeInventoryLink :exec
INSERT INTO permit_type_inventory (tenant_id, permit_type_id, node_id) VALUES ($1, $2, $3);

-- name: LinkPermitTypeToNode :exec
-- Adds one link; a link that exists stays as it is.
INSERT INTO permit_type_inventory (tenant_id, permit_type_id, node_id) VALUES ($1, $2, $3)
ON CONFLICT (permit_type_id, node_id) DO NOTHING;

-- name: UnlinkPermitTypeFromNode :execrows
DELETE FROM permit_type_inventory WHERE permit_type_id = $1 AND node_id = $2;

-- name: SetPermitTypeSellsNoPlaces :exec
-- The last link went: the permit type sells no place, and has no limit until the admin sets one.
UPDATE permit_types SET spatial_mode = 'none', capacity_mode = 'unlimited', capacity = 0
WHERE id = $1 AND spatial_mode = 'inventory';

-- name: GetPermitTypeForLink :one
-- What the place panel needs to link an active (non-archived) permit type to a place.
SELECT id, name, spatial_mode FROM permit_types WHERE id = $1 AND removed_at IS NULL FOR UPDATE;

-- name: GetPermitTypeForUnlink :one
-- Reads any permit type (including archived) so an existing link can still be unlinked cleanly.
SELECT id, name, spatial_mode FROM permit_types WHERE id = $1 FOR UPDATE;

-- name: SetPermitTypeSellsPlaces :exec
-- A permit type that sells places takes its quantity from them.
UPDATE permit_types SET spatial_mode = 'inventory', capacity_mode = 'inventory', capacity = 0, area_geom = NULL
WHERE id = $1;

-- name: PermitTypeHasInventoryLinks :one
SELECT EXISTS(
  SELECT 1 FROM permit_type_inventory l
  JOIN inventory_nodes n ON n.id = l.node_id
  WHERE l.permit_type_id = $1 AND n.removed_at IS NULL
)::boolean;

-- name: NodeExists :one
-- A link may point at any non-archived node: active or retired, a group or a unit.
SELECT EXISTS(SELECT 1 FROM inventory_nodes WHERE id = $1 AND removed_at IS NULL)::boolean;

-- name: UnitSoldByType :one
-- True when the unit is an ACTIVE, non-archived unit under one of the type's linked nodes (every ancestor active and non-archived).
SELECT EXISTS(
  SELECT 1 FROM inventory_nodes u
  JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = sqlc.arg(permit_type_id)
  WHERE u.id = sqlc.arg(unit_id) AND u.kind = 'unit' AND u.removed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND (NOT a.active OR a.removed_at IS NOT NULL))
)::boolean;

-- name: UnitIsFull :one
-- True when the unit holds as many active permits as its capacity. A unit with no limit
-- (capacity NULL) is never full. The trigger permits_unit_capacity is the backstop for a race.
SELECT (u.capacity IS NOT NULL AND
        (SELECT count(*) FROM permits pm WHERE pm.inventory_unit_id = u.id AND pm.status = 'active') >= u.capacity)::boolean
FROM inventory_nodes u WHERE u.id = $1 AND u.removed_at IS NULL;

-- name: CountActivePermitsOnUnit :one
SELECT count(*) FROM permits WHERE inventory_unit_id = $1 AND status = 'active';

-- name: InventoryCapacityForType :one
-- The quantity a type sells through its places, over the active units under its linked nodes
-- (a unit under two linked nodes counts once). total = the sum of the limited capacities;
-- unlimited = some unit has no limit; held = the active permits on those units; open = the
-- room left in the limited units.
SELECT COALESCE(SUM(x.capacity), 0)::bigint AS total,
       COALESCE(BOOL_OR(x.capacity IS NULL), false)::boolean AS unlimited,
       COALESCE(SUM(x.held), 0)::bigint AS held,
       COALESCE(SUM(GREATEST(x.capacity - x.held, 0)), 0)::bigint AS open
FROM (
  SELECT u.id, u.capacity,
         (SELECT count(*) FROM permits pm WHERE pm.inventory_unit_id = u.id AND pm.status = 'active') AS held
  FROM inventory_nodes u
  WHERE u.kind = 'unit'
    AND u.removed_at IS NULL
    AND EXISTS (SELECT 1 FROM permit_type_inventory l WHERE u.path @> ARRAY[l.node_id] AND l.permit_type_id = $1)
    AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND (NOT a.active OR a.removed_at IS NOT NULL))
) x;

-- name: NextAvailableUnit :one
-- The first unit with room that the type sells. Grant uses it for a waitlisted application
-- with no chosen unit. pgx.ErrNoRows = no unit has room. "First" is tree order: compare the
-- positions of the ancestors along the path, root first (so every slot of Rack 1 comes
-- before Rack 2), then the root name, then the creation time.
SELECT u.id FROM inventory_nodes u
JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = $1
WHERE u.kind = 'unit'
  AND u.removed_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND (NOT a.active OR a.removed_at IS NOT NULL))
  AND (u.capacity IS NULL OR
       (SELECT count(*) FROM permits pm WHERE pm.inventory_unit_id = u.id AND pm.status = 'active') < u.capacity)
ORDER BY ARRAY(SELECT a.position FROM unnest(u.path) WITH ORDINALITY p(id, ord)
               JOIN inventory_nodes a ON a.id = p.id ORDER BY p.ord),
         (SELECT r.name FROM inventory_nodes r WHERE r.id = u.root_id),
         u.created_at
LIMIT 1;

-- ---------------------------------------------------------------------------------------
-- The tree itself (internal/inventory). Trees are small (hundreds of units), so the service
-- reads a whole tree in one query and rolls the counts up in Go.

-- name: ListInventoryNodes :many
-- Every node of the tenant (or of one root), with the count of active permits on a unit
-- (held), and one active permit with its holder (the only one on a unit that holds one
-- permit; the oldest on a shared unit). marker_json is where a map draws the node: a point on
-- its own shape, else the centroid of its descendants' shapes, else ''.
SELECT n.id, n.parent_id, n.root_id, n.path, n.kind, n.name, n.code, n.slug, n.position, n.active, n.shares_location,
       COALESCE(ST_AsGeoJSON(n.geom), '')::text AS geom_json,
       COALESCE(ST_AsGeoJSON(
         COALESCE(ST_PointOnSurface(ST_MakeValid(n.geom)),
                  (SELECT ST_Centroid(ST_Collect(d.geom)) FROM inventory_nodes d
                   WHERE d.path @> ARRAY[n.id] AND d.geom IS NOT NULL AND d.removed_at IS NULL))), '')::text AS marker_json,
       n.traits, n.capacity,
       (SELECT count(*) FROM permits h WHERE h.inventory_unit_id = n.id AND h.status = 'active')::int AS held,
       pm.id AS permit_id, COALESCE(pm.permit_number, '')::text AS permit_number,
       pm.period_end, COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS holder_name
FROM inventory_nodes n
LEFT JOIN permits pm ON pm.id = (
  SELECT p.id FROM permits p WHERE p.inventory_unit_id = n.id AND p.status = 'active'
  ORDER BY p.created_at, p.id LIMIT 1)
LEFT JOIN users u ON u.id = pm.holder_user_id
LEFT JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE n.removed_at IS NULL AND (sqlc.narg(root_id)::uuid IS NULL OR n.root_id = sqlc.narg(root_id)::uuid)
ORDER BY n.root_id, array_length(n.path, 1), n.position, n.name, n.id;

-- name: GetInventoryNode :one
SELECT id, parent_id, root_id, path, kind, name, code, position, active,
       COALESCE(ST_AsGeoJSON(geom), '')::text AS geom_json, traits, capacity
FROM inventory_nodes WHERE id = $1 AND removed_at IS NULL;

-- name: ListInventorySubtree :many
-- A node and every non-archived node under it, parents before children.
SELECT id, parent_id, root_id, path, kind, name, code, position, active,
       COALESCE(ST_AsGeoJSON(geom), '')::text AS geom_json, traits, capacity
FROM inventory_nodes WHERE path @> ARRAY[sqlc.arg(node_id)::uuid] AND removed_at IS NULL
ORDER BY array_length(path, 1), position, id;

-- name: InsertInventoryNode :exec
-- capacity: how many permits a unit holds; NULL = no limit.
INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, code, slug, position, active, geom, traits, capacity)
VALUES (sqlc.arg(id), sqlc.arg(tenant_id), sqlc.narg(parent_id), sqlc.arg(root_id), sqlc.arg(path)::uuid[],
        sqlc.arg(kind), sqlc.arg(name), sqlc.arg(code), sqlc.arg(slug), sqlc.arg(position), sqlc.arg(active),
        ST_SetSRID(ST_GeomFromGeoJSON(NULLIF(sqlc.arg(geom)::text, '')), 4326), sqlc.arg(traits), sqlc.narg(capacity));

-- name: UpdateInventoryNode :exec
-- Partial update: a NULL argument leaves the column as it is. clear_geom removes the shape.
-- set_capacity writes capacity, where NULL means no limit.
UPDATE inventory_nodes SET
  name     = COALESCE(sqlc.narg(name), name),
  code     = COALESCE(sqlc.narg(code), code),
  slug     = COALESCE(sqlc.narg(slug), slug),
  position = COALESCE(sqlc.narg(position), position),
  active   = COALESCE(sqlc.narg(active), active),
  shares_location = COALESCE(sqlc.narg(shares_location), shares_location),
  traits   = COALESCE(sqlc.narg(traits), traits),
  capacity = CASE WHEN sqlc.arg(set_capacity)::bool THEN sqlc.narg(capacity)::int ELSE capacity END,
  geom     = CASE WHEN sqlc.arg(clear_geom)::bool THEN NULL
                  WHEN sqlc.narg(geom)::text IS NOT NULL THEN ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(geom)::text), 4326)
                  ELSE geom END
WHERE id = sqlc.arg(id) AND removed_at IS NULL;

-- name: MoveInventorySubtree :exec
-- Rewrite path + root_id for the moved node and every descendant in one statement.
UPDATE inventory_nodes SET
  path = sqlc.arg(new_parent_path)::uuid[] || path[array_position(path, sqlc.arg(node_id)::uuid):],
  root_id = sqlc.arg(new_root_id)::uuid,
  parent_id = CASE WHEN id = sqlc.arg(node_id)::uuid THEN sqlc.arg(new_parent_id)::uuid ELSE parent_id END
WHERE path @> ARRAY[sqlc.arg(node_id)::uuid];

-- name: ShiftInventorySiblings :exec
-- Make room after a position: every active sibling at or after from_position moves down one.
UPDATE inventory_nodes SET position = position + 1
WHERE parent_id IS NOT DISTINCT FROM sqlc.narg(parent_id)::uuid AND position >= sqlc.arg(from_position) AND removed_at IS NULL;

-- name: MaxInventoryChildPosition :one
-- The highest position among a parent's non-archived children (-1 when it has none). NULL parent = roots.
SELECT COALESCE(MAX(position), -1)::int FROM inventory_nodes
WHERE parent_id IS NOT DISTINCT FROM sqlc.narg(parent_id)::uuid AND removed_at IS NULL;

-- name: InventorySubtreeInUse :one
-- True when a permit or an application (any status) names a unit in the subtree, or an active
-- permit type links to a node in it. Such a subtree cannot be deleted; it can be retired.
SELECT (EXISTS (SELECT 1 FROM permits pm JOIN inventory_nodes n ON n.id = pm.inventory_unit_id
                WHERE n.path @> ARRAY[sqlc.arg(node_id)::uuid] AND n.removed_at IS NULL)
     OR EXISTS (SELECT 1 FROM permit_applications a JOIN inventory_nodes n ON n.id = a.inventory_unit_id
                WHERE n.path @> ARRAY[sqlc.arg(node_id)::uuid] AND n.removed_at IS NULL)
     OR EXISTS (SELECT 1 FROM permit_type_inventory l JOIN inventory_nodes n ON n.id = l.node_id
                JOIN permit_types pt ON pt.id = l.permit_type_id
                WHERE n.path @> ARRAY[sqlc.arg(node_id)::uuid] AND n.removed_at IS NULL AND pt.removed_at IS NULL))::boolean;

-- name: DeleteInventorySubtree :execrows
-- Soft delete: sets removed_at on the node and its non-archived descendants in one statement.
UPDATE inventory_nodes SET removed_at = now()
WHERE path @> ARRAY[sqlc.arg(node_id)::uuid] AND removed_at IS NULL;

-- name: ListInventoryTraitDefs :many
-- Trait definitions of one root, or of every root when root_id is NULL.
SELECT id, root_id, key, label, field_type, options, position FROM inventory_trait_defs
WHERE sqlc.narg(root_id)::uuid IS NULL OR root_id = sqlc.narg(root_id)::uuid
ORDER BY root_id, position, key;

-- name: DeleteInventoryTraitDefs :exec
DELETE FROM inventory_trait_defs WHERE root_id = $1;

-- name: InsertInventoryTraitDef :exec
INSERT INTO inventory_trait_defs (tenant_id, root_id, key, label, field_type, options, position)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: InventoryTraitKeyInUse :one
-- True when a non-archived node under the root still carries a value for the trait key.
SELECT EXISTS (SELECT 1 FROM inventory_nodes
               WHERE root_id = sqlc.arg(root_id) AND traits ? sqlc.arg(key)::text AND removed_at IS NULL)::boolean;

-- name: ListInventoryLinksForRoot :many
-- The permit types linked to a non-archived node of one root, with their names (the admin tree).
SELECT l.node_id, l.permit_type_id, pt.name AS permit_type_name
FROM permit_type_inventory l
JOIN inventory_nodes n ON n.id = l.node_id
JOIN permit_types pt ON pt.id = l.permit_type_id
WHERE n.root_id = $1 AND n.removed_at IS NULL AND pt.removed_at IS NULL
ORDER BY pt.name, l.node_id;

-- name: ListInventoryPermitTypes :many
-- Active permit types that sell from inventory (the public "What's available" read).
SELECT id, name, slug FROM permit_types
WHERE active AND spatial_mode = 'inventory' AND removed_at IS NULL
  AND (sqlc.narg(id)::uuid IS NULL OR id = sqlc.narg(id)::uuid)
ORDER BY name, id;

-- name: LockInventoryRoot :one
-- Every structural change to a tree takes this row lock first, so changes to one tree run
-- one at a time (no lost position, no cycle from two crossing moves).
SELECT id FROM inventory_nodes WHERE id = $1 AND parent_id IS NULL AND removed_at IS NULL FOR UPDATE;

-- name: LockInventoryRootForRestore :one
-- Locks a root (even if archived) when restoring an archived node or root.
SELECT id FROM inventory_nodes WHERE id = $1 AND parent_id IS NULL FOR UPDATE;

-- name: InventoryHasRetiredAncestor :one
-- True when any non-archived ancestor of the node (not the node itself) is retired.
SELECT EXISTS (
  SELECT 1 FROM inventory_nodes n JOIN inventory_nodes a ON a.id = ANY(n.path) AND a.id <> n.id
  WHERE n.id = $1 AND NOT a.active AND a.removed_at IS NULL)::boolean;

-- name: SavepointGeomCheck :exec
-- CheckGeoJSON can fail to parse; the service runs it inside this savepoint so a bad shape
-- does not end the whole transaction.
SAVEPOINT inventory_geom_check;

-- name: RollbackGeomCheck :exec
ROLLBACK TO SAVEPOINT inventory_geom_check;

-- name: ReleaseGeomCheck :exec
RELEASE SAVEPOINT inventory_geom_check;

-- name: CheckGeoJSON :one
-- Parses a GeoJSON shape and reports what the service checks: its type, validity, emptiness,
-- source SRID, and its bounds in lng/lat. A shape in another SRID (an embedded crs member) is
-- reprojected to 4326, never relabeled. geojson_4326 is the shape to store.
WITH src AS (SELECT ST_GeomFromGeoJSON(sqlc.arg(geojson)::text) AS g),
     norm AS (SELECT g, CASE WHEN ST_SRID(g) IN (0, 4326) THEN ST_SetSRID(g, 4326)
                             ELSE ST_Transform(g, 4326) END AS g4326 FROM src)
SELECT COALESCE(GeometryType(g4326), '')::text AS geom_type,
       COALESCE(ST_IsValid(g4326), false)::boolean AS is_valid,
       COALESCE(ST_IsEmpty(g4326), true)::boolean AS is_empty,
       ST_SRID(g)::int AS source_srid,
       COALESCE(ST_XMin(g4326), 0)::float8 AS xmin, COALESCE(ST_XMax(g4326), 0)::float8 AS xmax,
       COALESCE(ST_YMin(g4326), 0)::float8 AS ymin, COALESCE(ST_YMax(g4326), 0)::float8 AS ymax,
       COALESCE(ST_AsGeoJSON(g4326), '')::text AS geojson_4326
FROM norm;

-- name: LockInventorySubtree :many
-- Locks every node of a subtree before a delete. A permit or an application that names one
-- of these units takes a key-share lock on it through its foreign key, so the delete waits
-- for that transaction and then sees its row in the in-use check (the references are
-- ON DELETE SET NULL, so without this a new permit could lose its unit).
SELECT id FROM inventory_nodes WHERE path @> ARRAY[sqlc.arg(node_id)::uuid] AND removed_at IS NULL FOR UPDATE;

-- name: LockInventoryRootOrder :exec
-- Serializes changes to the order of the roots of one municipality (a new root, a copy of a
-- root, a root's position). Taken before any root row lock, so it cannot deadlock with one.
SELECT pg_advisory_xact_lock(hashtext('inventory-roots:' || sqlc.arg(tenant_id)::uuid::text));

-- name: FirstInventoryCodeTaken :one
-- The first of the codes that a non-archived node of this municipality other than self already uses,
-- with that node (pgx.ErrNoRows = every code is free). Empty codes never match. self may be the
-- nil uuid (a new node).
SELECT id, code FROM inventory_nodes
WHERE code <> '' AND code = ANY(sqlc.arg(codes)::text[]) AND id <> sqlc.arg(self)::uuid AND removed_at IS NULL
ORDER BY code LIMIT 1;

-- name: InventorySlugTaken :one
-- The non-archived root of this municipality other than self that already uses the slug, with its name
-- (pgx.ErrNoRows = the slug is free). self may be the nil uuid (a new root).
SELECT id, name FROM inventory_nodes
WHERE slug = sqlc.arg(slug)::text AND slug <> '' AND id <> sqlc.arg(self)::uuid AND removed_at IS NULL
LIMIT 1;

-- name: GetInventoryRootBySlug :one
-- The non-archived root with this slug (pgx.ErrNoRows = none here).
SELECT id, name, slug, active FROM inventory_nodes
WHERE parent_id IS NULL AND slug = sqlc.arg(slug)::text AND slug <> '' AND removed_at IS NULL;

-- name: InventoryNodeLabels :one
-- The path of a node as people read it, one name per ancestor from the root: a unit with a
-- code shows its code ("Kayak racks", "Ryder St.", "097").
SELECT ARRAY(
  SELECT CASE WHEN a.kind = 'unit' AND a.code <> '' THEN a.code ELSE a.name END
  FROM inventory_nodes n JOIN inventory_nodes a ON a.id = ANY(n.path)
  WHERE n.id = sqlc.arg(id)
  ORDER BY array_position(n.path, a.id))::text[] AS labels;

-- ---------------------------------------------------------------------------------------
-- The spreadsheet import (internal/inventory/import.go). It writes up to 5000 units in one
-- request, so it reads and writes them in sets, not one by one.

-- name: ListInventoryNodesByCodes :many
-- The non-archived nodes of this municipality that use one of the codes (any root).
SELECT id, root_id, parent_id, kind, code FROM inventory_nodes
WHERE code <> '' AND code = ANY(sqlc.arg(codes)::text[]) AND removed_at IS NULL;

-- name: InsertInventoryUnits :execrows
-- Adds many units in one statement; the arrays are parallel, one element per unit. Each unit
-- goes under its parent (a group or the root): its root and path come from the parent.
-- name = code. An empty geoms[i] = no point.
INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, code, position, active, geom, traits)
SELECT v.id, sqlc.arg(tenant_id)::uuid, v.parent_id, p.root_id, p.path || v.id, 'unit', v.code, v.code,
       v.position, true, ST_SetSRID(ST_GeomFromGeoJSON(NULLIF(v.geom, '')), 4326), v.traits::jsonb
FROM (SELECT (sqlc.arg(ids)::uuid[])[i] AS id, (sqlc.arg(parent_ids)::uuid[])[i] AS parent_id,
             (sqlc.arg(codes)::text[])[i] AS code, (sqlc.arg(positions)::int[])[i] AS position,
             (sqlc.arg(geoms)::text[])[i] AS geom, (sqlc.arg(traits)::text[])[i] AS traits
      FROM generate_series(1, cardinality(sqlc.arg(ids)::uuid[])) AS i) AS v
JOIN inventory_nodes p ON p.id = v.parent_id AND p.removed_at IS NULL;

-- name: UpdateInventoryUnits :execrows
-- Updates many units (no children) in one statement; the arrays are parallel. It sets the
-- traits, the point (an empty geoms[i] keeps it) and the parent. A unit that changes parent gets
-- the parent's path and positions[i]; positions[i] -1 keeps its position.
UPDATE inventory_nodes n SET
  traits    = v.traits::jsonb,
  geom      = CASE WHEN v.geom <> '' THEN ST_SetSRID(ST_GeomFromGeoJSON(v.geom), 4326) ELSE n.geom END,
  parent_id = v.parent_id,
  path      = p.path || n.id,
  position  = CASE WHEN v.position >= 0 THEN v.position ELSE n.position END
FROM (SELECT (sqlc.arg(ids)::uuid[])[i] AS id, (sqlc.arg(parent_ids)::uuid[])[i] AS parent_id,
             (sqlc.arg(positions)::int[])[i] AS position, (sqlc.arg(geoms)::text[])[i] AS geom,
             (sqlc.arg(traits)::text[])[i] AS traits
      FROM generate_series(1, cardinality(sqlc.arg(ids)::uuid[])) AS i) AS v
JOIN inventory_nodes p ON p.id = v.parent_id AND p.removed_at IS NULL
WHERE n.id = v.id AND n.kind = 'unit' AND n.removed_at IS NULL;

-- name: ListInventoryRootIDs :many
-- Only active (non-archived) root identities are needed to validate the current municipality's menu entries.
SELECT id FROM inventory_nodes WHERE parent_id IS NULL AND removed_at IS NULL ORDER BY id;

-- ---------------------------------------------------------------------------------------
-- Archive listing and restore (issue #574).

-- name: ListArchivedInventoryNodes :many
SELECT n.id, n.parent_id, n.root_id, n.kind, n.name, n.code, n.slug,
       n.active, n.removed_at,
       COALESCE((
         SELECT string_agg(CASE WHEN a.kind = 'unit' AND a.code <> '' THEN a.code ELSE a.name END, ' › ' ORDER BY array_position(n.path, a.id))
         FROM inventory_nodes a
         WHERE a.id = ANY(n.path) AND a.id <> n.id
       ), '')::text AS parent_label,
       EXISTS(
         SELECT 1 FROM inventory_nodes a
         WHERE a.id = ANY(n.path) AND a.id <> n.id AND a.removed_at IS NOT NULL
       )::boolean AS parent_archived
FROM inventory_nodes n
WHERE n.removed_at IS NOT NULL
ORDER BY n.removed_at DESC, array_length(n.path, 1), n.position, n.name, n.id;

-- name: GetArchivedInventoryNodeRootInfo :one
SELECT id, root_id, parent_id FROM inventory_nodes WHERE id = $1 AND removed_at IS NOT NULL;

-- name: GetInventoryNodeForRestore :one
SELECT id, parent_id, root_id, path, kind, name, code, slug, position, active,
       shares_location, traits, capacity, removed_at
FROM inventory_nodes
WHERE id = $1 AND removed_at IS NOT NULL
FOR UPDATE;

-- name: InventoryHasArchivedAncestor :one
-- Returns the top-most archived ancestor name if any ancestor is soft-deleted, else ''.
SELECT COALESCE((
  SELECT a.name
  FROM inventory_nodes n
  JOIN inventory_nodes a ON a.id = ANY(n.path) AND a.id <> n.id
  WHERE n.id = $1 AND a.removed_at IS NOT NULL
  ORDER BY array_position(n.path, a.id) ASC
  LIMIT 1
), '')::text;

-- name: ListInventorySubtreeForRestore :many
SELECT id, kind, name, code, slug, removed_at
FROM inventory_nodes
WHERE path @> ARRAY[sqlc.arg(node_id)::uuid]
  AND removed_at IS NOT NULL
  AND removed_at >= sqlc.arg(since)::timestamptz
ORDER BY array_length(path, 1), position, id
FOR UPDATE;

-- name: RestoreInventoryNode :exec
UPDATE inventory_nodes SET
  removed_at = NULL,
  name       = COALESCE(sqlc.narg(name), name),
  code       = COALESCE(sqlc.narg(code), code),
  slug       = COALESCE(sqlc.narg(slug), slug)
WHERE id = sqlc.arg(id) AND removed_at IS NOT NULL;

-- name: RestoreInventoryDescendants :execrows
UPDATE inventory_nodes SET removed_at = NULL
WHERE path @> ARRAY[sqlc.arg(node_id)::uuid]
  AND id <> sqlc.arg(node_id)::uuid
  AND removed_at IS NOT NULL
  AND removed_at >= sqlc.arg(since)::timestamptz;
