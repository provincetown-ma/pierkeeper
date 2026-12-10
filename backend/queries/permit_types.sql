-- Permit-type catalog (tenant-scoped; run inside WithTenantTx so RLS applies).
-- A permit type = the core row (price + GL code + frequency + spatial mode) plus a set
-- of typed fields. A type in spatial_mode='inventory' links to inventory nodes
-- (permit_type_inventory, see inventory.sql). Create/update replace the fields atomically.

-- name: ListPermitTypes :many
-- gl_code is resolved from the registry (inner join keeps it NOT NULL, and the alias keeps
-- the generated field name GlCode stable for consumers).
SELECT pt.id, pt.name, pt.slug, pt.description, pt.standard_conditions, pt.price_cents, pt.gl_code_id, g.code AS gl_code,
       pt.active, pt.billing_period, pt.spatial_mode,
       COALESCE(ST_AsGeoJSON(pt.area_geom)::text, '') AS area_geom_json,
       pt.waitlist_fee_cents, pt.waitlist_mode, pt.capacity_mode, pt.capacity, pt.waitlist_auto_offer,
       pt.expiration_mode, pt.expiration_interval_months, pt.renewable, pt.renewal_grace_days,
       pt.requires_vessel, pt.pricing_mode, pt.minimum_charge_cents,
       pt.created_at
FROM permit_types pt JOIN gl_codes g ON g.id = pt.gl_code_id
WHERE pt.removed_at IS NULL
ORDER BY pt.created_at;

-- name: ListAllPermitTypes :many
-- Includes archived permit types for historical message audience summaries.
SELECT id, name FROM permit_types ORDER BY created_at;

-- name: ListArchivedPermitTypes :many
SELECT pt.id, pt.name, pt.slug, pt.description, pt.standard_conditions, pt.price_cents, pt.gl_code_id, g.code AS gl_code,
       pt.active, pt.billing_period, pt.spatial_mode,
       COALESCE(ST_AsGeoJSON(pt.area_geom)::text, '') AS area_geom_json,
       pt.waitlist_fee_cents, pt.waitlist_mode, pt.capacity_mode, pt.capacity, pt.waitlist_auto_offer,
       pt.expiration_mode, pt.expiration_interval_months, pt.renewable, pt.renewal_grace_days,
       pt.requires_vessel, pt.pricing_mode, pt.minimum_charge_cents,
       pt.created_at, pt.removed_at
FROM permit_types pt JOIN gl_codes g ON g.id = pt.gl_code_id
WHERE pt.removed_at IS NOT NULL
ORDER BY pt.removed_at DESC, pt.created_at;

-- name: GetPermitTypeBySlug :one
-- RLS scopes this to the current tenant (run inside WithTenantTx); mirrors GetTenantBySlug.
SELECT pt.id, pt.name, pt.slug, pt.description, pt.standard_conditions, pt.price_cents, pt.gl_code_id, g.code AS gl_code,
       pt.active, pt.billing_period, pt.spatial_mode,
       COALESCE(ST_AsGeoJSON(pt.area_geom)::text, '') AS area_geom_json,
       pt.waitlist_fee_cents, pt.waitlist_mode, pt.capacity_mode, pt.capacity, pt.waitlist_auto_offer,
       pt.expiration_mode, pt.expiration_interval_months, pt.renewable, pt.renewal_grace_days,
       pt.requires_vessel, pt.pricing_mode, pt.minimum_charge_cents,
       pt.created_at
FROM permit_types pt JOIN gl_codes g ON g.id = pt.gl_code_id
WHERE pt.slug = $1 AND pt.removed_at IS NULL;

-- name: CountMooringTypes :one
-- RLS scopes this to the current tenant; used to seed exactly one built-in Mooring type.
SELECT COUNT(*) FROM permit_types WHERE spatial_mode = 'mooring' AND removed_at IS NULL;

-- name: CreatePermitType :one
INSERT INTO permit_types (tenant_id, name, slug, description, standard_conditions, price_cents, gl_code_id, active,
                          billing_period, spatial_mode, waitlist_fee_cents,
                          waitlist_mode, capacity_mode, capacity, waitlist_auto_offer,
                          expiration_mode, expiration_interval_months, renewable, renewal_grace_days,
                          requires_vessel, pricing_mode, minimum_charge_cents,
                          area_geom)
