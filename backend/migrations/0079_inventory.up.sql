-- Inventory: the places a permit can sell. A tree of any depth (groups and units). Only a
-- unit holds a permit. A permit type links to nodes and sells every active unit under them.
-- This migration also moves today's permit_spots into the tree, keeping their ids, so every
-- existing permit keeps its spot.

-- 1. Refuse if two active permits already share a spot (the new unique index needs one each).
DO $$
BEGIN
  IF EXISTS (SELECT permit_spot_id FROM permits
             WHERE status = 'active' AND permit_spot_id IS NOT NULL
             GROUP BY permit_spot_id HAVING COUNT(*) > 1) THEN
    RAISE EXCEPTION '0079: two active permits share one spot; revoke one before migrating';
  END IF;
END $$;

CREATE TABLE inventory_nodes (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    parent_id  uuid REFERENCES inventory_nodes(id) ON DELETE RESTRICT,
    root_id    uuid NOT NULL,
    path       uuid[] NOT NULL,
    kind       text NOT NULL CHECK (kind IN ('group','unit')),
    name       text NOT NULL,
    position   integer NOT NULL DEFAULT 0,
    active     boolean NOT NULL DEFAULT true,
    geom       geometry(Geometry,4326),
    traits     jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (parent_id IS NOT NULL OR kind = 'group')
);
CREATE INDEX idx_inventory_nodes_tenant ON inventory_nodes (tenant_id);
CREATE INDEX idx_inventory_nodes_parent ON inventory_nodes (parent_id);
CREATE INDEX idx_inventory_nodes_root   ON inventory_nodes (root_id);
CREATE INDEX idx_inventory_nodes_path   ON inventory_nodes USING GIN (path);
CREATE INDEX idx_inventory_nodes_geom   ON inventory_nodes USING GIST (geom);
ALTER TABLE inventory_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_nodes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventory_nodes
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE inventory_trait_defs (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    root_id    uuid NOT NULL REFERENCES inventory_nodes(id) ON DELETE CASCADE,
    key        text NOT NULL,
    label      text NOT NULL,
    field_type text NOT NULL CHECK (field_type IN ('text','number','select','boolean')),
    options    jsonb NOT NULL DEFAULT '[]'::jsonb,
    position   integer NOT NULL DEFAULT 0,
    UNIQUE (root_id, key)
);
CREATE INDEX idx_inventory_trait_defs_tenant ON inventory_trait_defs (tenant_id);
ALTER TABLE inventory_trait_defs ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_trait_defs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventory_trait_defs
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE permit_type_inventory (
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    permit_type_id uuid NOT NULL REFERENCES permit_types(id) ON DELETE CASCADE,
    node_id        uuid NOT NULL REFERENCES inventory_nodes(id) ON DELETE RESTRICT,
    PRIMARY KEY (permit_type_id, node_id)
);
CREATE INDEX idx_permit_type_inventory_tenant ON permit_type_inventory (tenant_id);
CREATE INDEX idx_permit_type_inventory_node   ON permit_type_inventory (node_id);
ALTER TABLE permit_type_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE permit_type_inventory FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON permit_type_inventory
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- 2. Move the spots into the tree: one root per spots type, one unit per spot (same id).
-- Every type that OWNS spots gets a root, whatever its mode: a type switched away from
-- spots can still have spot rows that permits point at (Update deleted spots only when a
-- spots list was sent). Only types in spots mode are linked and switched to inventory.
CREATE TEMP TABLE _roots ON COMMIT DROP AS
SELECT pt.id AS permit_type_id, pt.tenant_id, gen_random_uuid() AS root_id, pt.name,
       pt.spatial_mode
FROM permit_types pt
WHERE pt.spatial_mode = 'spots' OR EXISTS (SELECT 1 FROM permit_spots s WHERE s.permit_type_id = pt.id);

INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, position)
SELECT root_id, tenant_id, NULL, root_id, ARRAY[root_id], 'group', name, 0 FROM _roots;

INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, position, geom)
SELECT s.id, s.tenant_id, r.root_id, r.root_id, ARRAY[r.root_id, s.id], 'unit',
       CASE WHEN btrim(s.label) = '' THEN 'Spot ' || n.rn ELSE s.label END,
       n.rn, s.geom
FROM permit_spots s
JOIN _roots r ON r.permit_type_id = s.permit_type_id
JOIN (SELECT id, ROW_NUMBER() OVER (PARTITION BY permit_type_id ORDER BY created_at, id) AS rn
      FROM permit_spots) n ON n.id = s.id;

INSERT INTO permit_type_inventory (tenant_id, permit_type_id, node_id)
SELECT tenant_id, permit_type_id, root_id FROM _roots WHERE spatial_mode = 'spots';

-- 3. Repoint the two spot columns at the tree.
ALTER TABLE permits DROP CONSTRAINT IF EXISTS permits_permit_spot_id_fkey;
ALTER TABLE permit_applications DROP CONSTRAINT IF EXISTS permit_applications_permit_spot_id_fkey;
ALTER TABLE permits RENAME COLUMN permit_spot_id TO inventory_unit_id;
ALTER TABLE permit_applications RENAME COLUMN permit_spot_id TO inventory_unit_id;
-- Safety net: a reference to an id that did not become a unit cannot keep its FK.
UPDATE permits SET inventory_unit_id = NULL
 WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM inventory_nodes);
UPDATE permit_applications SET inventory_unit_id = NULL
 WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM inventory_nodes);
ALTER TABLE permits ADD CONSTRAINT permits_inventory_unit_id_fkey
    FOREIGN KEY (inventory_unit_id) REFERENCES inventory_nodes(id) ON DELETE SET NULL;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_inventory_unit_id_fkey
    FOREIGN KEY (inventory_unit_id) REFERENCES inventory_nodes(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX permits_active_unit_key ON permits (inventory_unit_id)
    WHERE status = 'active' AND inventory_unit_id IS NOT NULL;

-- 4. spots -> inventory.
ALTER TABLE permit_types DROP CONSTRAINT permit_types_spatial_mode_check;
UPDATE permit_types SET spatial_mode = 'inventory' WHERE spatial_mode = 'spots';
ALTER TABLE permit_types ADD CONSTRAINT permit_types_spatial_mode_check
    CHECK (spatial_mode IN ('none','area','inventory','mooring'));

DROP TABLE permit_spots;
