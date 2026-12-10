-- name: ListVesselTypes :many
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE removed_at IS NULL ORDER BY position, created_at;

-- name: ListArchivedVesselTypes :many
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required, removed_at
FROM vessel_types WHERE removed_at IS NOT NULL ORDER BY removed_at DESC, position, created_at;

-- name: ListActiveVesselTypes :many
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE active AND removed_at IS NULL ORDER BY position, created_at;

-- name: GetVesselType :one
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE id = $1 AND removed_at IS NULL;

-- name: ListVesselTypeFields :many
SELECT id, vessel_type_id, field_key, label, field_type, show, requirement, options, config, required_commercial_only, position, built_in
FROM vessel_type_fields ORDER BY vessel_type_id, position;

-- name: ListFieldsForVesselType :many
SELECT id, vessel_type_id, field_key, label, field_type, show, requirement, options, config, required_commercial_only, position, built_in
FROM vessel_type_fields WHERE vessel_type_id = $1 ORDER BY position;

-- name: CountVesselTypes :one
SELECT count(*) FROM vessel_types WHERE removed_at IS NULL;

-- name: InsertVesselType :one
INSERT INTO vessel_types (tenant_id, name, slug, position, built_in, active, insurance_show, insurance_required)
VALUES (sqlc.arg(tenant_id), sqlc.arg(name), sqlc.arg(slug), sqlc.arg(position), sqlc.arg(built_in), true, sqlc.arg(insurance_show), sqlc.arg(insurance_required))
RETURNING id;

-- name: InsertVesselTypeField :exec
INSERT INTO vessel_type_fields (tenant_id, vessel_type_id, field_key, label, field_type, show, requirement, options, config, required_commercial_only, position, built_in)
VALUES (sqlc.arg(tenant_id), sqlc.arg(vessel_type_id), sqlc.arg(field_key), sqlc.arg(label), sqlc.arg(field_type), sqlc.arg(show), sqlc.arg(requirement), sqlc.arg(options), sqlc.arg(config), sqlc.arg(required_commercial_only), sqlc.arg(position), sqlc.arg(built_in));

-- name: GetVesselTypeBySlug :one
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE slug = $1 AND removed_at IS NULL;

-- name: UpdateVesselType :exec
UPDATE vessel_types SET
  name               = COALESCE(sqlc.narg(name), name),
  slug               = COALESCE(sqlc.narg(slug), slug),
  position           = COALESCE(sqlc.narg(position), position),
  active             = COALESCE(sqlc.narg(active), active),
  insurance_show     = COALESCE(sqlc.narg(insurance_show), insurance_show),
  insurance_required = COALESCE(sqlc.narg(insurance_required), insurance_required)
WHERE id = sqlc.arg(id) AND removed_at IS NULL;

-- name: DeleteVesselType :execrows
UPDATE vessel_types SET removed_at = now() WHERE id = $1 AND removed_at IS NULL;

-- name: GetVesselTypeForRestore :one
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required, removed_at
FROM vessel_types WHERE id = $1 AND removed_at IS NOT NULL FOR UPDATE;

-- name: RestoreVesselType :one
UPDATE vessel_types SET
  removed_at = NULL,
  name       = COALESCE(sqlc.narg(name), name),
  slug       = COALESCE(sqlc.narg(slug), slug)
WHERE id = sqlc.arg(id) AND removed_at IS NOT NULL
RETURNING id, name, slug, position, built_in, active, insurance_show, insurance_required;

-- name: DeleteVesselTypeFields :exec
DELETE FROM vessel_type_fields WHERE vessel_type_id = $1;

-- name: CountVesselsForType :one
SELECT count(*) FROM vessels WHERE vessel_type_id = $1;

-- Vessels + insurance are GLOBAL (identity-owned, non-RLS) — see migration 0053. Self-service
-- reads scope by identity_id and use the denormalized vessel_type_name/slug (so they never join
-- the RLS-scoped vessel_types). An HM sees them ONLY through the usage-link reads below, rooted
-- in the tenant-scoped permit_applications/permits — never a tenant_id on vessels.

-- name: ListVesselsByIdentity :many
SELECT v.id, v.identity_id, v.vessel_type_id, v.vessel_type_name AS type_name, v.name, v.length_ft,
       v.commercial, v.insurance_policy_id, v.field_values, v.created_at, v.hero_photo_id, v.removed_at,
       COALESCE(ie.email, '')::text AS owner_email, COALESCE(NULLIF(i.display_name, ''), i.phone) AS owner_name
FROM vessels v
LEFT JOIN identities i ON i.id = v.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE v.identity_id = $1 AND v.removed_at IS NULL ORDER BY v.created_at DESC;