VALUES ($1, $2, $3, $4, sqlc.arg(standard_conditions), $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
        sqlc.arg(expiration_mode), sqlc.arg(expiration_interval_months),
        sqlc.arg(renewable), sqlc.arg(renewal_grace_days),
        sqlc.arg(requires_vessel),
        -- Empty means "caller didn't set it" (e.g. the mooring seeder), which would
        -- otherwise override the column default and trip the CHECK. Normalize to flat.
        COALESCE(NULLIF(sqlc.arg(pricing_mode), ''), 'flat'),
        sqlc.arg(minimum_charge_cents),
        CASE WHEN sqlc.narg(area_geom)::text IS NULL THEN NULL
             ELSE ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(area_geom)::text), 4326) END)
RETURNING id;

-- name: UpdatePermitType :execrows
UPDATE permit_types SET
  name           = COALESCE(sqlc.narg(name), name),
  slug           = COALESCE(sqlc.narg(slug), slug),
  description    = COALESCE(sqlc.narg(description), description),
  standard_conditions = COALESCE(sqlc.narg(standard_conditions), standard_conditions),
  price_cents    = COALESCE(sqlc.narg(price_cents), price_cents),
  gl_code_id     = COALESCE(sqlc.narg(gl_code_id), gl_code_id),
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
  requires_vessel = COALESCE(sqlc.narg(requires_vessel), requires_vessel),
  pricing_mode   = COALESCE(sqlc.narg(pricing_mode), pricing_mode),
  minimum_charge_cents = COALESCE(sqlc.narg(minimum_charge_cents), minimum_charge_cents),
  area_geom      = CASE WHEN sqlc.narg(area_geom)::text IS NULL THEN area_geom
                        ELSE ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(area_geom)::text), 4326) END
WHERE id = $1 AND removed_at IS NULL;

-- name: ClearPermitTypeArea :exec
UPDATE permit_types SET area_geom = NULL WHERE id = $1 AND removed_at IS NULL;

-- name: DeletePermitType :execrows
UPDATE permit_types SET removed_at = now() WHERE id = $1 AND removed_at IS NULL;

-- name: GetPermitTypeForRestore :one
SELECT pt.id, pt.name, pt.slug, pt.active, g.code AS gl_code, (g.active AND g.removed_at IS NULL)::bool AS gl_active
FROM permit_types pt JOIN gl_codes g ON g.id = pt.gl_code_id
WHERE pt.id = $1 AND pt.removed_at IS NOT NULL
FOR UPDATE OF pt;

-- name: RestorePermitType :one
UPDATE permit_types SET
  removed_at = NULL,
  name       = COALESCE(sqlc.narg(name), name),
  slug       = COALESCE(sqlc.narg(slug), slug),
  active     = COALESCE(sqlc.narg(active), active)
WHERE id = sqlc.arg(id) AND removed_at IS NOT NULL
RETURNING id, name, slug;

-- name: ListPermitTypeFields :many
SELECT id, permit_type_id, label, field_type, requirement, options, config, hm_assigned, position
FROM permit_type_fields ORDER BY permit_type_id, position;

-- name: InsertPermitTypeField :exec
INSERT INTO permit_type_fields (tenant_id, permit_type_id, label, field_type, requirement, options, config, hm_assigned, position)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);

-- name: DeletePermitTypeFields :exec
DELETE FROM permit_type_fields WHERE permit_type_id = $1;


-- name: GetPermitTypeGLState :one
-- The resulting state of a type after a write: is it active, and is its GL code usable?
-- Read inside the write's transaction, so a refusal rolls the write back. FOR SHARE on the
-- GL code waits for a concurrent deactivation (which locks it FOR UPDATE) to finish.
SELECT pt.active, g.code AS gl_code, (g.active AND g.removed_at IS NULL)::bool AS gl_active
FROM permit_types pt JOIN gl_codes g ON g.id = pt.gl_code_id
WHERE pt.id = $1
FOR SHARE OF g;

-- name: ListPermitAreasForMap :many
-- Active area-mode permit types with a designated geometry for GET /map. RLS scopes to the tenant.
SELECT id, name, slug, ST_AsGeoJSON(area_geom)::text AS area_geom_json
FROM permit_types
WHERE active AND spatial_mode = 'area' AND area_geom IS NOT NULL AND removed_at IS NULL
ORDER BY name, id;
