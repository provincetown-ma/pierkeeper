-- Staff can record a customer's vessel here before any application or permit exists.
-- This is an explicit visibility root, not ownership: vessels remain identity-owned.
CREATE TABLE tenant_vessel_registrations (
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    vessel_id uuid NOT NULL REFERENCES vessels(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, vessel_id)
);
CREATE INDEX tenant_vessel_registrations_vessel_idx ON tenant_vessel_registrations (vessel_id);
ALTER TABLE tenant_vessel_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_vessel_registrations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_vessel_registrations
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- security_invoker is essential: every underlying read uses the caller's RLS scope.
-- Reuse this root for lists, detail, photos, conversations, insurance and certificates.
CREATE VIEW tenant_vessel_usage WITH (security_invoker = true) AS
    SELECT tenant_id, vessel_id FROM permit_applications WHERE vessel_id IS NOT NULL
    UNION
    SELECT tenant_id, vessel_id FROM tenant_vessel_registrations;
