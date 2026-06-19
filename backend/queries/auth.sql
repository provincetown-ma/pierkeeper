-- Tenant-realm queries (GetUserByEmail/GetUserByID/ListTenantAdmins/Create/Set...
-- /token consume) run inside WithTenantTx, so RLS scopes them to the current tenant.
-- Platform queries run on the plain pool (platform_admins/platform tokens are not RLS'd).

-- name: GetUserByEmail :one
SELECT id, tenant_id, email, role, status, password_hash, email_verified_at, display_name
FROM users WHERE email = $1;

-- name: GetUserByID :one
SELECT id, tenant_id, identity_id, email, role, status, password_hash, email_verified_at, display_name
FROM users WHERE id = $1;

-- name: CreateUserAccount :one
INSERT INTO users (tenant_id, email, role, status, password_hash, display_name)
VALUES ($1, $2, $3, 'active', $4, $5)
RETURNING id, tenant_id, email, role, status, password_hash, email_verified_at, display_name;

-- name: CreateMembership :one
-- The unified-identity membership insert: links a global identity to a tenant. email is
-- denormalized from the identity. Runs inside WithTenantTx (users is RLS-forced).
INSERT INTO users (tenant_id, identity_id, email, role, status)
VALUES ($1, $2, $3, $4, 'active')
RETURNING id, tenant_id, identity_id, email, role, status;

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

-- name: ListTenantUsers :many
-- All tenant users (RLS-scoped), optionally filtered by role, with a vessel count.
-- role: 'all' (no filter), 'admin', or 'user'. The platform console keeps using the
-- admins-only ListTenantAdmins; this powers the broadened /admin/users directory.
-- Vessels are global (identity-owned), so the per-user vessel count is the count of that
-- person's identity's vessels (joined by identity_id, not the dropped vessels.user_id).
SELECT u.id, u.email, u.role, u.status, u.email_verified_at, u.display_name, u.created_at,
       COALESCE(vc.cnt, 0)::int AS vessel_count
FROM users u
LEFT JOIN (SELECT identity_id, count(*) AS cnt FROM vessels GROUP BY identity_id) vc ON vc.identity_id = u.identity_id
WHERE (sqlc.arg(role)::text = 'all' OR u.role = sqlc.arg(role)::text)
ORDER BY u.created_at;

-- The legacy platform_admins / auth_tokens / platform_auth_tokens queries were removed in the
-- unified-identity rework (migration 0052 dropped those tables). The credential, super-admin
-- capability, and claim/reset/verify tokens now live on identities + identity_auth_tokens
-- (queries/identities.sql).
