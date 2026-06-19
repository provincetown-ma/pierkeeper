-- 0056_sonar_overviews.up.sql
-- Overview pyramid for sonar imagery so the public tile render scales to a full-res mosaic.
-- Previously every web-mercator tile ST_Union'd hundreds-to-thousands of full-res 128px native
-- tiles live (per request) → minutes / out-of-memory → 500s. Now ingest also stores a few
-- DOWNSAMPLED copies (overview factors), and the render reads the coarse level matching the
-- requested zoom, so each render unions only a handful of tiles.
--
-- `overview` = the downsample factor of the tiles: 1 = full resolution; 4/16/64 = 1/4, 1/16,
-- 1/64 linear resolution (coarser). `base_pixel_size_m` is the full-res source pixel size (source
-- CRS units, metric) — the render picks the overview whose effective resolution (base × factor)
-- matches the tile's ground resolution at its zoom.

ALTER TABLE sonar_raster_tiles ADD COLUMN overview integer NOT NULL DEFAULT 1;
CREATE INDEX idx_sonar_raster_tiles_overview ON sonar_raster_tiles (survey_id, overview);

ALTER TABLE sonar_surveys ADD COLUMN base_pixel_size_m double precision NOT NULL DEFAULT 0;
