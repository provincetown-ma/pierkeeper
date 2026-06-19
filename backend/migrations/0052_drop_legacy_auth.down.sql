-- 0052_drop_legacy_auth.down.sql — recreate the legacy auth tables (shape only; data not
-- restored — the unified-identity collapse is not reversible). Mirrors 0007/0009/0010. Recreated
-- before 0050.down runs (reverse order), so platform_admins exists when the audit FK is repointed
-- back to it.
CREATE TABLE platform_admins (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email             text NOT NULL UNIQUE,
    password_hash     text,
    display_name      text,
    email_verified_at timestamptz,
    status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deactivated')),
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_tokens (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id     uuid NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
    kind        text NOT NULL CHECK (kind IN ('email_verification','set_password')),
    token_hash  text NOT NULL,
    expires_at  timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_auth_tokens_lookup ON auth_tokens (token_hash);
CREATE INDEX idx_auth_tokens_tenant ON auth_tokens (tenant_id);
ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON auth_tokens
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE platform_auth_tokens (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    platform_admin_id uuid NOT NULL REFERENCES platform_admins(id) ON DELETE CASCADE,
    kind              text NOT NULL CHECK (kind IN ('email_verification','set_password')),
    token_hash        text NOT NULL,
    expires_at        timestamptz NOT NULL,
    consumed_at       timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_platform_auth_tokens_lookup ON platform_auth_tokens (token_hash);
