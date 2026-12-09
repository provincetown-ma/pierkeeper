-- Vessel-to-vessel tender links (#209). Every query runs inside WithTenantTx (RLS scopes
-- vessel_tender_links and tenant_vessel_usage to the current municipality).

-- name: LockTenantTenderLinks :exec
SELECT pg_advisory_xact_lock(hashtextextended('vessel_tender_links:' || sqlc.arg(tenant_id)::uuid::text, 0));

-- name: TenderLinkPathExists :one
-- Reports whether start_vessel_id can reach target_vessel_id through active links in this town.
WITH RECURSIVE reach(vessel_id) AS (
  SELECT sqlc.arg(start_vessel_id)::uuid
  UNION
  SELECT vtl.tender_vessel_id
  FROM vessel_tender_links vtl
  JOIN reach r ON r.vessel_id = vtl.parent_vessel_id
  WHERE vtl.end_at IS NULL OR vtl.end_at > now()
)
SELECT EXISTS (
  SELECT 1 FROM reach WHERE vessel_id = sqlc.arg(target_vessel_id)::uuid
) AS exists;

-- name: HasActiveTenderLinkPair :one
SELECT EXISTS (
  SELECT 1
  FROM vessel_tender_links
  WHERE parent_vessel_id = sqlc.arg(parent_vessel_id)
    AND tender_vessel_id = sqlc.arg(tender_vessel_id)
    AND end_at IS NULL
) AS exists;

-- name: InsertVesselTenderLink :one
INSERT INTO vessel_tender_links (
  tenant_id, parent_vessel_id, tender_vessel_id, start_at, end_at,
  source_kind, source_ref, recorded_by_identity_id, recorded_by_user_id
)
VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(parent_vessel_id),
  sqlc.arg(tender_vessel_id),
  COALESCE(sqlc.narg(start_at)::timestamptz, now()),
  sqlc.narg(end_at)::timestamptz,
  sqlc.arg(source_kind),
  sqlc.narg(source_ref),
  sqlc.narg(recorded_by_identity_id),
  sqlc.narg(recorded_by_user_id)
)
RETURNING id;

-- name: GetVesselTenderLink :one
SELECT vtl.id, vtl.tenant_id, vtl.parent_vessel_id,
       pv.name AS parent_vessel_name, pv.vessel_type_name AS parent_vessel_type_name,
       pv.length_ft AS parent_vessel_length_ft, pv.removed_at AS parent_vessel_removed_at,
       vtl.tender_vessel_id,
       tv.name AS tender_vessel_name, tv.vessel_type_name AS tender_vessel_type_name,
       tv.length_ft AS tender_vessel_length_ft, tv.removed_at AS tender_vessel_removed_at,
       vtl.start_at, vtl.end_at, vtl.source_kind, vtl.source_ref,
       vtl.recorded_by_identity_id, vtl.recorded_by_user_id, vtl.recorded_at
FROM vessel_tender_links vtl
JOIN vessels pv ON pv.id = vtl.parent_vessel_id
JOIN vessels tv ON tv.id = vtl.tender_vessel_id
WHERE vtl.id = sqlc.arg(id);

-- name: EndVesselTenderLink :execrows
UPDATE vessel_tender_links
SET end_at = sqlc.arg(end_at)
WHERE id = sqlc.arg(id) AND end_at IS NULL;

-- name: ListVesselTenderLinksForParent :many
SELECT vtl.id, vtl.tenant_id, vtl.parent_vessel_id,
       pv.name AS parent_vessel_name, pv.vessel_type_name AS parent_vessel_type_name,
       pv.length_ft AS parent_vessel_length_ft, pv.removed_at AS parent_vessel_removed_at,
       vtl.tender_vessel_id,
       tv.name AS tender_vessel_name, tv.vessel_type_name AS tender_vessel_type_name,
       tv.length_ft AS tender_vessel_length_ft, tv.removed_at AS tender_vessel_removed_at,
       vtl.start_at, vtl.end_at, vtl.source_kind, vtl.source_ref,
       vtl.recorded_by_identity_id, vtl.recorded_by_user_id, vtl.recorded_at
FROM vessel_tender_links vtl
JOIN vessels pv ON pv.id = vtl.parent_vessel_id
JOIN vessels tv ON tv.id = vtl.tender_vessel_id
WHERE vtl.parent_vessel_id = sqlc.arg(vessel_id)
  AND vtl.parent_vessel_id IN (SELECT vessel_id FROM tenant_vessel_usage)
  AND vtl.tender_vessel_id IN (SELECT vessel_id FROM tenant_vessel_usage)
  AND (
    sqlc.arg(status)::text = 'all'
    OR (
      sqlc.arg(status)::text = 'active'
      AND vtl.start_at <= COALESCE(sqlc.narg(as_of)::timestamptz, now())
      AND (vtl.end_at IS NULL OR vtl.end_at > COALESCE(sqlc.narg(as_of)::timestamptz, now()))
    )
    OR (
      sqlc.arg(status)::text = 'historical'
      AND vtl.end_at IS NOT NULL
      AND vtl.end_at <= COALESCE(sqlc.narg(as_of)::timestamptz, now())
    )
  )
ORDER BY vtl.end_at IS NULL DESC, vtl.start_at DESC, vtl.recorded_at DESC, vtl.id ASC;

-- name: ListVesselTenderLinksForTender :many
SELECT vtl.id, vtl.tenant_id, vtl.parent_vessel_id,
       pv.name AS parent_vessel_name, pv.vessel_type_name AS parent_vessel_type_name,
       pv.length_ft AS parent_vessel_length_ft, pv.removed_at AS parent_vessel_removed_at,
       vtl.tender_vessel_id,
       tv.name AS tender_vessel_name, tv.vessel_type_name AS tender_vessel_type_name,
       tv.length_ft AS tender_vessel_length_ft, tv.removed_at AS tender_vessel_removed_at,
       vtl.start_at, vtl.end_at, vtl.source_kind, vtl.source_ref,
       vtl.recorded_by_identity_id, vtl.recorded_by_user_id, vtl.recorded_at
FROM vessel_tender_links vtl
JOIN vessels pv ON pv.id = vtl.parent_vessel_id
JOIN vessels tv ON tv.id = vtl.tender_vessel_id
WHERE vtl.tender_vessel_id = sqlc.arg(vessel_id)
  AND vtl.parent_vessel_id IN (SELECT vessel_id FROM tenant_vessel_usage)
  AND vtl.tender_vessel_id IN (SELECT vessel_id FROM tenant_vessel_usage)
  AND (
    sqlc.arg(status)::text = 'all'
    OR (
      sqlc.arg(status)::text = 'active'
      AND vtl.start_at <= COALESCE(sqlc.narg(as_of)::timestamptz, now())
      AND (vtl.end_at IS NULL OR vtl.end_at > COALESCE(sqlc.narg(as_of)::timestamptz, now()))
    )
    OR (
      sqlc.arg(status)::text = 'historical'
      AND vtl.end_at IS NOT NULL
      AND vtl.end_at <= COALESCE(sqlc.narg(as_of)::timestamptz, now())
    )
  )
ORDER BY vtl.end_at IS NULL DESC, vtl.start_at DESC, vtl.recorded_at DESC, vtl.id ASC;
