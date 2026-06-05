DROP TABLE IF EXISTS permit_spots;
DROP TABLE IF EXISTS permit_type_fields;
ALTER TABLE permit_types
    DROP COLUMN IF EXISTS area_geom,
    DROP COLUMN IF EXISTS spatial_mode,
    DROP COLUMN IF EXISTS billing_period;
ALTER INDEX idx_permit_types_tenant RENAME TO idx_products_tenant;
ALTER TABLE permit_types RENAME TO products;
