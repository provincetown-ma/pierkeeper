-- A town admin may change the contact details of a person only when the account has no record in
-- any other town (issue #15). users is FORCE RLS, so a town cannot see another town's rows. This
-- function answers only yes or no for the passed identity and reveals nothing else. Its owner
-- (the migration superuser) bypasses RLS. A record of any status counts, a deactivated one too.
CREATE FUNCTION identity_in_other_towns(p_identity_id uuid, p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM users u
    WHERE u.identity_id = p_identity_id AND u.tenant_id <> p_tenant_id
  );
$$;
REVOKE ALL ON FUNCTION identity_in_other_towns(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity_in_other_towns(uuid, uuid) TO harbor_app;
