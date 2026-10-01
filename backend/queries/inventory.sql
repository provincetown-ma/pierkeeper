-- Inventory: the places a permit can sell (tenant-scoped; run inside WithTenantTx so RLS
-- applies). A tree of groups and units in inventory_nodes. A permit type links to nodes in
-- permit_type_inventory and sells every active unit under them. A unit is active when it
-- and every ancestor (its path) are active.

-- name: ListPermitTypeInventoryLinks :many
SELECT permit_type_id, node_id FROM permit_type_inventory ORDER BY permit_type_id;

-- name: DeletePermitTypeInventoryLinks :exec
DELETE FROM permit_type_inventory WHERE permit_type_id = $1;

-- name: InsertPermitTypeInventoryLink :exec
INSERT INTO permit_type_inventory (tenant_id, permit_type_id, node_id) VALUES ($1, $2, $3);

-- name: PermitTypeHasInventoryLinks :one
SELECT EXISTS(SELECT 1 FROM permit_type_inventory WHERE permit_type_id = $1)::boolean;

-- name: NodeExists :one
-- A link may point at any node: active or not, a group or a unit.
SELECT EXISTS(SELECT 1 FROM inventory_nodes WHERE id = $1)::boolean;

-- name: UnitSoldByType :one
-- True when the unit is an ACTIVE unit under one of the type's linked nodes (every ancestor active).
SELECT EXISTS(
  SELECT 1 FROM inventory_nodes u
  JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = sqlc.arg(permit_type_id)
  WHERE u.id = sqlc.arg(unit_id) AND u.kind = 'unit'
    AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND NOT a.active)
)::boolean;

-- name: UnitHasActivePermit :one
SELECT EXISTS(SELECT 1 FROM permits WHERE inventory_unit_id = $1 AND status = 'active')::boolean;

-- name: CountUnitsForType :one
-- Active units sold by the type (a unit under two linked nodes counts once).
SELECT COUNT(DISTINCT u.id) FROM inventory_nodes u
JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = $1
WHERE u.kind = 'unit'
  AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND NOT a.active);

-- name: CountTakenUnitsForType :one
-- Active units sold by the type that hold an active permit.
SELECT COUNT(DISTINCT u.id) FROM inventory_nodes u
JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = $1
WHERE u.kind = 'unit'
  AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND NOT a.active)
  AND EXISTS (SELECT 1 FROM permits pm WHERE pm.inventory_unit_id = u.id AND pm.status = 'active');

-- name: NextAvailableUnit :one
-- The first open unit the type sells. Grant uses it for a waitlisted application with no
-- chosen unit. pgx.ErrNoRows = no unit is open.
SELECT u.id FROM inventory_nodes u
JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id] AND l.permit_type_id = $1
WHERE u.kind = 'unit'
  AND NOT EXISTS (SELECT 1 FROM inventory_nodes a WHERE a.id = ANY(u.path) AND NOT a.active)
  AND NOT EXISTS (SELECT 1 FROM permits pm WHERE pm.inventory_unit_id = u.id AND pm.status = 'active')
ORDER BY u.root_id, u.position, u.created_at
LIMIT 1;

-- name: UnitPathLabel :one
-- "Town Beach › Rack 3 › Slot 7" for a unit.
SELECT COALESCE(string_agg(a.name, ' › ' ORDER BY array_position(u.path, a.id)), '')::text
FROM inventory_nodes u JOIN inventory_nodes a ON a.id = ANY(u.path)
WHERE u.id = $1;
