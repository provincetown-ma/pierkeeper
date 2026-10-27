-- queries/identities.sql — the global identity (non-RLS; run via store.Queries()/WithTx).
-- An identity is one account per email across the whole platform: it owns the credential, the
-- super-admin capability, and the global applicant-profile values. The identity_auth_tokens
-- (claim/reset/verify) here are also non-RLS — a claim link covers every municipality at once.

-- name: GetIdentityByEmail :one
SELECT id, email, password_hash, email_verified_at, display_name, status, is_platform_admin
FROM identities WHERE email = $1;

-- name: GetIdentityForLogin :one
-- Lock the credential and its limit for the entire authentication transaction.
SELECT id, password_hash, status, failed_login_attempts, login_window_started_at, login_locked_until
FROM identities WHERE email = $1 FOR UPDATE;

-- name: SetIdentityLoginAttempts :exec
UPDATE identities
SET failed_login_attempts = $2, login_window_started_at = $3, login_locked_until = $4
WHERE id = $1;

-- name: GetIdentityByID :one
SELECT id, email, password_hash, email_verified_at, display_name, status, is_platform_admin, photo_updated_at, admin_navigation_order
FROM identities WHERE id = $1;

-- name: CreateIdentity :one
INSERT INTO identities (email, password_hash, display_name)
VALUES ($1, $2, $3)
RETURNING id, email, password_hash, email_verified_at, display_name, status, is_platform_admin;

-- name: SetIdentityPassword :exec
UPDATE identities SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now())
    , failed_login_attempts = 0, login_window_started_at = NULL, login_locked_until = NULL
WHERE id = $1;

-- name: SetIdentityVerified :exec
UPDATE identities SET email_verified_at = now() WHERE id = $1;

-- name: SetIdentityDisplayName :exec
UPDATE identities SET display_name = $2 WHERE id = $1;

-- name: GetIdentityProfileValues :one
SELECT profile_values FROM identities WHERE id = $1;

-- name: UpdateIdentityProfileValues :exec
UPDATE identities SET profile_values = $2 WHERE id = $1;

-- NOTE: the cross-tenant membership read for the apex chooser does NOT live here — `users` is
-- FORCE RLS and sqlc's analyzer can't infer columns from the SECURITY DEFINER identity_memberships()
-- table-function (and Postgres rejects a column-def list for a RETURNS TABLE function). It is a
-- hand-written pgx query in internal/auth (Service.ListMemberships) calling identity_memberships($1).

-- name: GetMembership :one
-- The membership (if any) for an identity at a tenant. Filters on tenant_id too so it is
-- correct whether or not it runs inside WithTenantTx.
SELECT id, tenant_id, identity_id, email, role, status, permissions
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

-- The person's profile photo (migration 0085): the keys of the original and the thumbnail in
-- the object store, and when it was last set (the ETag / cache-busting value).
-- name: GetIdentityPhoto :one
SELECT photo_key, photo_thumb_key, photo_content_type, photo_updated_at FROM identities WHERE id = $1;

-- name: SetIdentityPhoto :one
UPDATE identities SET photo_key = $2, photo_thumb_key = $3, photo_content_type = $4, photo_updated_at = now()
WHERE id = $1 RETURNING photo_updated_at;

-- name: ClearIdentityPhoto :exec
UPDATE identities SET photo_key = '', photo_thumb_key = '', photo_content_type = '', photo_updated_at = NULL
WHERE id = $1;

-- name: SetIdentityAdminNavigation :execrows
UPDATE identities SET admin_navigation_order = $2
WHERE id = $1 AND admin_navigation_order IS DISTINCT FROM $2;
