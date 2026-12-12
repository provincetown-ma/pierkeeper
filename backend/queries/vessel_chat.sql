-- Vessel conversations (migration 0086): one thread per (vessel, municipality) between the
-- harbormaster and the vessel's owner. Every query runs inside WithTenantTx (RLS).

-- name: GetVesselThreadByVessel :one
SELECT id, tenant_id, vessel_id, owner_user_id, awaiting_owner, last_message_at, created_at
FROM vessel_threads WHERE vessel_id = $1;

-- name: UpsertVesselThread :one
-- Find or create the thread of a vessel here. The owner's membership is refreshed.
INSERT INTO vessel_threads (tenant_id, vessel_id, owner_user_id)
VALUES (sqlc.arg(tenant_id), sqlc.arg(vessel_id), sqlc.arg(owner_user_id))
ON CONFLICT (tenant_id, vessel_id) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id
RETURNING id, tenant_id, vessel_id, owner_user_id, awaiting_owner, last_message_at, created_at;

-- name: InsertVesselMessage :one
INSERT INTO vessel_messages (tenant_id, thread_id, author_role, author_user_id, author_identity_id, author_name, body, asks_reply)
VALUES (sqlc.arg(tenant_id), sqlc.arg(thread_id), sqlc.arg(author_role), sqlc.narg(author_user_id), sqlc.narg(author_identity_id),
        sqlc.arg(author_name), sqlc.arg(body), sqlc.arg(asks_reply))
RETURNING id, created_at;

-- name: InsertVesselMessagePhoto :exec
INSERT INTO vessel_message_photos (tenant_id, message_id, photo_id, position)
VALUES (sqlc.arg(tenant_id), sqlc.arg(message_id), sqlc.arg(photo_id), sqlc.arg(position));

-- name: TouchVesselThread :exec
-- A new message: the thread moves to the top and awaiting_owner takes the new value (true
-- when a staff message asks for a reply; false when the owner replied).
UPDATE vessel_threads SET last_message_at = now(), awaiting_owner = sqlc.arg(awaiting_owner)
WHERE id = sqlc.arg(id);

-- name: TouchVesselThreadKeepAwaiting :exec
-- A system entry: the thread moves to the top; awaiting_owner does not change.
UPDATE vessel_threads SET last_message_at = now() WHERE id = $1;

-- name: MarkVesselThreadRead :exec
INSERT INTO vessel_message_reads (tenant_id, user_id, thread_id, read_at)
VALUES (sqlc.arg(tenant_id), sqlc.arg(user_id), sqlc.arg(thread_id), now())
ON CONFLICT (user_id, thread_id) DO UPDATE SET read_at = now();

-- name: GetVesselThreadRead :one
SELECT read_at FROM vessel_message_reads WHERE user_id = sqlc.arg(user_id) AND thread_id = sqlc.arg(thread_id);

-- name: ListVesselThreadMessages :many
-- The messages of a thread, oldest first.
SELECT id, author_role, author_user_id, author_name, body, asks_reply, created_at, email_requested, email_status
FROM vessel_messages WHERE thread_id = $1
ORDER BY created_at, id;

-- name: SetVesselMessageEmailChoice :exec
UPDATE vessel_messages
SET email_requested = sqlc.arg(email_requested), email_status = sqlc.narg(email_status)
WHERE id = sqlc.arg(id);

-- name: SetVesselMessageEmailResult :exec
UPDATE vessel_messages SET email_status = sqlc.arg(email_status)
WHERE id = sqlc.arg(id) AND email_requested IS TRUE;

-- name: ListVesselThreadMessagePhotos :many
-- The photos linked to the messages of a thread, with the columns the visibility rule needs.
SELECT mp.message_id, mp.position, p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner,
       p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at
FROM vessel_message_photos mp
JOIN vessel_messages m ON m.id = mp.message_id
JOIN vessel_photos p ON p.id = mp.photo_id
WHERE m.thread_id = $1 AND p.removed_at IS NULL
ORDER BY mp.message_id, mp.position;

