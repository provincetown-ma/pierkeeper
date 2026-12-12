-- Reverse 0162: refuse while soft-deleted rows exist, then drop removed_at columns.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM waterfront_structures WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM patons WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM paton_check_photos WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM depth_surveys WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM sonar_surveys WHERE removed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM survey_vector_features WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION '0162 down: soft-deleted rows exist; restore or remove them first';
  END IF;
END $$;

ALTER TABLE survey_vector_features DROP COLUMN removed_at;
ALTER TABLE sonar_surveys DROP COLUMN removed_at;
ALTER TABLE depth_surveys DROP COLUMN removed_at;
ALTER TABLE paton_check_photos DROP COLUMN removed_at;
ALTER TABLE patons DROP COLUMN removed_at;
ALTER TABLE waterfront_structures DROP COLUMN removed_at;
