-- 0049_identity_tokens.up.sql
-- One-time, short-TTL, hashed tokens that hand a logged-in identity from the apex to a
-- tenant host (cookies are host-scoped, so a fresh host session is minted on arrival).
-- NOT RLS (created at apex, consumed at a tenant host — cross-tenant by nature).
CREATE TABLE auth_handoff_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash  text NOT NULL UNIQUE,
  identity_id uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_handoff_tokens_identity_idx ON auth_handoff_tokens (identity_id);

-- Identity-wide claim/email-verification/password-reset tokens. NOT RLS: a claim link must
-- work apex-wide (one claim covers every municipality), unlike the legacy tenant-scoped
-- auth_tokens. kind ∈ {set_password, email_verification}. Hashed at rest (#16).
CREATE TABLE identity_auth_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('set_password','email_verification')),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_auth_tokens_identity_idx ON identity_auth_tokens (identity_id);
