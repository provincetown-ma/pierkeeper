-- Private Aids to Navigation (PATON), field checks, and verification photos (#131, migration 0147).
-- All queries run inside WithTenantTx so forced RLS scopes every table to the tenant.
-- Geometry never crosses the sqlc boundary as a Go type.

-- name: ListPatons :many
SELECT
  p.id,
  p.tenant_id,
  p.aid_name,
  p.llnr_or_local_id,
  p.waterway,
  ST_AsGeoJSON(p.permitted_point)::text AS permitted_point_json,
  ST_X(p.permitted_point)::float8 AS permitted_lng,
  ST_Y(p.permitted_point)::float8 AS permitted_lat,
  p.structure_type,
  p.color_and_daymark,
  p.characteristic_or_signal,
  p.seasonal_dates,
  p.owner_contact,
  p.created_at,
  p.updated_at,
  COALESCE(lc.status, 'unchecked')::text AS latest_status,
  lc.checked_at AS latest_checked_at,
  COALESCE(lc.distance_m, 0)::float8 AS latest_distance_m,
  (SELECT count(*)::int FROM paton_checks c WHERE c.paton_id = p.id) AS check_count
FROM patons p
LEFT JOIN LATERAL (
  SELECT c.status, c.checked_at, c.distance_m
  FROM paton_checks c
  WHERE c.paton_id = p.id
  ORDER BY c.checked_at DESC, c.created_at DESC, c.id DESC
  LIMIT 1
) lc ON true
WHERE p.removed_at IS NULL
ORDER BY lower(p.aid_name), p.created_at, p.id;

-- name: ListArchivedPatons :many
SELECT
  p.id,
  p.tenant_id,
  p.aid_name,
  p.llnr_or_local_id,
  p.waterway,
  ST_AsGeoJSON(p.permitted_point)::text AS permitted_point_json,
  ST_X(p.permitted_point)::float8 AS permitted_lng,
  ST_Y(p.permitted_point)::float8 AS permitted_lat,
  p.structure_type,
  p.color_and_daymark,
  p.characteristic_or_signal,
  p.seasonal_dates,
  p.owner_contact,
  p.created_at,
  p.updated_at,
  p.removed_at,
  COALESCE(lc.status, 'unchecked')::text AS latest_status,
  lc.checked_at AS latest_checked_at,
  COALESCE(lc.distance_m, 0)::float8 AS latest_distance_m,
  (SELECT count(*)::int FROM paton_checks c WHERE c.paton_id = p.id) AS check_count
FROM patons p
LEFT JOIN LATERAL (
  SELECT c.status, c.checked_at, c.distance_m
  FROM paton_checks c
  WHERE c.paton_id = p.id
  ORDER BY c.checked_at DESC, c.created_at DESC, c.id DESC
  LIMIT 1
) lc ON true
WHERE p.removed_at IS NOT NULL
ORDER BY p.removed_at DESC, lower(p.aid_name), p.id;

-- name: GetPaton :one
SELECT
  p.id,
  p.tenant_id,
  p.aid_name,
  p.llnr_or_local_id,
  p.waterway,
  ST_AsGeoJSON(p.permitted_point)::text AS permitted_point_json,
  ST_X(p.permitted_point)::float8 AS permitted_lng,
  ST_Y(p.permitted_point)::float8 AS permitted_lat,
  p.structure_type,
  p.color_and_daymark,
  p.characteristic_or_signal,
  p.seasonal_dates,
  p.owner_contact,
  p.created_at,
  p.updated_at,
  COALESCE(lc.status, 'unchecked')::text AS latest_status,
  lc.checked_at AS latest_checked_at,
  COALESCE(lc.distance_m, 0)::float8 AS latest_distance_m,
  (SELECT count(*)::int FROM paton_checks c WHERE c.paton_id = p.id) AS check_count
FROM patons p
LEFT JOIN LATERAL (
  SELECT c.status, c.checked_at, c.distance_m
  FROM paton_checks c
  WHERE c.paton_id = p.id
  ORDER BY c.checked_at DESC, c.created_at DESC, c.id DESC
  LIMIT 1
) lc ON true
WHERE p.id = $1 AND p.removed_at IS NULL;

-- name: CreatePaton :one
INSERT INTO patons (
  tenant_id, aid_name, llnr_or_local_id, waterway, permitted_point,
  structure_type, color_and_daymark, characteristic_or_signal,
  seasonal_dates, owner_contact, created_by_user_id, created_by_identity_id
)
VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(aid_name),
  sqlc.arg(llnr_or_local_id),
  sqlc.arg(waterway),
  ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(permitted_point)), 4326),
  sqlc.arg(structure_type),
  sqlc.arg(color_and_daymark),
  sqlc.arg(characteristic_or_signal),
  sqlc.arg(seasonal_dates),
  sqlc.arg(owner_contact),
  sqlc.narg(created_by_user_id),
  sqlc.narg(created_by_identity_id)
)
RETURNING
  id, tenant_id, aid_name, llnr_or_local_id, waterway,
  ST_AsGeoJSON(permitted_point)::text AS permitted_point_json,
  ST_X(permitted_point)::float8 AS permitted_lng,
  ST_Y(permitted_point)::float8 AS permitted_lat,
  structure_type, color_and_daymark, characteristic_or_signal,
  seasonal_dates, owner_contact, created_at, updated_at;

