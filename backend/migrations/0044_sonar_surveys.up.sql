-- 0044_sonar_surveys.up.sql
-- Side-scan sonar imagery: a per-tenant uploaded RGB mosaic (postgis_raster), rendered as a
-- display-only map backdrop. Parallel to depth_surveys/depth_raster_tiles (migration 0035);
-- the GTiff + PNG GDAL drivers are already enabled DB-wide (0035/0036), so no GUC migration.

-- One active sonar survey per tenant (replace on re-upload).
CREATE TABLE sonar_surveys (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name        text NOT NULL DEFAULT '',
    source_srid integer NOT NULL,
    extent      geometry(Polygon,4326),
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sonar_surveys_tenant ON sonar_surveys (tenant_id);
ALTER TABLE sonar_surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE sonar_surveys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sonar_surveys
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE sonar_raster_tiles (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    survey_id uuid NOT NULL REFERENCES sonar_surveys(id) ON DELETE CASCADE,
    rast      raster NOT NULL
);
CREATE INDEX idx_sonar_raster_tiles_conv ON sonar_raster_tiles USING GIST (ST_ConvexHull(rast));
CREATE INDEX idx_sonar_raster_tiles_tenant ON sonar_raster_tiles (tenant_id);
ALTER TABLE sonar_raster_tiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE sonar_raster_tiles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sonar_raster_tiles
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
