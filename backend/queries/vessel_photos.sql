-- Vessel photos are GLOBAL (see migration 0084). ONE visibility rule, in SQL here and in Go
-- (vessels.photoVisibleTo): the owner sees owner photos and shared harbormaster photos; a
-- harbormaster at municipality T sees owner photos and T's own photos. The harbormaster
-- reaches a vessel only through the usage-link (VesselUsedAtTenant).

-- name: VesselUsedAtTenant :one
-- The single-vessel usage-link: the vessel is on an application or a permit here. Run inside
-- WithTenantTx (RLS roots it). Removed vessels count.
SELECT EXISTS (
  SELECT 1 FROM tenant_vessel_usage WHERE vessel_id = sqlc.arg(vessel_id)
) AS used;

-- name: GetVesselForTenant :one
-- The harbormaster's vessel read (after VesselUsedAtTenant). owner_member_id is the owner's
-- membership HERE (RLS returns this municipality's users row, one per identity), null for a
-- non-member.
SELECT v.id, v.identity_id, v.vessel_type_id, v.vessel_type_name AS type_name, v.name, v.length_ft,
       v.commercial, v.insurance_policy_id, v.field_values, v.created_at, v.hero_photo_id, v.removed_at,
       COALESCE(ie.email, '')::text AS owner_email, COALESCE(NULLIF(i.display_name, ''), i.phone) AS owner_name,
       COALESCE(NULLIF(i.phone, ''), i.profile_values->>'phone', '')::text AS owner_phone,
       u.id AS owner_member_id
FROM vessels v
LEFT JOIN identities i ON i.id = v.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
LEFT JOIN users u ON u.identity_id = v.identity_id
WHERE v.id = $1;

-- name: RemoveVessel :execrows
-- The owner's soft remove. Guarded so a second remove updates 0 rows.
UPDATE vessels SET removed_at = now(), updated_at = now()
WHERE id = $1 AND identity_id = $2 AND removed_at IS NULL;

-- name: SetVesselHero :exec
UPDATE vessels SET hero_photo_id = sqlc.narg(photo_id), updated_at = now() WHERE id = sqlc.arg(id);

-- name: ClearVesselHeroIfPhoto :exec
UPDATE vessels SET hero_photo_id = NULL, updated_at = now()
WHERE id = sqlc.arg(vessel_id) AND hero_photo_id = sqlc.arg(photo_id);

-- name: InsertVesselPhoto :one
-- The id is chosen by the caller so the storage keys carry it.
INSERT INTO vessel_photos (id, vessel_id, source, tenant_id, uploader_identity_id, uploader_user_id, shared_with_owner,
  storage_key, thumb_storage_key, content_type, size_bytes, width, height, caption)
VALUES (sqlc.arg(id), sqlc.arg(vessel_id), sqlc.arg(source), sqlc.narg(tenant_id), sqlc.narg(uploader_identity_id), sqlc.narg(uploader_user_id),
  sqlc.arg(shared_with_owner), sqlc.arg(storage_key), sqlc.arg(thumb_storage_key), sqlc.arg(content_type),
  sqlc.arg(size_bytes), sqlc.arg(width), sqlc.arg(height), sqlc.arg(caption))
RETURNING id, created_at;

-- name: GetVesselPhoto :one
-- Unscoped by viewer: the service applies photoVisibleTo.
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.uploader_identity_id, p.uploader_user_id, p.shared_with_owner,
       p.storage_key, p.thumb_storage_key, p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at,
       t.name AS municipality_name
FROM vessel_photos p LEFT JOIN tenants t ON t.id = p.tenant_id
WHERE p.id = sqlc.arg(id) AND p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NULL;

-- name: GetArchivedVesselPhoto :one
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.uploader_identity_id, p.uploader_user_id, p.shared_with_owner,
       p.storage_key, p.thumb_storage_key, p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at, p.removed_at,
       t.name AS municipality_name
FROM vessel_photos p LEFT JOIN tenants t ON t.id = p.tenant_id
WHERE p.id = sqlc.arg(id) AND p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NOT NULL;

-- name: GetVesselPhotoForTenant :one
-- The same row with the uploader's name; run inside WithTenantTx (RLS yields this
-- municipality's users row, which only this municipality's photos have).
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.uploader_identity_id, p.uploader_user_id, p.shared_with_owner,
       p.storage_key, p.thumb_storage_key, p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at,
       t.name AS municipality_name,
       COALESCE(NULLIF(ui.display_name, ''), ui_e.email, ui.phone, '')::text AS uploaded_by_name
FROM vessel_photos p
LEFT JOIN tenants t ON t.id = p.tenant_id
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = CASE WHEN p.source = 'harbormaster' THEN COALESCE(p.uploader_identity_id, u.identity_id) ELSE u.identity_id END
LEFT JOIN identity_emails ui_e ON ui_e.identity_id = ui.id AND ui_e.is_primary
WHERE p.id = sqlc.arg(id) AND p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NULL;

