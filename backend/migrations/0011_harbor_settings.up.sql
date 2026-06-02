CREATE TABLE harbor_settings (
    tenant_id                 uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    default_reserved_radius_m double precision NOT NULL DEFAULT 15,
    ownership_visibility      text NOT NULL DEFAULT 'occupancy_only'
        CHECK (ownership_visibility IN ('occupancy_only','owner_names_public','fully_hidden')),
    center_lng                double precision,
    center_lat                double precision,
    default_zoom              double precision NOT NULL DEFAULT 14,
    updated_at                timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE harbor_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE harbor_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON harbor_settings
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
