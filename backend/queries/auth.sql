-- Tenant memberships (users) run inside WithTenantTx, so RLS scopes them to the current tenant.
-- The credential, verification, display_name + global profile live on the joined identity
-- (migration 0054 dropped the dead users credential/profile columns).

-- name: GetUserByID :one
-- A membership + the identity-owned display_name/email_verified.
SELECT u.id, u.tenant_id, u.identity_id, COALESCE(ie.email, '')::text AS email, u.role, u.status,
       COALESCE(i.phone, '')::text AS phone, ie.verified_at AS email_verified_at, i.display_name, i.photo_updated_at
FROM users u
JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE u.id = $1;

-- name: CreateMembership :one
-- The unified-identity membership insert: links a global identity to a tenant. email is
-- denormalized from the identity; NULL for a person with no email. Runs inside WithTenantTx (users is RLS-forced).
INSERT INTO users (tenant_id, identity_id, email, role, status)
VALUES ($1, $2, $3, $4, 'active')
RETURNING id, tenant_id, identity_id, COALESCE(email, '')::text AS email, role, status;

-- name: PromoteToAdmin :one
-- Makes an existing record an active admin (a grant to a person who already has a record).
UPDATE users SET role = 'admin', status = 'active' WHERE id = $1
RETURNING id, tenant_id, identity_id, role, status;

-- name: DeactivateUser :execrows
-- 0 rows: no such member, or already deactivated (no change, so no feed row).
UPDATE users SET status = 'deactivated' WHERE id = $1 AND status <> 'deactivated';

-- name: ReactivateUser :execrows
-- 0 rows: no such member, or already active (no change, so no feed row).
UPDATE users SET status = 'active' WHERE id = $1 AND status <> 'active';

-- name: ListTenantAdmins :many
SELECT u.id, COALESCE(ie.email, '')::text AS email, u.role, u.status, ie.verified_at AS email_verified_at, i.display_name, u.created_at
FROM users u
JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE u.role = 'admin' ORDER BY u.created_at;

-- name: ListTenantUsers :many
-- All tenant users (RLS-scoped), optionally filtered by role, with a global vessel count.
-- role: 'all' (no filter), 'admin', or 'user'. display_name/email_verified come from the
-- identity; the vessel count is the person's identity's (global) vessels.
SELECT u.id, COALESCE(ie.email, '')::text AS email, u.role, u.status, ie.verified_at AS email_verified_at, i.display_name, i.photo_updated_at, u.created_at,
       COALESCE(i.phone, '')::text AS phone,
       COALESCE(vc.cnt, 0)::int AS vessel_count
FROM users u
JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
LEFT JOIN (SELECT identity_id, count(*) AS cnt FROM vessels GROUP BY identity_id) vc ON vc.identity_id = u.identity_id
WHERE (sqlc.arg(role)::text = 'all' OR u.role = sqlc.arg(role)::text)
ORDER BY u.created_at;
