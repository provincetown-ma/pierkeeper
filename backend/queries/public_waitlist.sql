-- All queries run inside WithTenantTx. Public fields never join global identity data.
-- name: PublicWaitlistEnabled :one
SELECT EXISTS(SELECT 1 FROM public_waitlist_settings WHERE tenant_id = $1 AND enabled)::boolean AS enabled;

-- name: ListPublicWaitlist :many
WITH ranked AS (
 SELECT a.id, a.waitlisted_at, a.vessel_loa_ft, a.vessel_draft_ft,
        a.public_waitlist_details, a.rejected_mooring_offers,
        rank() OVER (ORDER BY a.waitlisted_at) AS position
 FROM permit_applications a
 WHERE a.tenant_id = sqlc.arg(tenant_id) AND a.permit_type_id = sqlc.arg(permit_type_id)
   AND a.status IN ('waitlisted', 'offered')
)
SELECT position, waitlisted_at, vessel_loa_ft, vessel_draft_ft,
       public_waitlist_details, rejected_mooring_offers
FROM ranked
WHERE public_waitlist_details->>'suppressed' = 'false'
ORDER BY waitlisted_at, id;

-- name: SetPublicWaitlistDetails :execrows
UPDATE permit_applications
SET public_waitlist_details = sqlc.arg(details), rejected_mooring_offers = sqlc.narg(deferrals)
WHERE id = sqlc.arg(id) AND tenant_id = sqlc.arg(tenant_id);

-- name: RecordRejectedMooringOffer :exec
UPDATE permit_applications a
SET rejected_mooring_offers = rejected_mooring_offers + 1
FROM permit_types p
WHERE a.id = $1 AND p.id = a.permit_type_id AND p.spatial_mode = 'mooring';

-- name: LockWaitlistApplication :exec
SELECT id FROM permit_applications WHERE id = $1 FOR UPDATE;

-- name: ListPublicWaitlistTypes :many
SELECT p.id, p.name FROM permit_types p
WHERE p.tenant_id = $1 AND (p.waitlist_mode <> 'none' OR EXISTS (
 SELECT 1 FROM permit_applications a WHERE a.tenant_id = p.tenant_id
 AND a.permit_type_id = p.id AND a.status IN ('waitlisted','offered')
)) ORDER BY p.name, p.id;
