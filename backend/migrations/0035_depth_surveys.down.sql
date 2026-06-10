-- 0035_depth_surveys.down.sql
DROP TABLE IF EXISTS survey_vector_features;
DROP TABLE IF EXISTS depth_raster_tiles;
DROP TABLE IF EXISTS depth_surveys;
ALTER TABLE permit_applications DROP COLUMN IF EXISTS vessel_draft_ft;
ALTER TABLE harbor_settings DROP COLUMN IF EXISTS depth_safety_margin_m;
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I RESET postgis.gdal_enabled_drivers', current_database());
  EXECUTE format('ALTER DATABASE %I RESET postgis.enable_outdb_rasters', current_database());
END $$;