-- name: UpdatePaton :one
UPDATE patons
SET aid_name                 = sqlc.arg(aid_name),
    llnr_or_local_id         = sqlc.arg(llnr_or_local_id),
    waterway                 = sqlc.arg(waterway),
    permitted_point          = ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(permitted_point)), 4326),
    structure_type           = sqlc.arg(structure_type),
    color_and_daymark        = sqlc.arg(color_and_daymark),
    characteristic_or_signal = sqlc.arg(characteristic_or_signal),
    seasonal_dates           = sqlc.arg(seasonal_dates),
    owner_contact            = sqlc.arg(owner_contact),
    updated_at               = now()
WHERE id = sqlc.arg(id) AND removed_at IS NULL
RETURNING
  id, tenant_id, aid_name, llnr_or_local_id, waterway,
  ST_AsGeoJSON(permitted_point)::text AS permitted_point_json,
  ST_X(permitted_point)::float8 AS permitted_lng,
  ST_Y(permitted_point)::float8 AS permitted_lat,
  structure_type, color_and_daymark, characteristic_or_signal,
  seasonal_dates, owner_contact, created_at, updated_at;

-- name: DeletePaton :one
UPDATE patons
SET removed_at = now(), updated_at = now()
WHERE id = $1 AND removed_at IS NULL
RETURNING id, aid_name;

-- name: RestorePaton :one
UPDATE patons
SET removed_at = NULL, updated_at = now()
WHERE id = $1 AND removed_at IS NOT NULL
RETURNING id, aid_name;

-- name: LockPatonForUpdate :one
SELECT id, aid_name FROM patons WHERE id = $1 AND removed_at IS NULL FOR UPDATE;

-- name: LockPatonForShare :one
SELECT id FROM patons WHERE id = $1 AND removed_at IS NULL FOR SHARE;

-- name: InsertPatonCheck :one
WITH pt AS (
  SELECT ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(observed_point)), 4326) AS geom
),
dist AS (
  SELECT ST_Distance(pt.geom::geography, p.permitted_point::geography)::float8 AS distance_m
  FROM patons p, pt
  WHERE p.id = sqlc.arg(paton_id)
)
INSERT INTO paton_checks (
  tenant_id, paton_id, observed_point, distance_m, checked_at, status, notes,
  checked_by_user_id, checked_by_identity_id
)
SELECT
  sqlc.arg(tenant_id), sqlc.arg(paton_id), pt.geom, dist.distance_m,
  sqlc.arg(checked_at), sqlc.arg(status), sqlc.arg(notes),
  sqlc.narg(checked_by_user_id), sqlc.narg(checked_by_identity_id)
FROM pt, dist
RETURNING
  id, tenant_id, paton_id,
  ST_AsGeoJSON(observed_point)::text AS observed_point_json,
  ST_X(observed_point)::float8 AS observed_lng,
  ST_Y(observed_point)::float8 AS observed_lat,
  distance_m, checked_at, status, notes,
  checked_by_user_id, checked_by_identity_id, created_at;

-- name: ListPatonChecks :many
SELECT
  c.id,
  c.tenant_id,
  c.paton_id,
  ST_AsGeoJSON(c.observed_point)::text AS observed_point_json,
  ST_X(c.observed_point)::float8 AS observed_lng,
  ST_Y(c.observed_point)::float8 AS observed_lat,
  c.distance_m,
  c.checked_at,
  c.status,
  c.notes,
  c.checked_by_user_id,
  c.checked_by_identity_id,
  c.created_at,
  COALESCE(NULLIF(ci.display_name, ''), ci_e.email, ci.phone, '')::text AS checked_by_name
FROM paton_checks c
LEFT JOIN users u ON u.id = c.checked_by_user_id
LEFT JOIN identities ci ON ci.id = COALESCE(c.checked_by_identity_id, u.identity_id)
LEFT JOIN identity_emails ci_e ON ci_e.identity_id = ci.id AND ci_e.is_primary
WHERE c.paton_id = $1
ORDER BY c.checked_at DESC, c.created_at DESC, c.id DESC;

-- name: GetPatonCheck :one
SELECT
  c.id,
  c.tenant_id,
  c.paton_id,
  ST_AsGeoJSON(c.observed_point)::text AS observed_point_json,
  ST_X(c.observed_point)::float8 AS observed_lng,
  ST_Y(c.observed_point)::float8 AS observed_lat,
  c.distance_m,
  c.checked_at,
  c.status,
  c.notes,
  c.checked_by_user_id,
  c.checked_by_identity_id,
  c.created_at,
  COALESCE(NULLIF(ci.display_name, ''), ci_e.email, ci.phone, '')::text AS checked_by_name