-- name: GetArchivedVesselPhotoForTenant :one
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.uploader_identity_id, p.uploader_user_id, p.shared_with_owner,
       p.storage_key, p.thumb_storage_key, p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at, p.removed_at,
       t.name AS municipality_name,
       COALESCE(NULLIF(ui.display_name, ''), ui_e.email, ui.phone, '')::text AS uploaded_by_name
FROM vessel_photos p
LEFT JOIN tenants t ON t.id = p.tenant_id
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = CASE WHEN p.source = 'harbormaster' THEN COALESCE(p.uploader_identity_id, u.identity_id) ELSE u.identity_id END
LEFT JOIN identity_emails ui_e ON ui_e.identity_id = ui.id AND ui_e.is_primary
WHERE p.id = sqlc.arg(id) AND p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NOT NULL;

-- name: ListVesselPhotosForOwner :many
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, t.name AS municipality_name
FROM vessel_photos p LEFT JOIN tenants t ON t.id = p.tenant_id
WHERE p.vessel_id = $1 AND p.removed_at IS NULL AND (p.source = 'owner' OR p.shared_with_owner)
ORDER BY p.created_at DESC, p.id DESC;

-- name: ListVesselPhotosForOwnerPage :many
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, t.name AS municipality_name
FROM vessel_photos p LEFT JOIN tenants t ON t.id = p.tenant_id
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NULL AND (p.source = 'owner' OR p.shared_with_owner)
ORDER BY p.created_at DESC, p.id DESC
LIMIT sqlc.arg(page_limit) OFFSET sqlc.arg(page_offset);

-- name: CountVisibleVesselPhotosForOwner :one
SELECT count(*) FROM vessel_photos p
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NULL AND (p.source = 'owner' OR p.shared_with_owner);

-- name: ListArchivedVesselPhotosForOwner :many
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, p.removed_at, t.name AS municipality_name
FROM vessel_photos p LEFT JOIN tenants t ON t.id = p.tenant_id
WHERE p.vessel_id = $1 AND p.removed_at IS NOT NULL AND (p.source = 'owner' OR p.shared_with_owner)
ORDER BY p.removed_at DESC, p.id DESC;

-- name: ListArchivedVesselPhotosForOwnerPage :many
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, p.removed_at, t.name AS municipality_name
FROM vessel_photos p LEFT JOIN tenants t ON t.id = p.tenant_id
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NOT NULL AND (p.source = 'owner' OR p.shared_with_owner)
ORDER BY p.removed_at DESC, p.id DESC
LIMIT sqlc.arg(page_limit) OFFSET sqlc.arg(page_offset);

-- name: CountArchivedVisibleVesselPhotosForOwner :one
SELECT count(*) FROM vessel_photos p
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NOT NULL AND (p.source = 'owner' OR p.shared_with_owner);

-- name: ListVesselPhotosForTenant :many
-- Run inside WithTenantTx: the uploader name joins this municipality's users row (RLS), which
-- only this municipality's photos have.
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, t.name AS municipality_name,
       COALESCE(NULLIF(ui.display_name, ''), ui_e.email, ui.phone, '')::text AS uploaded_by_name
FROM vessel_photos p
LEFT JOIN tenants t ON t.id = p.tenant_id
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = CASE WHEN p.source = 'harbormaster' THEN COALESCE(p.uploader_identity_id, u.identity_id) ELSE u.identity_id END
LEFT JOIN identity_emails ui_e ON ui_e.identity_id = ui.id AND ui_e.is_primary
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NULL AND (p.source = 'owner' OR p.tenant_id = sqlc.arg(tenant_id))
ORDER BY p.created_at DESC, p.id DESC;

-- name: ListVesselPhotosForTenantPage :many
-- Run inside WithTenantTx: the uploader name joins this municipality's users row (RLS), which
-- only this municipality's photos have.
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, t.name AS municipality_name,
       COALESCE(NULLIF(ui.display_name, ''), ui_e.email, ui.phone, '')::text AS uploaded_by_name
FROM vessel_photos p
LEFT JOIN tenants t ON t.id = p.tenant_id
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = CASE WHEN p.source = 'harbormaster' THEN COALESCE(p.uploader_identity_id, u.identity_id) ELSE u.identity_id END
LEFT JOIN identity_emails ui_e ON ui_e.identity_id = ui.id AND ui_e.is_primary
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NULL AND (p.source = 'owner' OR p.tenant_id = sqlc.arg(tenant_id))
ORDER BY p.created_at DESC, p.id DESC
LIMIT sqlc.arg(page_limit) OFFSET sqlc.arg(page_offset);

-- name: CountVisibleVesselPhotosForTenant :one
SELECT count(*) FROM vessel_photos p
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NULL AND (p.source = 'owner' OR p.tenant_id = sqlc.arg(tenant_id));

