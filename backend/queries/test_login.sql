-- Only call after the deployment and reviewer gates pass.
-- Tenant rows remain inside WithTenantTx and forced RLS.
-- name: ListTestLoginTenantUsers :many
SELECT i.id, COALESCE(ie.email, '')::text AS email, COALESCE(i.display_name, '')::text AS display_name,
       u.role, i.is_platform_admin
FROM users u
JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE u.tenant_id = $1 AND u.status = 'active' AND i.status = 'active'
  AND (i.login_locked_until IS NULL OR i.login_locked_until <= now())
  AND i.password_hash IS NOT NULL AND i.password_hash <> ''
ORDER BY lower(COALESCE(i.display_name, '')), ie.email, i.id;

-- The apex has no tenant directory. Only platform admins appear there.
-- name: ListTestLoginPlatformUsers :many
SELECT i.id, COALESCE(ie.email, '')::text AS email, COALESCE(i.display_name, '')::text AS display_name
FROM identities i
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE i.is_platform_admin AND i.status = 'active'
  AND (i.login_locked_until IS NULL OR i.login_locked_until <= now())
  AND i.password_hash IS NOT NULL AND i.password_hash <> ''
ORDER BY lower(COALESCE(i.display_name, '')), ie.email, i.id;

-- People who only signed up: a claimed, active account with no record in any town. Sign-up makes
-- this state. identity_memberships() is SECURITY DEFINER, so it sees the records of all towns
-- (it returns active records). The users check inside the tenant transaction also excludes a
-- deactivated record in this town.
-- name: ListTestLoginSignedUpOnlyInTenant :many
SELECT i.id, COALESCE(ie.email, '')::text AS email, COALESCE(i.display_name, '')::text AS display_name
FROM identities i
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE i.status = 'active' AND NOT i.is_platform_admin
  AND (i.login_locked_until IS NULL OR i.login_locked_until <= now())
  AND i.password_hash IS NOT NULL AND i.password_hash <> ''
  AND NOT EXISTS (SELECT 1 FROM identity_memberships(i.id))
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u.identity_id = i.id)
ORDER BY lower(COALESCE(i.display_name, '')), ie.email, i.id;

-- name: ListTestLoginSignedUpOnlyAtRoot :many
SELECT i.id, COALESCE(ie.email, '')::text AS email, COALESCE(i.display_name, '')::text AS display_name
FROM identities i
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE i.status = 'active' AND NOT i.is_platform_admin
  AND (i.login_locked_until IS NULL OR i.login_locked_until <= now())
  AND i.password_hash IS NOT NULL AND i.password_hash <> ''
  AND NOT EXISTS (SELECT 1 FROM identity_memberships(i.id))
ORDER BY lower(COALESCE(i.display_name, '')), ie.email, i.id;
