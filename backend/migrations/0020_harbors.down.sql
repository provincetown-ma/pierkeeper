CREATE TABLE harbor_boundary (
    tenant_id  uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    geom       geometry(MultiPolygon,4326) NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE harbor_boundary ENABLE ROW LEVEL SECURITY;
ALTER TABLE harbor_boundary FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON harbor_boundary
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
-- collapse harbors back to one boundary per tenant (union)
INSERT INTO harbor_boundary (tenant_id, geom)
SELECT tenant_id, ST_Multi(ST_Union(geom)) FROM harbors GROUP BY tenant_id;
DROP TABLE harbors;
