-- 0035_depth_surveys.up.sql
-- Depth/draft too-shallow check: a per-tenant uploaded bathymetric raster (postgis_raster),
-- plus two vector display layers (eelgrass, mooring blocks) imported from the survey.

CREATE EXTENSION IF NOT EXISTS postgis_raster;

-- Enable the GDAL GTiff driver at the DATABASE level so ST_FromGDALRaster can read uploaded
-- GeoTIFF bytes. ALTER DATABASE needs a literal name; resolve it dynamically so this works in
-- prod AND in each uniquely-named test DB. DB-level GUC ⇒ inherited by sessions opened AFTER
-- this migration.
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET postgis.gdal_enabled_drivers = %L', current_database(), 'GTiff');
  EXECUTE format('ALTER DATABASE %I SET postgis.enable_outdb_rasters = %L', current_database(), 'false');
END $$;

ALTER TABLE harbor_settings
  ADD COLUMN depth_safety_margin_m double precision NOT NULL DEFAULT 0.5;

-- Snapshot the applicant's draft at submit (mirrors vessel_loa_ft), so propose/grant size the
-- depth check from a frozen value — consistent with how LOA is snapshotted.
ALTER TABLE permit_applications
  ADD COLUMN vessel_draft_ft double precision;

-- One active survey per tenant (replace on re-upload).
CREATE TABLE depth_surveys (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name               text NOT NULL DEFAULT '',
    source_srid        integer NOT NULL,
    vertical_datum     text NOT NULL DEFAULT '',
    low_water_offset_m double precision NOT NULL DEFAULT 0,
    pixel_size_m       double precision,
    min_depth_m        double precision,
    max_depth_m        double precision,
    extent             geometry(Polygon,4326),
    created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_depth_surveys_tenant ON depth_surveys (tenant_id);
ALTER TABLE depth_surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE depth_surveys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON depth_surveys
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE depth_raster_tiles (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    survey_id  uuid NOT NULL REFERENCES depth_surveys(id) ON DELETE CASCADE,
    rast       raster NOT NULL
);
CREATE INDEX idx_depth_raster_tiles_conv ON depth_raster_tiles USING GIST (ST_ConvexHull(rast));
CREATE INDEX idx_depth_raster_tiles_tenant ON depth_raster_tiles (tenant_id);
ALTER TABLE depth_raster_tiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE depth_raster_tiles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON depth_raster_tiles
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE survey_vector_features (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    kind       text NOT NULL CHECK (kind IN ('eelgrass','mooring_block')),
    geom       geometry(Geometry,4326) NOT NULL,
    properties jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_survey_vector_features_geom ON survey_vector_features USING GIST (geom);
CREATE INDEX idx_survey_vector_features_kind ON survey_vector_features (tenant_id, kind);
ALTER TABLE survey_vector_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE survey_vector_features FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON survey_vector_features
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
