-- Mooring application + lifecycle queries. Run inside WithTenantTx (RLS scopes them).
-- Geometry crosses sqlc only as GeoJSON text. The Submit flow composes several of
-- these (plus ValidateMooringPoint / GetUserByEmail / CreateUserAccount / CreateMooring)
-- in ONE transaction for atomicity.

-- name: GetMooringPermitTypeID :one
-- The tenant's built-in Mooring permit type (RLS-scoped). Mooring applications reference it
-- so permit_applications.permit_type_id (NOT NULL since migration 0025) is always populated.
-- Carries the capacity-driven waitlist policy so the fallback (back-compat) path can decide
-- sell vs waitlist vs sold-out without a second lookup.
SELECT id, name, waitlist_mode, capacity_mode, capacity
FROM permit_types WHERE spatial_mode = 'mooring' LIMIT 1;

-- name: GetActivePermitType :one
-- An explicitly-requested permit type (RLS-scoped to the tenant). Must be active.
-- Carries the capacity-driven waitlist policy (waitlist_mode/capacity_mode/capacity)
-- that Submit reads to decide sell vs waitlist vs sold-out.
SELECT id, name, spatial_mode, active, waitlist_mode, capacity_mode, capacity
FROM permit_types WHERE id = $1;

-- name: GetPermitTypeGrantInfo :one
-- The spatial/billing facts needed when granting an application of this type (RLS-scoped).
SELECT spatial_mode, billing_period, price_cents, gl_code, name FROM permit_types WHERE id = $1;

-- name: ListFieldsForPermitType :many
SELECT id, field_type, required, options FROM permit_type_fields
WHERE permit_type_id = $1 ORDER BY position;

-- name: GetPermitSpot :one
SELECT id, permit_type_id FROM permit_spots WHERE id = $1;

-- name: CreateApplication :one
INSERT INTO permit_applications (tenant_id, user_id, permit_type_id, kind, requested_point, claim_box_id, mooring_id, note,
                                  applicant_phone, vessel_name, vessel_type, vessel_loa_ft,
                                  field_values, permit_spot_id, status, waitlisted_at)
VALUES ($1, $2, $3, $4,
        CASE WHEN sqlc.narg(point)::text IS NULL THEN NULL
             ELSE ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(point)), 4326) END,
        sqlc.narg(claim_box_id), sqlc.narg(mooring_id), $5,
        $6, $7, $8, sqlc.narg(vessel_loa_ft),
        sqlc.arg(field_values), sqlc.narg(permit_spot_id), sqlc.arg(status), sqlc.narg(waitlisted_at))
RETURNING id, status;

-- name: GetApplication :one
SELECT id, user_id, kind, status, mooring_id, claim_box_id,
       COALESCE(ST_AsGeoJSON(requested_point)::text, '')::text AS point_json
FROM permit_applications WHERE id = $1;

-- name: SetApplicationStatus :exec
UPDATE permit_applications SET status = $2, updated_at = now() WHERE id = $1;

-- name: SetApplicationMooring :exec
UPDATE permit_applications SET mooring_id = $2, updated_at = now() WHERE id = $1;

-- name: InsertApplicationEvent :exec
INSERT INTO permit_application_events (tenant_id, application_id, from_status, to_status, actor_user_id, actor_kind, note)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: CountOpenApplications :one
SELECT count(*)::int FROM permit_applications
WHERE status IN ('submitted', 'under_review', 'proposed');

-- name: ListApplicationsForQueue :many
SELECT a.id, a.kind, a.status, a.note, a.created_at,
       COALESCE(ST_AsGeoJSON(a.requested_point)::text, '')::text AS point_json, a.mooring_id,
       a.applicant_phone, a.vessel_name, a.vessel_type, a.vessel_loa_ft,
       a.field_values, pt.name AS permit_type_name,
       u.email AS applicant_email, u.display_name AS applicant_name
FROM permit_applications a
  JOIN users u ON u.id = a.user_id
  JOIN permit_types pt ON pt.id = a.permit_type_id
ORDER BY a.created_at DESC;

-- name: ListMyApplications :many
SELECT a.id, a.kind, a.status, a.note, a.created_at,
       COALESCE(ST_AsGeoJSON(a.requested_point)::text, '')::text AS point_json,
       COALESCE(ST_AsGeoJSON(a.proposed_point)::text, '')::text AS proposed_point_json, a.mooring_id,
       a.field_values, pt.name AS permit_type_name
FROM permit_applications a JOIN permit_types pt ON pt.id = a.permit_type_id
WHERE a.user_id = $1 ORDER BY a.created_at DESC;

-- name: ClaimMooringIfAvailable :one
UPDATE moorings SET status = 'applied_for' WHERE id = $1 AND status = 'available' RETURNING id;

-- name: ReleaseMooring :exec
UPDATE moorings SET status = 'available' WHERE id = $1 AND status = 'applied_for';

-- name: GetApplicationForAdmin :one
SELECT a.id, a.user_id, a.kind, a.status, a.mooring_id, a.claim_box_id, a.note,
       a.permit_type_id, a.field_values, a.permit_spot_id, pt.name AS permit_type_name,
       COALESCE(ST_AsGeoJSON(a.requested_point)::text, '')::text AS point_json,
       COALESCE(ST_AsGeoJSON(a.proposed_point)::text, '')::text AS proposed_point_json,
       a.proposed_permit_number,
       a.applicant_phone, a.vessel_name, a.vessel_type, a.vessel_loa_ft,
       u.email AS applicant_email, u.display_name AS applicant_name
FROM permit_applications a
  JOIN users u ON u.id = a.user_id
  JOIN permit_types pt ON pt.id = a.permit_type_id
WHERE a.id = $1;

-- name: SetApplicationProposal :exec
UPDATE permit_applications
SET proposed_point = ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(point)), 4326),
    proposed_permit_number = $2, updated_at = now()
WHERE id = $1;

-- name: CreateAssignedMooring :one
INSERT INTO moorings (tenant_id, geom, status, owner_user_id, label,
                      permit_number, holder_name, vessel_name, vessel_type, vessel_loa_ft)
VALUES ($1, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326), 'assigned', $2, sqlc.arg(label),
        $3, $4, $5, $6, sqlc.narg(vessel_loa_ft))
RETURNING id;

-- name: AssignExistingMooring :exec
UPDATE moorings SET status = 'assigned', owner_user_id = $2,
       permit_number = $3, holder_name = $4, vessel_name = $5, vessel_type = $6,
       vessel_loa_ft = sqlc.narg(vessel_loa_ft)
WHERE id = $1;

-- name: PointInClaimBox :one
SELECT ST_Contains(geom, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(point)), 4326))::boolean
FROM claim_boxes WHERE id = $1;
