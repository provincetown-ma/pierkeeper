-- Tenant-realm queries (GetUserByEmail/GetUserByID/ListTenantAdmins/Create/Set...
-- /token consume) run inside WithTenantTx, so RLS scopes them to the current tenant.
-- Platform queries run on the plain pool (platform_admins/platform tokens are not RLS'd).

-- name: GetUserByEmail :one
SELECT id, tenant_id, email, role, status, password_hash, email_verified_at, display_name
FROM users WHERE email = $1;

-- name: GetUserByID :one
SELECT id, tenant_id, email, role, status, password_hash, email_verified_at, display_name
FROM users WHERE id = $1;

-- name: CreateUserAccount :one
INSERT INTO users (tenant_id, email, role, status, password_hash, display_name)
VALUES ($1, $2, $3, 'active', $4, $5)
RETURNING id, tenant_id, email, role, status, password_hash, email_verified_at, display_name;

-- name: SetUserPassword :exec
UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now())
WHERE id = $1;

-- name: SetUserVerified :exec
UPDATE users SET email_verified_at = now() WHERE id = $1;

-- name: DeactivateUser :exec
UPDATE users SET status = 'deactivated' WHERE id = $1;

-- name: ReactivateUser :exec
UPDATE users SET status = 'active' WHERE id = $1;

-- name: ListTenantAdmins :many
SELECT id, email, role, status, email_verified_at, display_name, created_at
FROM users WHERE role = 'admin' ORDER BY created_at;

-- name: GetPlatformAdminByEmail :one
SELECT id, email, status, password_hash, email_verified_at, display_name
FROM platform_admins WHERE email = $1;

-- name: GetPlatformAdminByID :one
SELECT id, email, status, password_hash, email_verified_at, display_name
FROM platform_admins WHERE id = $1;

-- name: SetPlatformAdminPassword :exec
UPDATE platform_admins SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now())
WHERE id = $1;

-- name: InsertAuthToken :exec
INSERT INTO auth_tokens (tenant_id, user_id, kind, token_hash, expires_at)
VALUES ($1, $2, $3, $4, $5);

-- name: ConsumeAuthToken :one
UPDATE auth_tokens SET consumed_at = now()
WHERE token_hash = $1 AND kind = $2 AND consumed_at IS NULL AND expires_at > now()
RETURNING user_id, tenant_id;

-- name: InsertPlatformAuthToken :exec
INSERT INTO platform_auth_tokens (platform_admin_id, kind, token_hash, expires_at)
VALUES ($1, $2, $3, $4);

-- name: ConsumePlatformAuthToken :one
UPDATE platform_auth_tokens SET consumed_at = now()
WHERE token_hash = $1 AND kind = $2 AND consumed_at IS NULL AND expires_at > now()
RETURNING platform_admin_id;
