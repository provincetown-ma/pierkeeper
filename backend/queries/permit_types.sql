-- Permit-type catalog (tenant-scoped; run inside WithTenantTx so RLS applies).
-- A permit type = the core row (price + GL code + frequency + spatial mode) plus a set
-- of typed fields and, for spatial_mode='spots', a set of placed spots. Create/update
-- replace the fields/spots set atomically in one transaction.

-- name: ListPermitTypes :many
SELECT id, name, slug, description, price_cents, gl_code, active, billing_period, spatial_mode,
       COALESCE(ST_AsGeoJSON(area_geom)::text, '') AS area_geom_json,
       waitlist_fee_cents, waitlist_mode, capacity_mode, capacity, waitlist_auto_offer,
       expiration_mode, expiration_interval_months, renewable, renewal_grace_days,
       created_at
FROM permit_types ORDER BY created_at;

-- name: GetPermitTypeBySlug :one
-- RLS scopes this to the current tenant (run inside WithTenantTx); mirrors GetTenantBySlug.
SELECT id, name, slug, description, price_cents, gl_code, active, billing_period, spatial_mode,
       COALESCE(ST_AsGeoJSON(area_geom)::text, '') AS area_geom_json,
       waitlist_fee_cents, waitlist_mode, capacity_mode, capacity, waitlist_auto_offer,
       expiration_mode, expiration_interval_months, renewable, renewal_grace_days,
       created_at
FROM permit_types WHERE slug = $1;

-- name: CountMooringTypes :one
-- RLS scopes this to the current tenant; used to seed exactly one built-in Mooring type.
SELECT COUNT(*) FROM permit_types WHERE spatial_mode = 'mooring';

-- name: CreatePermitType :one
INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code, active,
                          billing_period, spatial_mode, waitlist_fee_cents,
                          waitlist_mode, capacity_mode, capacity, waitlist_auto_offer,
                          expiration_mode, expiration_interval_months, renewable, renewal_grace_days,
                          area_geom)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
        sqlc.arg(expiration_mode), sqlc.arg(expiration_interval_months),
        sqlc.arg(renewable), sqlc.arg(renewal_grace_days),
        CASE WHEN sqlc.narg(area_geom)::text IS NULL THEN NULL
             ELSE ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(area_geom)::text), 4326) END)
RETURNING id;

-- name: UpdatePermitType :exec
UPDATE permit_types SET
  name           = COALESCE(sqlc.narg(name), name),
  slug           = COALESCE(sqlc.narg(slug), slug),
  description    = COALESCE(sqlc.narg(description), description),
  price_cents    = COALESCE(sqlc.narg(price_cents), price_cents),
  gl_code        = COALESCE(sqlc.narg(gl_code), gl_code),
  active         = COALESCE(sqlc.narg(active), active),
  billing_period = COALESCE(sqlc.narg(billing_period), billing_period),
  spatial_mode   = COALESCE(sqlc.narg(spatial_mode), spatial_mode),
  waitlist_fee_cents = COALESCE(sqlc.narg(waitlist_fee_cents), waitlist_fee_cents),
  waitlist_mode  = COALESCE(sqlc.narg(waitlist_mode), waitlist_mode),
  capacity_mode  = COALESCE(sqlc.narg(capacity_mode), capacity_mode),
  capacity       = COALESCE(sqlc.narg(capacity), capacity),
  waitlist_auto_offer = COALESCE(sqlc.narg(waitlist_auto_offer), waitlist_auto_offer),
  expiration_mode = COALESCE(sqlc.narg(expiration_mode), expiration_mode),
  expiration_interval_months = COALESCE(sqlc.narg(expiration_interval_months), expiration_interval_months),
  renewable      = COALESCE(sqlc.narg(renewable), renewable),
  renewal_grace_days = COALESCE(sqlc.narg(renewal_grace_days), renewal_grace_days),
  area_geom      = CASE WHEN sqlc.narg(area_geom)::text IS NULL THEN area_geom
                        ELSE ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(area_geom)::text), 4326) END
WHERE id = $1;

-- name: ClearPermitTypeArea :exec
UPDATE permit_types SET area_geom = NULL WHERE id = $1;

-- name: DeletePermitType :exec
DELETE FROM permit_types WHERE id = $1;

-- name: ListPermitTypeFields :many
SELECT id, permit_type_id, label, field_type, requirement, options, config, hm_assigned, position
FROM permit_type_fields ORDER BY permit_type_id, position;

-- name: InsertPermitTypeField :exec
INSERT INTO permit_type_fields (tenant_id, permit_type_id, label, field_type, requirement, options, config, hm_assigned, position)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);

-- name: DeletePermitTypeFields :exec
DELETE FROM permit_type_fields WHERE permit_type_id = $1;

-- name: ListPermitSpots :many
SELECT id, permit_type_id, label, ST_AsGeoJSON(geom)::text AS geom_json
FROM permit_spots ORDER BY permit_type_id, created_at;

-- name: InsertPermitSpot :exec
INSERT INTO permit_spots (tenant_id, permit_type_id, label, geom)
VALUES ($1, $2, $3, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326));

-- name: DeletePermitSpots :exec
DELETE FROM permit_spots WHERE permit_type_id = $1;

-- name: NextAvailableSpot :one
-- The oldest spot of a type with no active permit — used to auto-assign a spot when
-- granting a waitlisted spots-application that has no chosen spot. pgx.ErrNoRows → none free.
SELECT permit_spots.id FROM permit_spots
WHERE permit_spots.permit_type_id = $1
  AND NOT EXISTS (
    SELECT 1 FROM permits
    WHERE permits.permit_spot_id = permit_spots.id AND permits.status = 'active'
  )
ORDER BY permit_spots.created_at
LIMIT 1;
