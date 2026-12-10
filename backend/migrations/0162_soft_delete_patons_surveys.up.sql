-- 0162: Soft delete for waterfront_structures, patons, paton_check_photos,
-- depth_surveys, sonar_surveys, and survey_vector_features.
-- Deletes set removed_at instead of removing rows, raster tiles, or stored blobs.

ALTER TABLE waterfront_structures ADD COLUMN removed_at timestamptz;
ALTER TABLE patons ADD COLUMN removed_at timestamptz;
ALTER TABLE paton_check_photos ADD COLUMN removed_at timestamptz;
ALTER TABLE depth_surveys ADD COLUMN removed_at timestamptz;
ALTER TABLE sonar_surveys ADD COLUMN removed_at timestamptz;
ALTER TABLE survey_vector_features ADD COLUMN removed_at timestamptz;
