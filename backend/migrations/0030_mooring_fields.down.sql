ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_kind_check;
ALTER TABLE permit_applications ADD CONSTRAINT mooring_applications_kind_check
  CHECK (kind IS NULL OR kind IN ('point','claim_existing','claim_box'));
ALTER TABLE permit_applications RENAME COLUMN mooring_field_id TO claim_box_id;
ALTER INDEX idx_mooring_fields_tenant RENAME TO idx_claim_boxes_tenant;
ALTER INDEX idx_mooring_fields_geom RENAME TO idx_claim_boxes_geom;
ALTER TABLE mooring_fields RENAME TO claim_boxes;
