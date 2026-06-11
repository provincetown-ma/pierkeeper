-- 0036_png_driver.up.sql
-- Enable the GDAL PNG output driver (in addition to GTiff from 0035) so ST_AsPNG can render
-- color-by-depth XYZ tiles. DB-level GUC, resolved dynamically (per the 0035 precedent), so it
-- works in prod AND in each uniquely-named test DB; inherited by the harbor_app pool opened
-- AFTER migrate.
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET postgis.gdal_enabled_drivers = %L', current_database(), 'GTiff PNG');
END $$;
