-- Restore the 0106 shape of identity_memberships(): four columns, no has_activity.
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
