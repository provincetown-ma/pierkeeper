-- queries/attachments.sql — tenant-scoped attachments (FORCE RLS; run inside WithTenantTx).

-- name: CreateAttachment :one
INSERT INTO attachments (
    id, tenant_id, entity_type, entity_id, scope, caption,
    storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
RETURNING id, tenant_id, entity_type, entity_id, scope, caption, storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id, created_at, removed_at;

-- name: GetAttachment :one
SELECT id, tenant_id, entity_type, entity_id, scope, caption, storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id, created_at, removed_at
FROM attachments
WHERE id = $1 AND removed_at IS NULL;

-- name: GetArchivedAttachment :one
SELECT id, tenant_id, entity_type, entity_id, scope, caption, storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id, created_at, removed_at
FROM attachments
WHERE id = $1 AND removed_at IS NOT NULL;

-- name: ListAttachmentsForEntity :many
SELECT id, tenant_id, entity_type, entity_id, scope, caption, storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id, created_at, removed_at
FROM attachments
WHERE entity_type = $1 AND entity_id = $2 AND removed_at IS NULL
ORDER BY created_at ASC, id ASC;

-- name: ListArchivedAttachmentsForEntity :many
SELECT id, tenant_id, entity_type, entity_id, scope, caption, storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id, created_at, removed_at
FROM attachments
WHERE entity_type = $1 AND entity_id = $2 AND removed_at IS NOT NULL
ORDER BY removed_at DESC, id DESC;

-- name: ListAttachmentsByEntityType :many
SELECT id, tenant_id, entity_type, entity_id, scope, caption, storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id, created_at, removed_at
FROM attachments
WHERE entity_type = $1 AND removed_at IS NULL
ORDER BY created_at ASC, id ASC;

-- name: UpdateAttachmentMeta :one
UPDATE attachments
SET scope = COALESCE(sqlc.narg(scope)::text, scope),
    caption = COALESCE(sqlc.narg(caption)::text, caption)
WHERE id = sqlc.arg(id) AND removed_at IS NULL
RETURNING id, tenant_id, entity_type, entity_id, scope, caption, storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id, created_at, removed_at;

-- name: DeleteAttachment :one
UPDATE attachments
SET removed_at = now()
WHERE id = $1 AND removed_at IS NULL
RETURNING id, tenant_id, entity_type, entity_id, scope, caption, storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id, created_at, removed_at;

-- name: RestoreAttachment :one
UPDATE attachments
SET removed_at = NULL
WHERE id = $1 AND removed_at IS NOT NULL
RETURNING id, tenant_id, entity_type, entity_id, scope, caption, storage_key, thumb_storage_key, content_type, size_bytes, width, height, uploaded_by_identity_id, created_at, removed_at;
