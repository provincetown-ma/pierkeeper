-- Reverse 0161: refuse while soft-deleted spatial or mooring rows exist, then drop removed_at.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM harbors WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM restricted_areas WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM mooring_fields WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM moorings WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION '0161 down: soft-deleted spatial or mooring rows exist; restore or remove them first';
  END IF;
END $$;

ALTER TABLE moorings DROP COLUMN removed_at;
ALTER TABLE mooring_fields DROP COLUMN removed_at;
ALTER TABLE restricted_areas DROP COLUMN removed_at;
ALTER TABLE harbors DROP COLUMN removed_at;
