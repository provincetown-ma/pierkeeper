-- Reverse 0157: refuse while soft-deleted documents exist, then drop removed_at.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM documents WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION '0157 down: soft-deleted documents exist; restore or remove them first';
  END IF;
END $$;

ALTER TABLE documents DROP COLUMN removed_at;
