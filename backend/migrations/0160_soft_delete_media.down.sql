-- Reverse 0160: refuse while soft-deleted media rows exist, then drop removed_at columns.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM vessel_photos WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM mooring_photos WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM attachments WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION '0160 down: soft-deleted media rows exist; restore or remove them first';
  END IF;
END $$;

ALTER TABLE attachments DROP COLUMN removed_at;
ALTER TABLE mooring_photos DROP COLUMN removed_at;
ALTER TABLE vessel_photos DROP COLUMN removed_at;
