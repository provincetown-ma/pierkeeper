-- Platform-level audit trail for super-admin mutations (municipality lifecycle, etc.).
-- Platform table: NO RLS (like platform_admins/tenants) — it spans all tenants and is
-- only ever read/written in the platform realm.
CREATE TABLE platform_audit_log (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_admin_id uuid REFERENCES platform_admins(id) ON DELETE SET NULL,
    actor_email    text NOT NULL,                 -- snapshot (stable if the admin is later removed)
    action         text NOT NULL,                 -- e.g. tenant.create, tenant.update, tenant.domain.add
    tenant_id      uuid REFERENCES tenants(id) ON DELETE SET NULL,
    detail         jsonb NOT NULL DEFAULT '{}',   -- action payload / before-after
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_platform_audit_log_tenant_id ON platform_audit_log(tenant_id);
CREATE INDEX idx_platform_audit_log_created_at ON platform_audit_log(created_at DESC);
