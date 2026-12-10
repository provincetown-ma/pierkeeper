-- Reverse 0159: refuse while soft-deleted insurance policies exist, then drop removed_at.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM insurance_policies WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION '0159 down: soft-deleted insurance policies exist; restore or remove them first';
  END IF;
END $$;

ALTER TABLE insurance_policies DROP COLUMN removed_at;
