-- Platform-realm tokens (super-admin claim/reset). No tenant_id, no RLS — mirrors
-- platform_admins being outside the tenant model. Security via token secrecy.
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
