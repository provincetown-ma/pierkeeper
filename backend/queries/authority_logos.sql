-- Authority logos (#445): platform table (no tenant_id, no RLS).

-- name: LockAuthorityLogoSlot :exec
SELECT pg_advisory_xact_lock(hashtextextended('authority_logo|' || sqlc.arg('town_geoid')::text, 0));

-- name: InsertAuthorityLogo :one
INSERT INTO authority_logos (
  id, town_geoid, state, storage_key, content_type, byte_size, sha256, width, height,
  source_url, source_kind, linked_from_url,
  proposer_api_key_id, proposer_identity_id, proposer_name,
  reviewer_identity_id, reviewer_name, reviewed_at
)
VALUES (
  $1, $2, $3, $4, $5, $6, $7, sqlc.narg('width'), sqlc.narg('height'),
  sqlc.narg('source_url'), sqlc.narg('source_kind'), sqlc.narg('linked_from_url'),
  sqlc.narg('proposer_api_key_id'), sqlc.narg('proposer_identity_id'), $8,
  sqlc.narg('reviewer_identity_id'), $9, sqlc.narg('reviewed_at')
)
RETURNING *;

-- name: GetAuthorityLogoByID :one
SELECT * FROM authority_logos WHERE id = $1 AND town_geoid = $2;

-- name: GetApprovedAuthorityLogoByTown :one
SELECT * FROM authority_logos
WHERE town_geoid = $1 AND state = 'approved'
LIMIT 1;

-- name: GetProposedAuthorityLogoByTown :one
SELECT * FROM authority_logos
WHERE town_geoid = $1 AND state = 'proposed'
LIMIT 1;

-- name: LockApprovedAuthorityLogoByTown :one
SELECT * FROM authority_logos
WHERE town_geoid = $1 AND state = 'approved'
FOR UPDATE;

-- name: LockProposedAuthorityLogoByTown :one
SELECT * FROM authority_logos
WHERE town_geoid = $1 AND state = 'proposed'
FOR UPDATE;

-- name: TransitionAuthorityLogoState :one
UPDATE authority_logos
SET state = $2,
    rejection_reason = sqlc.narg('rejection_reason'),
    reviewer_identity_id = COALESCE(sqlc.narg('reviewer_identity_id'), reviewer_identity_id),
    reviewer_name = CASE WHEN sqlc.arg('set_reviewer')::boolean THEN $3 ELSE reviewer_name END,
    reviewed_at = CASE WHEN sqlc.arg('set_reviewer')::boolean THEN now() ELSE reviewed_at END,
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: SetTenantLogoURL :exec
UPDATE tenants
SET logo_url = sqlc.narg('logo_url')
WHERE id = $1;
