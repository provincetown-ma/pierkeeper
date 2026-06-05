-- Waitlist offer-cycle queries (Slice 2 / Task B2). Run inside WithTenantTx (RLS-scoped).
-- FIFO ordering is by waitlisted_at; status IN ('waitlisted','offered') = "still in line"
-- (an offered application keeps its place so a decline-to-stay preserves position).

-- name: WaitlistPosition :one
-- The FIFO position (1-based, by waitlisted_at) of an application within its permit type's
-- waitlist, plus the waitlist size. Only meaningful for waitlisted/offered apps. Position is
-- "how many in-line apps for this type have an earlier-or-equal waitlisted_at" (ties → same
-- ordering as rank()); size is the count of in-line apps for the type.
SELECT
  (SELECT count(*)::int FROM permit_applications b
     WHERE b.permit_type_id = a.permit_type_id
       AND b.status IN ('waitlisted','offered')
       AND b.waitlisted_at < a.waitlisted_at) + 1 AS pos,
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
       rank() OVER (PARTITION BY a.permit_type_id ORDER BY a.waitlisted_at) AS position,
       u.email, u.display_name
FROM permit_applications a
  JOIN users u ON u.id = a.user_id
WHERE a.permit_type_id = $1 AND a.status IN ('waitlisted','offered')
ORDER BY a.waitlisted_at;

-- name: SetWaitlisted :exec
-- Move an application onto the waitlist, (re)stamping waitlisted_at = now() so it joins the
-- back of the line. Used by the HM Waitlist action — NOT by decline-to-stay (which must
-- preserve the original waitlisted_at to keep position).
UPDATE permit_applications
SET status = 'waitlisted', waitlisted_at = now(), updated_at = now()
WHERE id = $1;

-- name: OpenWaitlistForApplication :exec
-- Open the waitlist flag on the permit type an application belongs to, so subsequent new
-- applications for that type auto-waitlist (B1 behavior).
UPDATE permit_types SET waitlist_open = true
WHERE permit_types.id = (SELECT pa.permit_type_id FROM permit_applications pa WHERE pa.id = $1);

-- name: GetApplicationPermitTypeID :one
-- The permit_type_id for an application (used to drive auto-advance after a decline).
SELECT permit_type_id FROM permit_applications WHERE id = $1;
