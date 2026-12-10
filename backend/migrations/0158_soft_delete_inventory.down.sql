-- Reverse 0158: refuse while soft-deleted inventory nodes exist, then restore the
-- non-archived unique indexes and drop removed_at.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM inventory_nodes WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION '0158 down: soft-deleted inventory_nodes rows exist; restore or remove them first';
  END IF;
END $$;

DROP INDEX inventory_nodes_tenant_slug_key;
CREATE UNIQUE INDEX inventory_nodes_tenant_slug_key
  ON inventory_nodes (tenant_id, slug) WHERE slug <> '';

DROP INDEX inventory_nodes_tenant_code_key;
CREATE UNIQUE INDEX inventory_nodes_tenant_code_key
  ON inventory_nodes (tenant_id, code) WHERE code <> '';

ALTER TABLE inventory_nodes DROP COLUMN removed_at;
