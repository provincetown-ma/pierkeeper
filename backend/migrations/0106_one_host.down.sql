-- 0106_one_host.down.sql
-- Restore the hostnames table, the handoff tokens table and the 0051 shape of
-- identity_memberships(). The tables come back empty. The names match the schema snapshot.
CREATE TABLE tenant_domains (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  hostname    text NOT NULL UNIQUE,
  is_primary  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_tenant_domains_tenant_id ON tenant_domains (tenant_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_domains TO harbor_app;

CREATE TABLE auth_handoff_tokens (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash             text NOT NULL UNIQUE,
  identity_id            uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  tenant_id              uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  expires_at             timestamptz NOT NULL,
  used_at                timestamptz,
  test_login_grant       text NOT NULL DEFAULT '',
  test_login_expires_at  timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_handoff_tokens_identity_idx ON auth_handoff_tokens (identity_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON auth_handoff_tokens TO harbor_app;

DROP FUNCTION IF EXISTS identity_memberships(uuid);
CREATE FUNCTION identity_memberships(p_identity_id uuid)
RETURNS TABLE (tenant_id uuid, slug text, name text, role text, host text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.tenant_id, t.slug, t.name, u.role, d.hostname
  FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  JOIN tenant_domains d ON d.tenant_id = t.id AND d.is_primary
  WHERE u.identity_id = p_identity_id AND u.status = 'active'
  ORDER BY t.name;
$$;
REVOKE ALL ON FUNCTION identity_memberships(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity_memberships(uuid) TO harbor_app;
