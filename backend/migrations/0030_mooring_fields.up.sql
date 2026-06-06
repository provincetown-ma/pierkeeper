-- "claim box" → "mooring field": rename the zone table + FK column, and collapse the
-- point/claim_box apply kinds into a single 'point' kind.
ALTER TABLE claim_boxes RENAME TO mooring_fields;
ALTER INDEX idx_claim_boxes_geom RENAME TO idx_mooring_fields_geom;
ALTER INDEX idx_claim_boxes_tenant RENAME TO idx_mooring_fields_tenant;
ALTER TABLE permit_applications RENAME COLUMN claim_box_id TO mooring_field_id;
UPDATE permit_applications SET kind = 'point' WHERE kind = 'claim_box';
ALTER TABLE permit_applications DROP CONSTRAINT mooring_applications_kind_check;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_kind_check
  CHECK (kind IS NULL OR kind IN ('point','claim_existing'));
