-- Waitlist offer-cycle queries (Slice 2 / Task B2). Run inside WithTenantTx (RLS-scoped).
-- FIFO ordering is by waitlisted_at; status IN ('waitlisted','offered') = "still in line"
-- (an offered application keeps its place so a decline-to-stay preserves position).

-- name: WaitlistPosition :one
-- The FIFO position (1-based, by waitlisted_at, NULLS LAST) of an application within its
-- permit type's waitlist, plus the waitlist size. Only meaningful for waitlisted/offered apps.
-- Position matches rank() OVER (ORDER BY a.waitlisted_at) in ListWaitlistForType: dated rows
-- come first, and missing historical waitlisted_at timestamps sort last instead of #1.
SELECT
  (SELECT count(*)::int FROM permit_applications b
     WHERE b.permit_type_id = a.permit_type_id
       AND b.status IN ('waitlisted','offered')
       AND ((a.waitlisted_at IS NOT NULL AND b.waitlisted_at < a.waitlisted_at)
            OR (a.waitlisted_at IS NULL AND b.waitlisted_at IS NOT NULL))) + 1 AS pos,
  (SELECT count(*)::int FROM permit_applications c
     WHERE c.permit_type_id = a.permit_type_id
       AND c.status IN ('waitlisted','offered')) AS sz
FROM permit_applications a
WHERE a.id = $1;

-- name: NextWaitlisted :one
-- The top *waitlisted* (NOT already offered) application for a permit type — the next in
-- line for auto-advance. FOR UPDATE SKIP LOCKED serializes concurrent advances.
SELECT id FROM permit_applications
WHERE permit_type_id = $1 AND status = 'waitlisted'
ORDER BY waitlisted_at
LIMIT 1
FOR UPDATE SKIP LOCKED;

-- name: ListWaitlistForType :many
-- The ordered waitlist for a permit type, for the admin view.
SELECT a.id, a.status, a.waitlisted_at,
       rank() OVER (PARTITION BY a.permit_type_id ORDER BY a.waitlisted_at NULLS LAST) AS position,
       COALESCE(ie.email, '')::text AS email,
       COALESCE(NULLIF(BTRIM(i.display_name), ''), NULLIF(BTRIM(i.profile_values->>'full_name'), ''), '')::text AS display_name,
       COALESCE(NULLIF(BTRIM(v.name), ''), NULLIF(BTRIM(a.vessel_name), ''), '')::text AS vessel_name,
       COALESCE(a.vessel_loa_ft, v.length_ft, 0)::float8 AS vessel_loa_ft,
       a.public_waitlist_details
FROM permit_applications a
  JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
  JOIN identities i ON i.id = u.identity_id
  LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
  LEFT JOIN vessels v ON v.id = a.vessel_id
WHERE a.permit_type_id = $1 AND a.status IN ('waitlisted','offered')
ORDER BY a.waitlisted_at NULLS LAST, a.id;

-- name: SetWaitlisted :exec
-- Move an application onto the waitlist, (re)stamping waitlisted_at = now() so it joins the
-- back of the line. Used by the HM Waitlist action — NOT by decline-to-stay (which must
-- preserve the original waitlisted_at to keep position).
UPDATE permit_applications
SET status = 'waitlisted', waitlisted_at = now(), updated_at = now()
WHERE id = $1;

-- name: OpenWaitlistForApplication :exec
-- Set the permit type an application belongs to to waitlist_mode='always', so subsequent new
-- applications for that type auto-waitlist (capacity-driven submit).
UPDATE permit_types SET waitlist_mode = 'always'
WHERE permit_types.id = (SELECT pa.permit_type_id FROM permit_applications pa WHERE pa.id = $1);
