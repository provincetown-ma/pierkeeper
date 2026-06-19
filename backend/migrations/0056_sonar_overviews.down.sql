-- 0056_sonar_overviews.down.sql
ALTER TABLE sonar_surveys DROP COLUMN IF EXISTS base_pixel_size_m;
DROP INDEX IF EXISTS idx_sonar_raster_tiles_overview;
ALTER TABLE sonar_raster_tiles DROP COLUMN IF EXISTS overview;