-- name: ListArchivedVesselPhotosForTenant :many
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, p.removed_at, t.name AS municipality_name,
       COALESCE(NULLIF(ui.display_name, ''), ui_e.email, ui.phone, '')::text AS uploaded_by_name
FROM vessel_photos p
LEFT JOIN tenants t ON t.id = p.tenant_id
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = CASE WHEN p.source = 'harbormaster' THEN COALESCE(p.uploader_identity_id, u.identity_id) ELSE u.identity_id END
LEFT JOIN identity_emails ui_e ON ui_e.identity_id = ui.id AND ui_e.is_primary
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NOT NULL AND (p.source = 'owner' OR p.tenant_id = sqlc.arg(tenant_id))
ORDER BY p.removed_at DESC, p.id DESC;

-- name: ListArchivedVesselPhotosForTenantPage :many
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, p.removed_at, t.name AS municipality_name,
       COALESCE(NULLIF(ui.display_name, ''), ui_e.email, ui.phone, '')::text AS uploaded_by_name
FROM vessel_photos p
LEFT JOIN tenants t ON t.id = p.tenant_id
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = CASE WHEN p.source = 'harbormaster' THEN COALESCE(p.uploader_identity_id, u.identity_id) ELSE u.identity_id END
LEFT JOIN identity_emails ui_e ON ui_e.identity_id = ui.id AND ui_e.is_primary
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NOT NULL AND (p.source = 'owner' OR p.tenant_id = sqlc.arg(tenant_id))
ORDER BY p.removed_at DESC, p.id DESC
LIMIT sqlc.arg(page_limit) OFFSET sqlc.arg(page_offset);

-- name: CountArchivedVisibleVesselPhotosForTenant :one
SELECT count(*) FROM vessel_photos p
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.removed_at IS NOT NULL AND (p.source = 'owner' OR p.tenant_id = sqlc.arg(tenant_id));

-- name: CountVesselPhotos :one
-- Owner photos (tenant_id null) or one municipality's active photos.
SELECT count(*) FROM vessel_photos
WHERE vessel_id = sqlc.arg(vessel_id) AND source = sqlc.arg(source) AND tenant_id IS NOT DISTINCT FROM sqlc.narg(tenant_id) AND removed_at IS NULL;

-- name: UpdateVesselPhoto :execrows
UPDATE vessel_photos SET caption = COALESCE(sqlc.narg(caption), caption),
  shared_with_owner = COALESCE(sqlc.narg(shared_with_owner), shared_with_owner)
WHERE id = sqlc.arg(id) AND removed_at IS NULL;

-- name: DeleteVesselPhoto :execrows
UPDATE vessel_photos SET removed_at = now()
WHERE id = $1 AND removed_at IS NULL;

-- name: RestoreVesselPhoto :execrows
UPDATE vessel_photos SET removed_at = NULL
WHERE id = sqlc.arg(id) AND vessel_id = sqlc.arg(vessel_id) AND removed_at IS NOT NULL;

-- name: ListVesselPhotosByIDs :many
-- Several photos of one vessel in one read (a message's photos), with the uploader's name.
-- Run inside WithTenantTx (the uploader name joins this municipality's users row). The
-- service applies photoVisibleTo and the source rules to each row.
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.uploader_identity_id, p.uploader_user_id, p.shared_with_owner,
       p.storage_key, p.thumb_storage_key, p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at,
       t.name AS municipality_name,
       COALESCE(NULLIF(ui.display_name, ''), ui_e.email, ui.phone, '')::text AS uploaded_by_name
FROM vessel_photos p
LEFT JOIN tenants t ON t.id = p.tenant_id
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = CASE WHEN p.source = 'harbormaster' THEN COALESCE(p.uploader_identity_id, u.identity_id) ELSE u.identity_id END
LEFT JOIN identity_emails ui_e ON ui_e.identity_id = ui.id AND ui_e.is_primary
WHERE p.vessel_id = sqlc.arg(vessel_id) AND p.id = ANY(sqlc.arg(ids)::uuid[]) AND p.removed_at IS NULL;

-- name: ShareVesselPhotos :exec
-- Share several photos with the owner in one statement (a staff message's photos).
UPDATE vessel_photos SET shared_with_owner = true
WHERE id = ANY(sqlc.arg(ids)::uuid[]) AND removed_at IS NULL AND NOT shared_with_owner;

-- name: GetVesselPhotoForEmail :one
-- The photo an email shows, read at send time: only while the owner may still see it (an
-- owner photo, or a harbormaster photo still shared). No row = skip it.
SELECT storage_key, content_type FROM vessel_photos
WHERE id = sqlc.arg(id) AND vessel_id = sqlc.arg(vessel_id) AND removed_at IS NULL AND (source = 'owner' OR shared_with_owner);
