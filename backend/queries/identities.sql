-- queries/identities.sql — the global identity (non-RLS; run via store.Queries()/WithTx).
-- An identity is one account per email across the whole platform: it owns the credential, the
-- super-admin capability, and the global applicant-profile values. The identity_auth_tokens
-- (claim/reset/verify) here are also non-RLS — a claim link covers every municipality at once.

-- name: GetIdentityByEmail :one
SELECT id, COALESCE(email, '')::text AS email, COALESCE(phone, '')::text AS phone, password_hash, email_verified_at, display_name, status, is_platform_admin
FROM identities WHERE email = sqlc.arg('email')::text;

-- name: GetIdentityForLogin :one
-- Lock the credential and its limit for the entire authentication transaction.
SELECT id, password_hash, status, failed_login_attempts, login_window_started_at, login_locked_until
FROM identities WHERE email = sqlc.arg('email')::text FOR UPDATE;

-- name: SetIdentityLoginAttempts :exec
UPDATE identities
SET failed_login_attempts = $2, login_window_started_at = $3, login_locked_until = $4
WHERE id = $1;

-- name: GetIdentityByID :one
SELECT id, COALESCE(email, '')::text AS email, COALESCE(phone, '')::text AS phone, password_hash, email_verified_at, display_name, status, is_platform_admin, photo_updated_at, admin_navigation_order
FROM identities WHERE id = $1;

-- name: CreateIdentity :one
-- email and phone are both optional, but one is required (identities_contact_check). Store NULL,
-- never an empty string. The caller passes a normalized E.164 phone.
INSERT INTO identities (email, phone, password_hash, display_name)
VALUES (sqlc.narg('email'), sqlc.narg('phone'), sqlc.arg('password_hash'), sqlc.arg('display_name'))
RETURNING id, COALESCE(email, '')::text AS email, COALESCE(phone, '')::text AS phone, password_hash, email_verified_at, display_name, status, is_platform_admin;

-- name: SetIdentityPassword :exec
UPDATE identities SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now())
    , failed_login_attempts = 0, login_window_started_at = NULL, login_locked_until = NULL
WHERE id = $1;

-- name: SetIdentityVerified :exec
UPDATE identities SET email_verified_at = now() WHERE id = $1;

-- name: SetIdentityPhone :exec
UPDATE identities SET phone = $2 WHERE id = $1;

-- name: SetIdentityEmail :execrows
-- Adds an email to an account that has none. Never changes an existing email.
UPDATE identities SET email = $2, email_verified_at = NULL WHERE id = $1 AND email IS NULL;

-- name: GetIdentityByPhoneInTown :many
-- Records in the current town with this phone. Run inside WithTenantTx: RLS limits it to the town.
SELECT u.id, COALESCE(i.display_name, '')::text AS name, u.identity_id
FROM users u JOIN identities i ON i.id = u.identity_id
WHERE i.phone = $1;

-- name: SetIdentityDisplayName :exec
UPDATE identities SET display_name = $2 WHERE id = $1;

-- name: GetIdentityProfileValues :one
-- The profile key "phone" is the account's phone: identities.phone wins over a legacy text value
-- left in profile_values.
SELECT (CASE WHEN phone IS NULL THEN profile_values
             ELSE profile_values || jsonb_build_object('phone', phone) END)::jsonb AS profile_values
FROM identities WHERE id = $1;

-- name: UpdateIdentityProfileValues :exec
UPDATE identities SET profile_values = $2 WHERE id = $1;

-- NOTE: the cross-tenant membership read for the apex chooser does NOT live here — `users` is
-- FORCE RLS and sqlc's analyzer can't infer columns from the SECURITY DEFINER identity_memberships()
-- table-function (and Postgres rejects a column-def list for a RETURNS TABLE function). It is a
-- hand-written pgx query in internal/auth (Service.ListMemberships) calling identity_memberships($1).

-- name: GetMembership :one
-- The membership (if any) for an identity at a tenant. Filters on tenant_id too so it is
-- correct whether or not it runs inside WithTenantTx.
SELECT u.id, u.tenant_id, u.identity_id, COALESCE(i.email, '')::text AS email, u.role, u.status, u.permissions
FROM users u JOIN identities i ON i.id = u.identity_id
WHERE u.identity_id = $1 AND u.tenant_id = $2;

-- name: ListKnownMunicipalities :many
-- Public directory for the root chooser's empty state: every municipality, by slug. Non-RLS.
SELECT name, slug FROM tenants ORDER BY name;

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

-- name: IdentityInOtherTowns :one
-- True when the identity has a record in a town other than the current one. users is FORCE RLS,
-- so the answer comes from a SECURITY DEFINER function (migration 0114).
SELECT identity_in_other_towns(sqlc.arg(identity_id)::uuid, sqlc.arg(tenant_id)::uuid)::boolean AS in_other_towns;
