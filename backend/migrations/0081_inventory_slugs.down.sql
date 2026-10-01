DROP INDEX IF EXISTS inventory_nodes_tenant_slug_key;
ALTER TABLE inventory_nodes DROP COLUMN IF EXISTS slug;