-- name: ListVesselsUsedAtTenant :many
-- HM all-vessels view = vessels referenced by an application/permit at THIS tenant. Run inside
-- WithTenantTx: RLS on permit_applications/permits roots the visibility; vessels/identities are
-- global but only reachable through those tenant-scoped ids. THE load-bearing usage invariant —
-- no HM read may select a global vessel without going through this usage root.
SELECT DISTINCT v.id, v.identity_id, v.vessel_type_id, v.vessel_type_name AS type_name,
       v.name, v.length_ft, v.commercial, v.insurance_policy_id, v.field_values, v.created_at,
       v.hero_photo_id, v.removed_at,
       COALESCE(ie.email, '')::text AS owner_email, COALESCE(NULLIF(i.display_name, ''), i.phone) AS owner_name,
       u.id AS owner_member_id
FROM vessels v
LEFT JOIN identities i ON i.id = v.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
LEFT JOIN users u ON u.identity_id = v.identity_id
WHERE v.id IN (
  SELECT vessel_id FROM tenant_vessel_usage
)
ORDER BY owner_name;

-- name: ListVesselsUsedAtTenantForIdentity :many
-- The same usage root, narrowed to one identity (the HM viewing a specific user's vessels).
SELECT DISTINCT v.id, v.identity_id, v.vessel_type_id, v.vessel_type_name AS type_name, v.name, v.length_ft,
       v.commercial, v.insurance_policy_id, v.field_values, v.created_at, v.hero_photo_id, v.removed_at,
       COALESCE(ie.email, '')::text AS owner_email, COALESCE(NULLIF(i.display_name, ''), i.phone) AS owner_name,
       u.id AS owner_member_id
FROM vessels v
LEFT JOIN identities i ON i.id = v.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
LEFT JOIN users u ON u.identity_id = v.identity_id
WHERE v.identity_id = sqlc.arg(identity_id) AND v.id IN (
  SELECT vessel_id FROM tenant_vessel_usage
)
ORDER BY v.created_at DESC;

-- name: GetVessel :one
SELECT v.id, v.identity_id, v.origin_tenant_id, v.vessel_type_id, v.vessel_type_name, v.name, v.length_ft,
       v.commercial, v.insurance_policy_id, v.field_values, v.created_at, v.hero_photo_id, v.removed_at,
       COALESCE(ie.email, '')::text AS owner_email, COALESCE(NULLIF(i.display_name, ''), i.phone) AS owner_name
FROM vessels v
LEFT JOIN identities i ON i.id = v.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE v.id = $1;

-- name: GetVesselForIdentity :one
-- Holder-scoped read: a vessel is readable only by its owning identity. Used by the apply flow
-- to resolve the chosen vessel's LOA + type name (so one identity can't apply with another's).
-- A removed vessel is not found, so apply, issue and validate refuse it like a stranger's.
SELECT v.id, v.identity_id, v.vessel_type_id, v.vessel_type_name AS type_name,
       v.name, v.length_ft, v.commercial, v.insurance_policy_id, v.field_values, v.created_at,
       v.hero_photo_id, v.removed_at
FROM vessels v WHERE v.id = sqlc.arg(id) AND v.identity_id = sqlc.arg(identity_id) AND v.removed_at IS NULL;

-- name: GetVesselForAdmin :one
-- Global read by id — the HM reaches it through the application's vessel_id (tenant-rooted), so
-- the usage root is the caller's tenant-scoped application, not a tenant_id on vessels.
SELECT v.id, v.vessel_type_id, v.vessel_type_name AS type_name,
       v.name, v.length_ft, v.commercial, v.insurance_policy_id, v.field_values, v.created_at,
       v.hero_photo_id, v.removed_at
FROM vessels v WHERE v.id = $1;

-- name: CreateVessel :one
INSERT INTO vessels (identity_id, origin_tenant_id, vessel_type_id, vessel_type_name, vessel_type_slug, name, length_ft, commercial, insurance_policy_id, field_values)
VALUES (sqlc.arg(identity_id), sqlc.arg(origin_tenant_id), sqlc.arg(vessel_type_id), sqlc.arg(vessel_type_name), sqlc.arg(vessel_type_slug), sqlc.arg(name), sqlc.arg(length_ft), sqlc.arg(commercial), sqlc.narg(insurance_policy_id), sqlc.arg(field_values))
RETURNING id;

-- name: UpdateVessel :exec
UPDATE vessels SET vessel_type_id = sqlc.arg(vessel_type_id), vessel_type_name = sqlc.arg(vessel_type_name),
  vessel_type_slug = sqlc.arg(vessel_type_slug), name = sqlc.arg(name), length_ft = sqlc.arg(length_ft),
  commercial = sqlc.arg(commercial), insurance_policy_id = sqlc.narg(insurance_policy_id),
  field_values = sqlc.arg(field_values), updated_at = now()
WHERE id = sqlc.arg(id) AND identity_id = sqlc.arg(identity_id);

-- name: ListInsuranceByIdentity :many
SELECT id, insured_name, provider, policy_number, effective_date, expiry_date, created_at,
       document_id, liability_limit_cents, vessel_name, hull_id, agent_name, agent_phone, agent_email,
       removed_at
FROM insurance_policies
WHERE identity_id = $1 AND removed_at IS NULL
ORDER BY created_at DESC;

-- name: ListArchivedInsuranceByIdentity :many
SELECT id, insured_name, provider, policy_number, effective_date, expiry_date, created_at,
       document_id, liability_limit_cents, vessel_name, hull_id, agent_name, agent_phone, agent_email,
       removed_at
FROM insurance_policies
WHERE identity_id = $1 AND removed_at IS NOT NULL
ORDER BY removed_at DESC, created_at DESC;

-- name: ListInsuranceUsedAtTenantForIdentity :many
-- HM view of one user's insurance = the identity's policies LINKED to a vessel used at this
-- tenant (same usage root). Run inside WithTenantTx.
SELECT DISTINCT ip.id, ip.insured_name, ip.provider, ip.policy_number, ip.effective_date, ip.expiry_date, ip.created_at,
       ip.document_id, ip.liability_limit_cents, ip.vessel_name, ip.hull_id, ip.agent_name, ip.agent_phone, ip.agent_email,
       ip.removed_at
FROM insurance_policies ip
JOIN vessels v ON v.insurance_policy_id = ip.id
WHERE ip.identity_id = sqlc.arg(identity_id) AND v.id IN (
  SELECT vessel_id FROM tenant_vessel_usage
)
ORDER BY ip.created_at DESC;

-- name: GetInsurancePolicy :one
SELECT id, identity_id, insured_name, provider, policy_number, effective_date, expiry_date,
       document_id, liability_limit_cents, vessel_name, hull_id, agent_name, agent_phone, agent_email,
       removed_at
FROM insurance_policies WHERE id = $1;

-- name: CreateInsurancePolicy :one
INSERT INTO insurance_policies (identity_id, insured_name, provider, policy_number, effective_date, expiry_date,
  document_id, liability_limit_cents, vessel_name, hull_id, agent_name, agent_phone, agent_email)
VALUES (sqlc.arg(identity_id), sqlc.arg(insured_name), sqlc.arg(provider), sqlc.arg(policy_number), sqlc.narg(effective_date), sqlc.narg(expiry_date),
  sqlc.narg(document_id), sqlc.narg(liability_limit_cents), sqlc.arg(vessel_name), sqlc.arg(hull_id), sqlc.arg(agent_name), sqlc.arg(agent_phone), sqlc.arg(agent_email))
RETURNING id;

-- name: UpdateInsurancePolicy :execrows
UPDATE insurance_policies SET insured_name = sqlc.arg(insured_name), provider = sqlc.arg(provider),
  policy_number = sqlc.arg(policy_number), effective_date = sqlc.narg(effective_date), expiry_date = sqlc.narg(expiry_date),
  document_id = sqlc.narg(document_id), liability_limit_cents = sqlc.narg(liability_limit_cents),
  vessel_name = sqlc.arg(vessel_name), hull_id = sqlc.arg(hull_id),
  agent_name = sqlc.arg(agent_name), agent_phone = sqlc.arg(agent_phone), agent_email = sqlc.arg(agent_email),
  updated_at = now()
WHERE id = sqlc.arg(id) AND identity_id = sqlc.arg(identity_id) AND removed_at IS NULL;

-- name: DeleteInsurancePolicy :execrows
UPDATE insurance_policies
SET removed_at = now(), updated_at = now()
WHERE id = $1 AND identity_id = $2 AND removed_at IS NULL;

-- name: RestoreInsurancePolicy :one
UPDATE insurance_policies
SET removed_at = NULL, updated_at = now()
WHERE id = $1 AND identity_id = $2 AND removed_at IS NOT NULL
RETURNING id, insured_name, provider, policy_number, effective_date, expiry_date, created_at,
          document_id, liability_limit_cents, vessel_name, hull_id, agent_name, agent_phone, agent_email,
          removed_at;

-- name: GetVesselInsurance :one
-- The insurance policy linked to a vessel, for the permit show page. vessels + insurance_policies
-- are global (non-RLS). No rows when the vessel has no linked policy.
SELECT ip.insured_name, ip.provider, ip.policy_number, ip.effective_date, ip.expiry_date,
       ip.document_id, ip.liability_limit_cents, ip.vessel_name, ip.hull_id
FROM vessels v JOIN insurance_policies ip ON ip.id = v.insurance_policy_id
WHERE v.id = $1;

-- name: RegisterVesselAtTenant :exec
INSERT INTO tenant_vessel_registrations (tenant_id, vessel_id)
VALUES (sqlc.arg(tenant_id), sqlc.arg(vessel_id));
