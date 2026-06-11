-- name: ListVesselTypes :many
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types ORDER BY position, created_at;

-- name: ListActiveVesselTypes :many
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE active ORDER BY position, created_at;

-- name: GetVesselType :one
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE id = $1;

-- name: ListVesselTypeFields :many
SELECT id, vessel_type_id, field_key, label, field_type, show, requirement, options, position, built_in
FROM vessel_type_fields ORDER BY vessel_type_id, position;

-- name: ListFieldsForVesselType :many
SELECT id, vessel_type_id, field_key, label, field_type, show, requirement, options, position, built_in
FROM vessel_type_fields WHERE vessel_type_id = $1 ORDER BY position;

-- name: CountVesselTypes :one
SELECT count(*) FROM vessel_types;

-- name: InsertVesselType :one
INSERT INTO vessel_types (tenant_id, name, slug, position, built_in, active, insurance_show, insurance_required)
VALUES (sqlc.arg(tenant_id), sqlc.arg(name), sqlc.arg(slug), sqlc.arg(position), sqlc.arg(built_in), true, sqlc.arg(insurance_show), sqlc.arg(insurance_required))
RETURNING id;

-- name: InsertVesselTypeField :exec
INSERT INTO vessel_type_fields (tenant_id, vessel_type_id, field_key, label, field_type, show, requirement, options, position, built_in)
VALUES (sqlc.arg(tenant_id), sqlc.arg(vessel_type_id), sqlc.arg(field_key), sqlc.arg(label), sqlc.arg(field_type), sqlc.arg(show), sqlc.arg(requirement), sqlc.arg(options), sqlc.arg(position), sqlc.arg(built_in));

-- name: GetVesselTypeBySlug :one
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE slug = $1;

-- name: UpdateVesselType :exec
UPDATE vessel_types SET
  name               = COALESCE(sqlc.narg(name), name),
  slug               = COALESCE(sqlc.narg(slug), slug),
  position           = COALESCE(sqlc.narg(position), position),
  active             = COALESCE(sqlc.narg(active), active),
  insurance_show     = COALESCE(sqlc.narg(insurance_show), insurance_show),
  insurance_required = COALESCE(sqlc.narg(insurance_required), insurance_required)
WHERE id = sqlc.arg(id);

-- name: DeleteVesselType :exec
DELETE FROM vessel_types WHERE id = $1;

-- name: DeleteVesselTypeFields :exec
DELETE FROM vessel_type_fields WHERE vessel_type_id = $1;

-- name: CountVesselsForType :one
SELECT count(*) FROM vessels WHERE vessel_type_id = $1;

-- name: ListVesselsForUser :many
SELECT v.id, v.vessel_type_id, t.name AS type_name, v.name, v.length_ft, v.commercial, v.insurance_policy_id, v.field_values, v.created_at
FROM vessels v JOIN vessel_types t ON t.id = v.vessel_type_id
WHERE v.user_id = $1 ORDER BY v.created_at DESC;

-- name: ListVesselsForTenant :many
SELECT v.id, v.user_id, u.email AS owner_email, u.display_name AS owner_name, v.vessel_type_id, t.name AS type_name,
       v.name, v.length_ft, v.commercial, v.insurance_policy_id, v.field_values, v.created_at
FROM vessels v JOIN vessel_types t ON t.id = v.vessel_type_id JOIN users u ON u.id = v.user_id
ORDER BY v.created_at DESC;

-- name: GetVessel :one
SELECT id, user_id, vessel_type_id, name, length_ft, commercial, insurance_policy_id, field_values, created_at
FROM vessels WHERE id = $1;

-- name: GetVesselForUser :one
-- Holder-scoped read: a vessel is readable only by its owner. Used by the apply flow
-- to resolve the chosen vessel's LOA + type name (so one tenant user can't read another's
-- vessel). Joins vessel_types for the type name so the application can snapshot it the
-- same way the free-text apply path does.
SELECT v.id, v.user_id, v.vessel_type_id, t.name AS type_name,
       v.name, v.length_ft, v.commercial, v.insurance_policy_id, v.field_values, v.created_at
FROM vessels v JOIN vessel_types t ON t.id = v.vessel_type_id
WHERE v.id = $1 AND v.user_id = $2;

-- name: GetVesselForAdmin :one
-- Tenant-scoped read (RLS via WithTenantTx) of ANY user's vessel — the HM reads the
-- applicant's vessel on the application detail. Mirrors GetVesselForUser but WITHOUT the
-- user_id guard (the tenant scoping is the boundary). Joins vessel_types for the type name.
SELECT v.id, v.user_id, v.vessel_type_id, t.name AS type_name,
       v.name, v.length_ft, v.commercial, v.insurance_policy_id, v.field_values, v.created_at
FROM vessels v JOIN vessel_types t ON t.id = v.vessel_type_id
WHERE v.id = $1;

-- name: CreateVessel :one
INSERT INTO vessels (tenant_id, user_id, vessel_type_id, name, length_ft, commercial, insurance_policy_id, field_values)
VALUES (sqlc.arg(tenant_id), sqlc.arg(user_id), sqlc.arg(vessel_type_id), sqlc.arg(name), sqlc.arg(length_ft), sqlc.arg(commercial), sqlc.narg(insurance_policy_id), sqlc.arg(field_values))
RETURNING id;

-- name: UpdateVessel :exec
UPDATE vessels SET vessel_type_id = sqlc.arg(vessel_type_id), name = sqlc.arg(name), length_ft = sqlc.arg(length_ft),
  commercial = sqlc.arg(commercial), insurance_policy_id = sqlc.narg(insurance_policy_id),
  field_values = sqlc.arg(field_values), updated_at = now()
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id);

-- name: DeleteVessel :exec
DELETE FROM vessels WHERE id = $1 AND user_id = $2;

-- name: ListInsuranceForUser :many
SELECT id, insured_name, provider, policy_number, effective_date, expiry_date, created_at
FROM insurance_policies WHERE user_id = $1 ORDER BY created_at DESC;

-- name: GetInsurancePolicy :one
SELECT id, user_id, insured_name, provider, policy_number, effective_date, expiry_date FROM insurance_policies WHERE id = $1;

-- name: CreateInsurancePolicy :one
INSERT INTO insurance_policies (tenant_id, user_id, insured_name, provider, policy_number, effective_date, expiry_date)
VALUES (sqlc.arg(tenant_id), sqlc.arg(user_id), sqlc.arg(insured_name), sqlc.arg(provider), sqlc.arg(policy_number), sqlc.narg(effective_date), sqlc.narg(expiry_date))
RETURNING id;

-- name: UpdateInsurancePolicy :exec
UPDATE insurance_policies SET insured_name = sqlc.arg(insured_name), provider = sqlc.arg(provider),
  policy_number = sqlc.arg(policy_number), effective_date = sqlc.narg(effective_date), expiry_date = sqlc.narg(expiry_date), updated_at = now()
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id);

-- name: DeleteInsurancePolicy :exec
DELETE FROM insurance_policies WHERE id = $1 AND user_id = $2;
