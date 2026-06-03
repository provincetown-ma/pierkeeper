ALTER TABLE mooring_applications DROP CONSTRAINT mooring_applications_status_check;
ALTER TABLE mooring_applications ADD CONSTRAINT mooring_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','assigned','rejected','withdrawn'));
ALTER TABLE mooring_applications
  DROP COLUMN proposed_point, DROP COLUMN proposed_permit_number;
