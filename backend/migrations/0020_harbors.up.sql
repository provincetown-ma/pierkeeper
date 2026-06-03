-- Multiple named harbors per municipality (e.g. West Neck, Coecles, Deering). Replaces
-- the single-boundary-per-tenant model; existing boundaries migrate to a "Main Harbor".
CREATE TABLE harbors (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name       text NOT NULL DEFAULT 'Main Harbor',
    geom       geometry(MultiPolygon, 4326) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_harbors_geom   ON harbors USING GIST (geom);
CREATE INDEX idx_harbors_tenant ON harbors (tenant_id);
ALTER TABLE harbors ENABLE ROW LEVEL SECURITY;
ALTER TABLE harbors FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON harbors
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Migrate each tenant's existing single boundary into a harbor (runs as superuser).
INSERT INTO harbors (tenant_id, name, geom)
SELECT tenant_id, 'Main Harbor', geom FROM harbor_boundary;

DROP TABLE harbor_boundary;
