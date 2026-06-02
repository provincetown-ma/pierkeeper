CREATE TABLE mooring_applications (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind            text NOT NULL CHECK (kind IN ('point','claim_existing','claim_box')),
    status          text NOT NULL DEFAULT 'submitted'
        CHECK (status IN ('submitted','under_review','approved','assigned','rejected','withdrawn')),
    requested_point geometry(Point,4326),
    claim_box_id    uuid REFERENCES claim_boxes(id) ON DELETE SET NULL,
    mooring_id      uuid REFERENCES moorings(id) ON DELETE SET NULL,
    note            text NOT NULL DEFAULT '',
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_mooring_applications_geom  ON mooring_applications USING GIST (requested_point);
CREATE INDEX idx_mooring_applications_tstat ON mooring_applications (tenant_id, status);
CREATE INDEX idx_mooring_applications_user  ON mooring_applications (user_id);
ALTER TABLE mooring_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_applications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_applications
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
