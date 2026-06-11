-- 0036_png_driver.down.sql
-- Revert to the 0035 driver set (GTiff only).
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET postgis.gdal_enabled_drivers = %L', current_database(), 'GTiff');
END $$;