FROM paton_checks c
LEFT JOIN users u ON u.id = c.checked_by_user_id
LEFT JOIN identities ci ON ci.id = COALESCE(c.checked_by_identity_id, u.identity_id)
LEFT JOIN identity_emails ci_e ON ci_e.identity_id = ci.id AND ci_e.is_primary
WHERE c.id = sqlc.arg(id) AND c.paton_id = sqlc.arg(paton_id);

-- name: InsertPatonCheckPhoto :one
INSERT INTO paton_check_photos (
  tenant_id, paton_id, check_id, uploader_identity_id, uploader_user_id,
  storage_key, thumb_storage_key, content_type, size_bytes, width, height, caption
)
VALUES (
  sqlc.arg(tenant_id), sqlc.arg(paton_id), sqlc.arg(check_id),
  sqlc.narg(uploader_identity_id), sqlc.narg(uploader_user_id),
  sqlc.arg(storage_key), sqlc.arg(thumb_storage_key), sqlc.arg(content_type),
  sqlc.arg(size_bytes), sqlc.arg(width), sqlc.arg(height), sqlc.arg(caption)
)
RETURNING *;

-- name: ListPatonCheckPhotosForPaton :many
SELECT
  p.id, p.tenant_id, p.paton_id, p.check_id, p.storage_key, p.thumb_storage_key,
  p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at,
  COALESCE(NULLIF(ui.display_name, ''), ui_e.email, ui.phone, '')::text AS uploaded_by_name
FROM paton_check_photos p
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = COALESCE(p.uploader_identity_id, u.identity_id)
LEFT JOIN identity_emails ui_e ON ui_e.identity_id = ui.id AND ui_e.is_primary
WHERE p.paton_id = $1 AND p.removed_at IS NULL
ORDER BY p.created_at ASC, p.id ASC;

-- name: ListArchivedPatonCheckPhotosForPaton :many
SELECT
  p.id, p.tenant_id, p.paton_id, p.check_id, p.storage_key, p.thumb_storage_key,
  p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at, p.removed_at,
  COALESCE(NULLIF(ui.display_name, ''), ui_e.email, ui.phone, '')::text AS uploaded_by_name
FROM paton_check_photos p
JOIN patons pt ON pt.id = p.paton_id AND pt.removed_at IS NULL
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = COALESCE(p.uploader_identity_id, u.identity_id)
LEFT JOIN identity_emails ui_e ON ui_e.identity_id = ui.id AND ui_e.is_primary
WHERE p.paton_id = $1 AND p.removed_at IS NOT NULL
ORDER BY p.removed_at DESC, p.created_at DESC, p.id DESC;

-- name: GetPatonCheckPhoto :one
SELECT
  p.id, p.tenant_id, p.paton_id, p.check_id, p.storage_key, p.thumb_storage_key,
  p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at
FROM paton_check_photos p
JOIN patons pt ON pt.id = p.paton_id AND pt.removed_at IS NULL
WHERE p.id = sqlc.arg(id) AND p.check_id = sqlc.arg(check_id) AND p.paton_id = sqlc.arg(paton_id)
  AND p.removed_at IS NULL;

-- name: GetArchivedPatonCheckPhoto :one
SELECT
  p.id, p.tenant_id, p.paton_id, p.check_id, p.storage_key, p.thumb_storage_key,
  p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at
FROM paton_check_photos p
JOIN patons pt ON pt.id = p.paton_id AND pt.removed_at IS NULL
WHERE p.id = sqlc.arg(id) AND p.check_id = sqlc.arg(check_id) AND p.paton_id = sqlc.arg(paton_id)
  AND p.removed_at IS NOT NULL;

-- name: DeletePatonCheckPhoto :one
UPDATE paton_check_photos p
SET removed_at = now()
WHERE p.id = sqlc.arg(id) AND p.check_id = sqlc.arg(check_id) AND p.paton_id = sqlc.arg(paton_id)
  AND p.removed_at IS NULL
  AND EXISTS (SELECT 1 FROM patons pt WHERE pt.id = p.paton_id AND pt.removed_at IS NULL)
RETURNING p.id, p.storage_key, p.thumb_storage_key;

-- name: RestorePatonCheckPhoto :one
UPDATE paton_check_photos p
SET removed_at = NULL
WHERE p.id = sqlc.arg(id) AND p.check_id = sqlc.arg(check_id) AND p.paton_id = sqlc.arg(paton_id)
  AND p.removed_at IS NOT NULL
  AND EXISTS (SELECT 1 FROM patons pt WHERE pt.id = p.paton_id AND pt.removed_at IS NULL)
RETURNING p.*;
