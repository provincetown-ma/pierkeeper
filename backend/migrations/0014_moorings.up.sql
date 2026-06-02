CREATE TABLE moorings (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    geom              geometry(Point,4326) NOT NULL,
    reserved_radius_m double precision,
    status            text NOT NULL DEFAULT 'available'
        CHECK (status IN ('available','applied_for','assigned','inactive')),
    owner_user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
    label             text NOT NULL DEFAULT '',
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_moorings_geom   ON moorings USING GIST (geom);
CREATE INDEX idx_moorings_tenant ON moorings (tenant_id);
ALTER TABLE moorings ENABLE ROW LEVEL SECURITY;
ALTER TABLE moorings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON moorings
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