-- name: ListVesselTimelineRecords :many
-- The vessel's applications and permits here (a permit reaches a vessel only through its
-- application): applied, granted, renewed, revoked (the audit events), expired (dated at
-- period_end). Run inside WithTenantTx (RLS).
SELECT x.kind, x.at, x.application_id, x.permit_id, x.permit_number, x.type_name,
       x.application_number, x.application_created_at
FROM (
  SELECT 'applied'::text AS kind, pa.created_at AS at, pa.id AS application_id, NULL::uuid AS permit_id,
         ''::text AS permit_number, pt.name AS type_name, pa.application_number,
         pa.created_at AS application_created_at
  FROM permit_applications pa JOIN permit_types pt ON pt.id = pa.permit_type_id
  WHERE pa.vessel_id = sqlc.arg(vessel_id)
  UNION ALL
  SELECT 'granted', pm.created_at, pa.id, pm.id, pm.permit_number, pt.name, pa.application_number, pa.created_at
  FROM permits pm JOIN permit_applications pa ON pa.id = pm.application_id
  JOIN permit_types pt ON pt.id = pm.permit_type_id
  WHERE pa.vessel_id = sqlc.arg(vessel_id)
  UNION ALL
  SELECT CASE e.to_status WHEN 'permit_renewed' THEN 'renewed' ELSE 'revoked' END, e.created_at, pa.id,
         lp.id, COALESCE(lp.permit_number, ''), pt.name, pa.application_number, pa.created_at
  FROM permit_application_events e JOIN permit_applications pa ON pa.id = e.application_id
  JOIN permit_types pt ON pt.id = pa.permit_type_id
  LEFT JOIN LATERAL (SELECT p2.id, p2.permit_number FROM permits p2 WHERE p2.application_id = pa.id
                     ORDER BY p2.created_at DESC LIMIT 1) lp ON true
  WHERE pa.vessel_id = sqlc.arg(vessel_id) AND e.to_status IN ('permit_renewed', 'permit_revoked')
  UNION ALL
  SELECT e.to_status, e.created_at, pa.id, NULL::uuid, '', pt.name, pa.application_number, pa.created_at
  FROM permit_application_events e JOIN permit_applications pa ON pa.id = e.application_id
  JOIN permit_types pt ON pt.id = pa.permit_type_id
  WHERE pa.vessel_id = sqlc.arg(vessel_id)
    AND e.from_status IS NOT NULL
    AND e.to_status IN ('withdrawn', 'rejected', 'waitlisted', 'offered', 'awaiting_applicant', 'under_review', 'proposed', 'approved')
  UNION ALL
  SELECT 'expired', pm.period_end::timestamptz, pa.id, pm.id, pm.permit_number, pt.name, pa.application_number, pa.created_at
  FROM permits pm JOIN permit_applications pa ON pa.id = pm.application_id
  JOIN permit_types pt ON pt.id = pm.permit_type_id
  WHERE pa.vessel_id = sqlc.arg(vessel_id) AND pm.status = 'expired' AND pm.period_end IS NOT NULL
) x
ORDER BY x.at, x.kind;

-- name: ListVesselRecordKeys :many
-- One row per granted permit or ungranted application. Include historical applications.
SELECT x.id, x.application_id, x.permit_id, x.created_at
FROM (
  SELECT a.id, a.id AS application_id, NULL::uuid AS permit_id, a.created_at, a.user_id
  FROM permit_applications a
  WHERE a.vessel_id = sqlc.arg(vessel_id) AND NOT EXISTS (SELECT 1 FROM permits p WHERE p.application_id = a.id)
  UNION ALL
  SELECT p.id, a.id, p.id, p.created_at, a.user_id
  FROM permits p JOIN permit_applications a ON a.id = p.application_id
  WHERE a.vessel_id = sqlc.arg(vessel_id)
) x
WHERE sqlc.narg(owner_user_id)::uuid IS NULL OR x.user_id = sqlc.narg(owner_user_id)
ORDER BY x.created_at DESC, x.id;
