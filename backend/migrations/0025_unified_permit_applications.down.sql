DROP TABLE IF EXISTS permits;
ALTER TABLE permit_applications ALTER COLUMN permit_type_id DROP NOT NULL;
UPDATE permit_application_events SET from_status = 'assigned' WHERE from_status = 'granted';
UPDATE permit_application_events SET to_status   = 'assigned' WHERE to_status   = 'granted';
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_status_check;
UPDATE permit_applications SET status = 'assigned' WHERE status = 'granted';
ALTER TABLE permit_applications ADD CONSTRAINT mooring_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','assigned','rejected','withdrawn','proposed'));
ALTER TABLE permit_applications ALTER COLUMN kind SET NOT NULL;
ALTER TABLE permit_applications DROP COLUMN permit_spot_id, DROP COLUMN field_values, DROP COLUMN permit_type_id;
ALTER TABLE permit_application_events RENAME TO mooring_application_events;
ALTER TABLE permit_applications RENAME TO mooring_applications;
-- remove the Mooring permit types seeded by the up migration before restoring the
-- pre-0025 spatial_mode constraint (else the restored CHECK rejects these rows)
DELETE FROM permit_types WHERE spatial_mode = 'mooring';
ALTER TABLE permit_types DROP CONSTRAINT permit_types_spatial_mode_check;
ALTER TABLE permit_types ADD CONSTRAINT permit_types_spatial_mode_check
  CHECK (spatial_mode IN ('none','area','spots'));
