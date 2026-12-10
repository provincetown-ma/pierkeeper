-- Reverse 0156: refuse while soft-deleted configuration rows exist, then restore full unique
-- constraints/indexes and drop removed_at columns.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM gl_codes WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM products WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM permit_types WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM vessel_types WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION '0156 down: soft-deleted configuration rows exist; restore or remove them first';
  END IF;
END $$;

DROP INDEX vessel_types_tenant_id_slug_key;
ALTER TABLE vessel_types ADD CONSTRAINT vessel_types_tenant_id_slug_key UNIQUE (tenant_id, slug);
ALTER TABLE vessel_types DROP COLUMN removed_at;

DROP INDEX permit_types_tenant_slug_key;
ALTER TABLE permit_types ADD CONSTRAINT permit_types_tenant_slug_key UNIQUE (tenant_id, slug);
ALTER TABLE permit_types DROP COLUMN removed_at;

DROP INDEX products_tenant_name_key;
CREATE UNIQUE INDEX products_tenant_name_key ON products (tenant_id, lower(name));
ALTER TABLE products DROP COLUMN removed_at;

DROP INDEX gl_codes_tenant_id_code_key;
ALTER TABLE gl_codes ADD CONSTRAINT gl_codes_tenant_id_code_key UNIQUE (tenant_id, code);
ALTER TABLE gl_codes DROP COLUMN removed_at;
