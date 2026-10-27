-- All reads and writes run inside WithTenantTx. The uploader and context are separate
-- boundaries inside the municipality. Drafts never join public photo or timeline queries.

-- name: LockVesselPhotoDraftWriter :exec
SELECT pg_advisory_xact_lock(hashtextextended(sqlc.arg(lock_key)::text, 0));

-- name: GetVesselPhotoDraftForUploader :one
SELECT * FROM vessel_photo_drafts
WHERE id = sqlc.arg(id) AND vessel_id = sqlc.arg(vessel_id)
  AND uploader_identity_id = sqlc.arg(uploader_identity_id) AND source = sqlc.arg(source);

-- name: LockVesselPhotoDraftForUploader :one
SELECT * FROM vessel_photo_drafts
WHERE id = sqlc.arg(id) AND vessel_id = sqlc.arg(vessel_id)
  AND uploader_identity_id = sqlc.arg(uploader_identity_id) AND source = sqlc.arg(source)
FOR UPDATE;

-- name: CountVesselPhotoDraftsForUploader :one
SELECT count(*) FROM vessel_photo_drafts
WHERE uploader_identity_id = $1 AND committed_at IS NULL AND expires_at > now();

-- name: ReserveVesselPhotoDraft :one
INSERT INTO vessel_photo_drafts(id, tenant_id, vessel_id, uploader_identity_id, uploader_user_id, source,
  storage_key, thumb_storage_key, content_hash, content_type, size_bytes, width, height)
VALUES (sqlc.arg(id), sqlc.arg(tenant_id), sqlc.arg(vessel_id), sqlc.arg(uploader_identity_id), sqlc.narg(uploader_user_id), sqlc.arg(source),
  sqlc.arg(storage_key), sqlc.arg(thumb_storage_key), sqlc.arg(content_hash), sqlc.arg(content_type), sqlc.arg(size_bytes), sqlc.arg(width), sqlc.arg(height))
ON CONFLICT (id) DO NOTHING
RETURNING *;

-- name: InsertVesselPhotoDraftCancellation :exec
INSERT INTO vessel_photo_drafts(id, tenant_id, vessel_id, uploader_identity_id, source, cancelled_at, expires_at)
VALUES ($1, $2, $3, $4, $5, now(), now() + interval '10 minutes')
ON CONFLICT (id) DO NOTHING;

-- name: MarkVesselPhotoDraftReady :execrows
UPDATE vessel_photo_drafts SET ready_at = now()
WHERE id = sqlc.arg(id) AND uploader_identity_id = sqlc.arg(uploader_identity_id)
  AND cancelled_at IS NULL AND committed_at IS NULL AND expires_at > now();

-- name: CancelVesselPhotoDraft :one
UPDATE vessel_photo_drafts
SET cancelled_at = COALESCE(cancelled_at, now()), expires_at = LEAST(expires_at, now() + interval '10 minutes')
WHERE id = sqlc.arg(id) AND uploader_identity_id = sqlc.arg(uploader_identity_id) AND committed_at IS NULL
RETURNING *;

-- name: LockVesselPhotoDraftsToPromote :many
SELECT * FROM vessel_photo_drafts
WHERE id = ANY(sqlc.arg(ids)::uuid[]) AND vessel_id = sqlc.arg(vessel_id)
  AND uploader_identity_id = sqlc.arg(uploader_identity_id) AND source = sqlc.arg(source)
ORDER BY id FOR UPDATE;

-- name: CommitVesselPhotoDraft :execrows
UPDATE vessel_photo_drafts SET committed_at = now()
WHERE id = sqlc.arg(id) AND uploader_identity_id = sqlc.arg(uploader_identity_id)
  AND ready_at IS NOT NULL AND cancelled_at IS NULL AND committed_at IS NULL AND expires_at > now();

-- name: ListExpiredVesselPhotoDrafts :many
SELECT * FROM vessel_photo_drafts
WHERE committed_at IS NULL AND expires_at <= sqlc.arg(cutoff)::timestamptz
ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED;

-- name: DeleteExpiredVesselPhotoDraft :execrows
DELETE FROM vessel_photo_drafts WHERE id = sqlc.arg(id)
  AND committed_at IS NULL AND expires_at <= sqlc.arg(cutoff)::timestamptz;
