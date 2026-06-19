-- 0053_vessels_insurance_global.up.sql
-- Finalize vessels + insurance_policies as GLOBAL (identity-owned). They are no longer
-- tenant-scoped: an HM sees them only through usage links (an application/permit at their tenant
-- that references the vessel), never via a tenant_id backstop. Backfill any identity_id created
-- during the additive window (0047/0048), enforce NOT NULL, drop RLS + the tenant/user scoping.
--
-- vessels keeps the origin tenant as **origin_tenant_id** (renamed from tenant_id): a vessel's
-- vessel_type belongs to the catalog of the tenant where it was created, and the OWNER's
-- edit-time schema validation reads that type's (RLS-scoped) schema under WithTenantTx(origin).
-- This is NOT an isolation column — HM visibility is purely the usage-link join.

-- vessels --------------------------------------------------------------------
UPDATE vessels v SET identity_id = u.identity_id
  FROM users u WHERE v.identity_id IS NULL AND u.id = v.user_id;
ALTER TABLE vessels ALTER COLUMN identity_id SET NOT NULL;
ALTER TABLE vessels DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON vessels;
DROP INDEX IF EXISTS idx_vessels_user;
ALTER TABLE vessels DROP COLUMN user_id;
ALTER TABLE vessels RENAME COLUMN tenant_id TO origin_tenant_id;
CREATE INDEX idx_vessels_identity ON vessels (identity_id);

-- insurance_policies ---------------------------------------------------------
UPDATE insurance_policies ip SET identity_id = u.identity_id
  FROM users u WHERE ip.identity_id IS NULL AND u.id = ip.user_id;
ALTER TABLE insurance_policies ALTER COLUMN identity_id SET NOT NULL;
ALTER TABLE insurance_policies DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_policies;
DROP INDEX IF EXISTS idx_insurance_policies_user;
ALTER TABLE insurance_policies DROP COLUMN user_id;
ALTER TABLE insurance_policies DROP COLUMN tenant_id;
CREATE INDEX idx_insurance_policies_identity ON insurance_policies (identity_id);
