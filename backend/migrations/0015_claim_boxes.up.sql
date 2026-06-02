CREATE TABLE claim_boxes (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name       text NOT NULL DEFAULT '',
    geom       geometry(Polygon,4326) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_claim_boxes_geom   ON claim_boxes USING GIST (geom);
CREATE INDEX idx_claim_boxes_tenant ON claim_boxes (tenant_id);
ALTER TABLE claim_boxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_boxes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claim_boxes
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
