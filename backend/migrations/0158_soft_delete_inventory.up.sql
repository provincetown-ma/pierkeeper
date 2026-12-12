-- 0158: Soft delete for inventory_nodes.
-- Replace unique indexes on code and slug with partial unique indexes where removed_at IS NULL
-- so staff can reuse removed codes and slugs while preserving historical links.

ALTER TABLE inventory_nodes ADD COLUMN removed_at timestamptz;

DROP INDEX inventory_nodes_tenant_code_key;
CREATE UNIQUE INDEX inventory_nodes_tenant_code_key
  ON inventory_nodes (tenant_id, code) WHERE code <> '' AND removed_at IS NULL;

DROP INDEX inventory_nodes_tenant_slug_key;
CREATE UNIQUE INDEX inventory_nodes_tenant_slug_key
  ON inventory_nodes (tenant_id, slug) WHERE slug <> '' AND removed_at IS NULL;
