DO $$
BEGIN
  IF EXISTS (
    SELECT u.id FROM inventory_nodes u
    JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id]
    WHERE u.kind = 'unit'
    GROUP BY u.id HAVING COUNT(DISTINCT l.permit_type_id) > 1) THEN
    RAISE EXCEPTION '0079 down: a unit is sold by more than one permit type; permit_spots cannot express it';
  END IF;
END $$;

CREATE TABLE permit_spots (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    permit_type_id uuid NOT NULL REFERENCES permit_types(id) ON DELETE CASCADE,
    label          text NOT NULL DEFAULT '',
    geom           geometry(Point,4326) NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_permit_spots_geom ON permit_spots USING GIST (geom);
CREATE INDEX idx_permit_spots_pt   ON permit_spots (permit_type_id);
ALTER TABLE permit_spots ENABLE ROW LEVEL SECURITY;
ALTER TABLE permit_spots FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON permit_spots
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

INSERT INTO permit_spots (id, tenant_id, permit_type_id, label, geom, created_at)
SELECT DISTINCT ON (u.id) u.id, u.tenant_id, l.permit_type_id, u.name,
       COALESCE(CASE WHEN GeometryType(u.geom) = 'POINT' THEN u.geom END,
                ST_PointOnSurface(u.geom),
                ST_SetSRID(ST_MakePoint(0,0),4326)),
       u.created_at
FROM inventory_nodes u
JOIN permit_type_inventory l ON u.path @> ARRAY[l.node_id]
WHERE u.kind = 'unit';

DROP INDEX permits_active_unit_key;
ALTER TABLE permits DROP CONSTRAINT permits_inventory_unit_id_fkey;
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_inventory_unit_id_fkey;

-- A unit with no permit_spots row (its permit type was never in spots mode, so the up
-- migration gave it a root but no permit_type_inventory link) cannot be expressed by
-- permit_spots at all. Any permit/application still pointing at one loses that reference
-- here — say so, so a down run is never a silent data loss.
DO $$
DECLARE
  permits_count      integer;
  applications_count integer;
BEGIN
  SELECT count(*) INTO permits_count FROM permits
   WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM permit_spots);
  SELECT count(*) INTO applications_count FROM permit_applications
   WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM permit_spots);
  IF permits_count > 0 OR applications_count > 0 THEN
    RAISE WARNING '0079 down: clearing inventory_unit_id on % permit(s) and % application(s) whose unit has no permit_spots row (their permit type was not in spots mode)',
      permits_count, applications_count;
  END IF;
END $$;

UPDATE permits SET inventory_unit_id = NULL
 WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM permit_spots);
UPDATE permit_applications SET inventory_unit_id = NULL
 WHERE inventory_unit_id IS NOT NULL AND inventory_unit_id NOT IN (SELECT id FROM permit_spots);
ALTER TABLE permits RENAME COLUMN inventory_unit_id TO permit_spot_id;
ALTER TABLE permit_applications RENAME COLUMN inventory_unit_id TO permit_spot_id;
ALTER TABLE permits ADD CONSTRAINT permits_permit_spot_id_fkey
    FOREIGN KEY (permit_spot_id) REFERENCES permit_spots(id) ON DELETE SET NULL;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_permit_spot_id_fkey
    FOREIGN KEY (permit_spot_id) REFERENCES permit_spots(id) ON DELETE SET NULL;

ALTER TABLE permit_types DROP CONSTRAINT permit_types_spatial_mode_check;
UPDATE permit_types SET spatial_mode = 'spots' WHERE spatial_mode = 'inventory';
ALTER TABLE permit_types ADD CONSTRAINT permit_types_spatial_mode_check
    CHECK (spatial_mode IN ('none','area','spots','mooring'));

DROP TABLE permit_type_inventory;
DROP TABLE inventory_trait_defs;
DROP TABLE inventory_nodes;
