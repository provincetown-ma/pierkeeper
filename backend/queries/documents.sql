-- name: InsertDocument :one
INSERT INTO documents (identity_id, tenant_id, storage_key, original_filename, content_type, size_bytes, expiry_date)
VALUES ($1, sqlc.narg(tenant_id), $2, $3, $4, $5, sqlc.narg(expiry_date))
RETURNING *;

-- name: GetDocument :one
SELECT * FROM documents WHERE id = $1;

-- name: DeleteDocumentOwned :execrows
-- Owner-scoped delete, refused once finalized (part of an approved permit's record). The rows
-- affected disambiguate for the caller: 0 = not found / not the owner / already finalized.
DELETE FROM documents WHERE id = $1 AND identity_id = $2 AND finalized_at IS NULL;

-- name: FinalizeDocuments :exec
-- Lock the given documents (now part of an approved permit's record) so the owner can't delete
-- them. Idempotent; already-finalized rows are left untouched.
UPDATE documents SET finalized_at = now() WHERE id = ANY($1::uuid[]) AND finalized_at IS NULL;

-- name: ListDocumentsByOwner :many
SELECT * FROM documents WHERE identity_id = $1 ORDER BY created_at DESC;
