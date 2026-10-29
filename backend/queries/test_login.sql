-- Only call after the deployment and reviewer gates pass.
-- Tenant rows remain inside WithTenantTx and forced RLS.
-- name: ListTestLoginTenantUsers :many
SELECT i.id, i.email, COALESCE(i.display_name, '')::text AS display_name,
       u.role, i.is_platform_admin
FROM users u JOIN identities i ON i.id = u.identity_id
WHERE u.tenant_id = $1 AND u.status = 'active' AND i.status = 'active'
  AND (i.login_locked_until IS NULL OR i.login_locked_until <= now())
  AND i.password_hash IS NOT NULL AND i.password_hash <> ''
ORDER BY lower(COALESCE(i.display_name, '')), i.email, i.id;

-- The apex has no tenant directory. Only platform admins appear there.
-- name: ListTestLoginPlatformUsers :many
SELECT id, email, COALESCE(display_name, '')::text AS display_name
FROM identities
WHERE is_platform_admin AND status = 'active'
  AND (login_locked_until IS NULL OR login_locked_until <= now())
  AND password_hash IS NOT NULL AND password_hash <> ''
ORDER BY lower(COALESCE(display_name, '')), email, id;
