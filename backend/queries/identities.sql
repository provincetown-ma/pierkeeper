-- queries/identities.sql — the global identity (non-RLS; run via store.Queries()/WithTx).
-- An identity is one account per email across the whole platform: it owns the credential, the
-- super-admin capability, and the global applicant-profile values. The identity_auth_tokens
-- (claim/reset/verify) here are also non-RLS — a claim link covers every municipality at once.

-- name: GetIdentityByEmail :one
SELECT id, email, password_hash, email_verified_at, display_name, status, is_platform_admin
FROM identities WHERE email = $1;

-- name: GetIdentityByID :one
SELECT id, email, password_hash, email_verified_at, display_name, status, is_platform_admin
FROM identities WHERE id = $1;

-- name: CreateIdentity :one
INSERT INTO identities (email, password_hash, display_name)
VALUES ($1, $2, $3)
RETURNING id, email, password_hash, email_verified_at, display_name, status, is_platform_admin;

-- name: SetIdentityPassword :exec
UPDATE identities SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now())
WHERE id = $1;

-- name: SetIdentityVerified :exec
UPDATE identities SET email_verified_at = now() WHERE id = $1;

-- name: SetIdentityDisplayName :exec
UPDATE identities SET display_name = $2 WHERE id = $1;

-- name: GetIdentityProfileValues :one
SELECT profile_values FROM identities WHERE id = $1;

-- name: UpdateIdentityProfileValues :exec
UPDATE identities SET profile_values = $2 WHERE id = $1;

-- name: ListMembershipsForIdentity :many
-- All NAVIGABLE tenant memberships for a global identity (tenant name/slug + primary host),
-- for the apex chooser. Non-RLS (cross-tenant) — run via store.Queries(). A tenant with NO
-- primary domain is EXCLUDED (the inner join on the primary domain drops it) — the chooser
-- can't hand off to a hostless tenant, so it must not appear as a navigable card.
SELECT u.tenant_id, t.slug, t.name, u.role, d.hostname AS host
FROM users u
JOIN tenants t ON t.id = u.tenant_id
JOIN tenant_domains d ON d.tenant_id = t.id AND d.is_primary
WHERE u.identity_id = $1 AND u.status = 'active'
ORDER BY t.name;

-- name: GetMembership :one
-- The membership (if any) for an identity at a tenant. Filters on tenant_id too so it is
-- correct whether or not it runs inside WithTenantTx.
SELECT id, tenant_id, identity_id, email, role, status
FROM users WHERE identity_id = $1 AND tenant_id = $2;

-- name: ListKnownMunicipalities :many
-- Public directory for the apex chooser's empty state: every tenant with a primary host.
-- Hostless tenants are excluded (can't be visited). Non-RLS.
SELECT t.name, d.hostname AS host
FROM tenants t
JOIN tenant_domains d ON d.tenant_id = t.id AND d.is_primary
ORDER BY t.name;

-- name: InsertIdentityAuthToken :exec
INSERT INTO identity_auth_tokens (identity_id, kind, token_hash, expires_at)
VALUES ($1, $2, $3, $4);

-- name: ConsumeIdentityAuthToken :one
UPDATE identity_auth_tokens SET consumed_at = now()
WHERE token_hash = $1 AND kind = $2 AND consumed_at IS NULL AND expires_at > now()
RETURNING identity_id;
