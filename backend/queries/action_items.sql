-- Action items (the notification bell). Every item is derived from the data that records it;
-- only "read" for a message thread is stored (application_message_reads).

-- name: MarkApplicationRead :exec
-- The viewer has read this record's thread up to now.
INSERT INTO application_message_reads (tenant_id, user_id, application_id, read_at)
VALUES (sqlc.arg(tenant_id), sqlc.arg(user_id), sqlc.arg(application_id), now())
ON CONFLICT (user_id, application_id) DO UPDATE SET read_at = now();

-- name: ListUnreadThreadsForApplicant :many
-- The applicant's records with a harbormaster message newer than their last read.
SELECT a.id AS application_id, a.application_number, a.created_at AS applied_at, pt.name AS permit_type_name,
       COALESCE(pm.permit_number, '')::text AS permit_number,
       max(m.created_at)::timestamptz AS latest_at, count(*)::int AS unread
FROM permit_applications a
JOIN permit_types pt ON pt.id = a.permit_type_id
JOIN application_messages m ON m.application_id = a.id AND m.author_role = 'hm'
LEFT JOIN application_message_reads r ON r.application_id = a.id AND r.user_id = sqlc.arg(user_id)
LEFT JOIN LATERAL (
    SELECT p.permit_number FROM permits p WHERE p.application_id = a.id ORDER BY p.created_at DESC LIMIT 1
) pm ON true
WHERE a.user_id = sqlc.arg(user_id) AND (r.read_at IS NULL OR m.created_at > r.read_at)
GROUP BY a.id, a.application_number, a.created_at, pt.name, pm.permit_number;

-- name: ListUnreadThreadsForAdmin :many
-- Records with an applicant message newer than this admin's last read.
SELECT a.id AS application_id, a.application_number, a.created_at AS applied_at, pt.name AS permit_type_name,
       COALESCE(pm.permit_number, '')::text AS permit_number,
       COALESCE(NULLIF(i.display_name, ''), u.email)::text AS applicant_name,
       max(m.created_at)::timestamptz AS latest_at, count(*)::int AS unread
FROM permit_applications a
JOIN permit_types pt ON pt.id = a.permit_type_id
JOIN users u ON u.id = a.user_id
LEFT JOIN identities i ON i.id = u.identity_id
JOIN application_messages m ON m.application_id = a.id AND m.author_role = 'applicant'
LEFT JOIN application_message_reads r ON r.application_id = a.id AND r.user_id = sqlc.arg(user_id)
LEFT JOIN LATERAL (
    SELECT p.permit_number FROM permits p WHERE p.application_id = a.id ORDER BY p.created_at DESC LIMIT 1
) pm ON true
WHERE r.read_at IS NULL OR m.created_at > r.read_at
GROUP BY a.id, a.application_number, a.created_at, pt.name, pm.permit_number, i.display_name, u.email;

-- name: ListRenewalsDueForHolder :many
-- The holder's renewable active permits whose term ends by `soon` and whose renewal window
-- (period_end + grace) is still open on `today`. Renewing extends period_end, which clears it.
SELECT pm.id, pm.permit_number, pm.period_end, pt.name AS permit_type_name, pt.renewal_grace_days
FROM permits pm
JOIN permit_types pt ON pt.id = pm.permit_type_id
WHERE pm.holder_user_id = sqlc.arg(holder_user_id) AND pm.status = 'active' AND pt.renewable
  AND pm.period_end IS NOT NULL
  AND pm.period_end <= sqlc.arg(soon)::date
  AND pm.period_end + pt.renewal_grace_days >= sqlc.arg(today)::date
ORDER BY pm.period_end;

-- name: ListNumberlessOrphanPermits :many
-- Active permits with no number and no source application (pre-0025 backfills). The queue
-- covers every permit that has an application.
SELECT pm.id, pt.name AS permit_type_name, pm.created_at
FROM permits pm
JOIN permit_types pt ON pt.id = pm.permit_type_id
WHERE pm.status = 'active' AND pm.permit_number = '' AND pm.application_id IS NULL;
