-- 0156: Soft delete for configuration tables (gl_codes, products, permit_types, vessel_types).
-- Replace full unique constraints/indexes with partial unique indexes where removed_at IS NULL
-- so staff can reuse codes, names, and slugs from removed records while preserving history.

ALTER TABLE gl_codes ADD COLUMN removed_at timestamptz;
ALTER TABLE gl_codes DROP CONSTRAINT gl_codes_tenant_id_code_key;
CREATE UNIQUE INDEX gl_codes_tenant_id_code_key ON gl_codes (tenant_id, code) WHERE removed_at IS NULL;

ALTER TABLE products ADD COLUMN removed_at timestamptz;
DROP INDEX products_tenant_name_key;
CREATE UNIQUE INDEX products_tenant_name_key ON products (tenant_id, lower(name)) WHERE removed_at IS NULL;

ALTER TABLE permit_types ADD COLUMN removed_at timestamptz;
ALTER TABLE permit_types DROP CONSTRAINT permit_types_tenant_slug_key;
CREATE UNIQUE INDEX permit_types_tenant_slug_key ON permit_types (tenant_id, slug) WHERE removed_at IS NULL;

ALTER TABLE vessel_types ADD COLUMN removed_at timestamptz;
ALTER TABLE vessel_types DROP CONSTRAINT vessel_types_tenant_id_slug_key;
CREATE UNIQUE INDEX vessel_types_tenant_id_slug_key ON vessel_types (tenant_id, slug) WHERE removed_at IS NULL;
