-- Refuse while an extraction row exists: the rows are the record of what was spent.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM insurance_extractions) THEN
    RAISE EXCEPTION '0087 down: insurance_extractions has rows; delete them first';
  END IF;
END $$;
DROP TABLE insurance_extractions;
DROP INDEX IF EXISTS idx_insurance_policies_document;
ALTER TABLE insurance_policies
    DROP COLUMN agent_email,
    DROP COLUMN agent_phone,
    DROP COLUMN agent_name,
    DROP COLUMN hull_id,
    DROP COLUMN vessel_name,
    DROP COLUMN liability_limit_cents,
    DROP COLUMN document_id;
