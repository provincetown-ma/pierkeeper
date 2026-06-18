-- 0051_identity_memberships_fn.up.sql
-- Cross-tenant read of an identity's memberships for the apex chooser. `users` is FORCE RLS and
-- the app role (harbor_app) is NOBYPASSRLS, so it cannot read users across tenants on the plain
-- pool — and outside a tenant tx the RLS policy even errors casting the empty app.current_tenant_id
-- GUC to uuid. A SECURITY DEFINER function owned by the (superuser) migration role bypasses RLS,
-- and is SAFE because it returns ONLY the rows for the passed identity_id (a person seeing their
-- own memberships is not a tenant-isolation concern). Locked down: EXECUTE granted to harbor_app
-- only; search_path pinned.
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
