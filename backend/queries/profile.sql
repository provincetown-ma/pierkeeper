-- name: ListProfileFields :many
SELECT id, field_key, label, field_type, requirement, options, config, position, built_in
FROM profile_fields ORDER BY position, created_at;

-- name: InsertProfileField :exec
INSERT INTO profile_fields (tenant_id, field_key, label, field_type, requirement, options, config, position, built_in)
VALUES (sqlc.arg(tenant_id), sqlc.arg(field_key), sqlc.arg(label), sqlc.arg(field_type), sqlc.arg(requirement), sqlc.arg(options), sqlc.arg(config), sqlc.arg(position), sqlc.arg(built_in));

-- name: DeleteProfileFields :exec
DELETE FROM profile_fields WHERE tenant_id = $1;

-- name: CountProfileFields :one
SELECT count(*) FROM profile_fields;

-- Profile VALUES are global (identity-owned) — read/written via the identity queries
-- (GetIdentityProfileValues / UpdateIdentityProfileValues / SetIdentityDisplayName in
-- queries/identities.sql). The old users.profile_values queries were removed with migration 0054.

-- name: ClearConditionalForHolder :many
UPDATE permits SET conditional = false WHERE holder_user_id = $1 AND conditional RETURNING id;
