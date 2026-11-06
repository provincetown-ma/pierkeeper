-- identity_memberships() also returns has_activity: the identity holds a permit (any status) or
-- an application (any status) in that town. The root map frames those towns (spec 2026-11-06,
-- section 5). permits and permit_applications force row-level security. The function's owner
-- (the migration superuser) bypasses it, and the function returns only the passed identity's
-- rows, so it stays safe. A RETURNS TABLE change needs DROP, not CREATE OR REPLACE.
-- The old Go code selects named columns, so it keeps working while the new code deploys.
DROP FUNCTION IF EXISTS identity_memberships(uuid);
CREATE FUNCTION identity_memberships(p_identity_id uuid)
RETURNS TABLE (tenant_id uuid, slug text, name text, role text, has_activity boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.tenant_id, t.slug, t.name, u.role,
         EXISTS (SELECT 1 FROM permits p
                  WHERE p.tenant_id = u.tenant_id AND p.holder_user_id = u.id)
      OR EXISTS (SELECT 1 FROM permit_applications a
                  WHERE a.tenant_id = u.tenant_id AND a.user_id = u.id)
  FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE u.identity_id = p_identity_id AND u.status = 'active'
  ORDER BY t.name;
$$;
REVOKE ALL ON FUNCTION identity_memberships(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity_memberships(uuid) TO harbor_app;
