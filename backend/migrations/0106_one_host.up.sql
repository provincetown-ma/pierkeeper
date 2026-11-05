-- 0106_one_host.up.sql
-- One host, towns by path (docs/superpowers/specs/2026-11-05-one-host-towns-by-path-design.md).
-- 1. identity_memberships() stops joining tenant_domains and returns the slug only. Postgres
--    does not track the dependency of a LANGUAGE sql function body, so this MUST run before
--    the drop, or GET /auth/memberships fails at runtime.
DROP FUNCTION IF EXISTS identity_memberships(uuid);
CREATE FUNCTION identity_memberships(p_identity_id uuid)
RETURNS TABLE (tenant_id uuid, slug text, name text, role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.tenant_id, t.slug, t.name, u.role
  FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE u.identity_id = p_identity_id AND u.status = 'active'
  ORDER BY t.name;
$$;
REVOKE ALL ON FUNCTION identity_memberships(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity_memberships(uuid) TO harbor_app;

-- 2. A town's address is its slug under the one host. Hostnames are gone.
DROP TABLE IF EXISTS tenant_domains;

-- 3. One host, one session cookie: no cross-host handoff.
DROP TABLE IF EXISTS auth_handoff_tokens;
