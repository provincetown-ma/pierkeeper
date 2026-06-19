-- 0053_vessels_insurance_global.down.sql — shape-reversible (lossy): re-add the tenant/user
-- scoping + RLS. user_id is best-effort backfilled from the identity's membership and left
-- nullable (the global→tenant remap can't be guaranteed), so it is not re-marked NOT NULL.

-- vessels --------------------------------------------------------------------
ALTER TABLE vessels RENAME COLUMN origin_tenant_id TO tenant_id;
ALTER TABLE vessels ADD COLUMN user_id uuid REFERENCES users(id) ON DELETE CASCADE;
UPDATE vessels v SET user_id = (
  SELECT u.id FROM users u WHERE u.identity_id = v.identity_id AND u.tenant_id = v.tenant_id LIMIT 1);
DROP INDEX IF EXISTS idx_vessels_identity;
CREATE INDEX idx_vessels_user ON vessels (user_id);
ALTER TABLE vessels ALTER COLUMN identity_id DROP NOT NULL;
ALTER TABLE vessels ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessels FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessels
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- insurance_policies ---------------------------------------------------------
ALTER TABLE insurance_policies ADD COLUMN tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE insurance_policies ADD COLUMN user_id uuid REFERENCES users(id) ON DELETE CASCADE;
UPDATE insurance_policies ip SET
  user_id   = (SELECT u.id        FROM users u WHERE u.identity_id = ip.identity_id LIMIT 1),
  tenant_id = (SELECT u.tenant_id FROM users u WHERE u.identity_id = ip.identity_id LIMIT 1);
DROP INDEX IF EXISTS idx_insurance_policies_identity;
CREATE INDEX idx_insurance_policies_user ON insurance_policies (user_id);
ALTER TABLE insurance_policies ALTER COLUMN identity_id DROP NOT NULL;
ALTER TABLE insurance_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON insurance_policies
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
