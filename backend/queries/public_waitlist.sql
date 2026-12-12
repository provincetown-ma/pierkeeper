-- All queries run inside WithTenantTx. Public queries never select emails, phones, or addresses.
-- name: PublicWaitlistEnabled :one
SELECT EXISTS(SELECT 1 FROM public_waitlist_settings WHERE tenant_id = $1 AND enabled)::boolean AS enabled;

-- name: SetPublicWaitlistEnabled :exec
INSERT INTO public_waitlist_settings (tenant_id, enabled)
VALUES ($1, $2)
ON CONFLICT (tenant_id) DO UPDATE SET enabled = EXCLUDED.enabled;

-- name: ListPublicWaitlist :many
WITH ranked AS (
 SELECT a.id, a.waitlisted_at,
        COALESCE(a.vessel_loa_ft, v.length_ft, 0)::float8 AS vessel_loa_ft,
        a.vessel_draft_ft,
        COALESCE(NULLIF(BTRIM(v.name), ''), NULLIF(BTRIM(a.vessel_name), ''), '')::text AS vessel_name,
        COALESCE(NULLIF(BTRIM(i.display_name), ''), NULLIF(BTRIM(i.profile_values->>'full_name'), ''), '')::text AS applicant_name,
        a.public_waitlist_details, a.rejected_mooring_offers,
        rank() OVER (ORDER BY a.waitlisted_at NULLS LAST) AS position
 FROM permit_applications a
   JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
   JOIN identities i ON i.id = u.identity_id
   LEFT JOIN vessels v ON v.id = a.vessel_id
 WHERE a.tenant_id = sqlc.arg(tenant_id) AND a.permit_type_id = sqlc.arg(permit_type_id)
   AND a.status IN ('waitlisted', 'offered')
)
SELECT position, waitlisted_at, vessel_loa_ft, vessel_draft_ft,
       vessel_name, applicant_name,
       public_waitlist_details, rejected_mooring_offers
FROM ranked
WHERE public_waitlist_details->>'suppressed' = 'false'
ORDER BY waitlisted_at NULLS LAST, id;

-- name: SetPublicWaitlistDetails :execrows
UPDATE permit_applications
SET public_waitlist_details = sqlc.arg(details),
    rejected_mooring_offers = COALESCE(sqlc.narg(deferrals), rejected_mooring_offers)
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
WHERE p.tenant_id = $1 AND p.removed_at IS NULL AND (p.waitlist_mode <> 'none' OR EXISTS (
 SELECT 1 FROM permit_applications a WHERE a.tenant_id = p.tenant_id
 AND a.permit_type_id = p.id AND a.status IN ('waitlisted','offered')
)) ORDER BY p.name, p.id;
