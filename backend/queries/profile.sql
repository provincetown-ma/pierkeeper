-- name: ListProfileFields :many
SELECT id, field_key, label, field_type, requirement, options, position, built_in
FROM profile_fields ORDER BY position, created_at;

-- name: InsertProfileField :exec
INSERT INTO profile_fields (tenant_id, field_key, label, field_type, requirement, options, position, built_in)
VALUES (sqlc.arg(tenant_id), sqlc.arg(field_key), sqlc.arg(label), sqlc.arg(field_type), sqlc.arg(requirement), sqlc.arg(options), sqlc.arg(position), sqlc.arg(built_in));

-- name: DeleteProfileFields :exec
DELETE FROM profile_fields WHERE tenant_id = $1;

-- name: CountProfileFields :one
SELECT count(*) FROM profile_fields;

-- name: GetUserProfileValues :one
SELECT profile_values FROM users WHERE id = $1;

-- name: UpdateUserProfile :exec
UPDATE users
SET profile_values = sqlc.arg(profile_values),
    display_name   = COALESCE(sqlc.narg(display_name), display_name)
WHERE id = sqlc.arg(id);

-- name: ClearConditionalForHolder :exec
UPDATE permits SET conditional = false WHERE holder_user_id = $1 AND conditional;
