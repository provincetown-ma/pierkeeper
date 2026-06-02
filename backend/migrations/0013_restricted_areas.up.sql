CREATE TABLE restricted_areas (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name       text NOT NULL DEFAULT '',
    geom       geometry(Polygon,4326) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_restricted_areas_geom   ON restricted_areas USING GIST (geom);
CREATE INDEX idx_restricted_areas_tenant ON restricted_areas (tenant_id);
ALTER TABLE restricted_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE restricted_areas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON restricted_areas
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
