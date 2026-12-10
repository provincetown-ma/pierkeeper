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
       COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS applicant_name,
       max(m.created_at)::timestamptz AS latest_at, count(*)::int AS unread
FROM permit_applications a
JOIN permit_types pt ON pt.id = a.permit_type_id
JOIN users u ON u.id = a.user_id
LEFT JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
JOIN application_messages m ON m.application_id = a.id AND m.author_role = 'applicant'
LEFT JOIN application_message_reads r ON r.application_id = a.id AND r.user_id = sqlc.arg(user_id)
LEFT JOIN LATERAL (
    SELECT p.permit_number FROM permits p WHERE p.application_id = a.id ORDER BY p.created_at DESC LIMIT 1
) pm ON true
WHERE r.read_at IS NULL OR m.created_at > r.read_at
GROUP BY a.id, a.application_number, a.created_at, pt.name, pm.permit_number, i.display_name, ie.email, i.phone;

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

-- name: ListVesselThreadItemsForOwner :many
-- The member's vessel threads (not of a removed vessel) with the staff/system messages newer than
-- their read, whether the harbormaster waits for a reply, and the latest staff/system message
-- (its time and its photos the owner can see). The caller keeps a thread that is unread OR
-- awaiting the owner: a question stays under the bell until the owner replies.
SELECT th.vessel_id, v.name AS vessel_name, th.awaiting_owner,
       lm.created_at AS latest_at, lm.photos,
       (SELECT count(*) FROM vessel_messages m2 WHERE m2.thread_id = th.id AND m2.author_role IN ('staff', 'system')
          AND (r.read_at IS NULL OR m2.created_at > r.read_at))::int AS unread
FROM vessel_threads th
JOIN vessels v ON v.id = th.vessel_id
JOIN LATERAL (
    SELECT m.created_at,
           (SELECT count(*) FROM vessel_message_photos mp JOIN vessel_photos p ON p.id = mp.photo_id
            WHERE mp.message_id = m.id AND p.removed_at IS NULL AND (p.source = 'owner' OR p.shared_with_owner))::int AS photos
    FROM vessel_messages m WHERE m.thread_id = th.id AND m.author_role IN ('staff', 'system')
    ORDER BY m.created_at DESC, m.id DESC LIMIT 1
) lm ON true
LEFT JOIN vessel_message_reads r ON r.thread_id = th.id AND r.user_id = sqlc.arg(user_id)
WHERE th.owner_user_id = sqlc.arg(user_id) AND v.removed_at IS NULL;

-- name: ListUnreadVesselThreadsForAdmin :many
-- Vessel threads with an owner message newer than this admin's last read.
SELECT th.vessel_id, v.name AS vessel_name,
       COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS owner_name,
       max(m.created_at)::timestamptz AS latest_at, count(*)::int AS unread
FROM vessel_threads th
JOIN vessels v ON v.id = th.vessel_id
JOIN users u ON u.id = th.owner_user_id
LEFT JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
JOIN vessel_messages m ON m.thread_id = th.id AND m.author_role = 'owner'
LEFT JOIN vessel_message_reads r ON r.thread_id = th.id AND r.user_id = sqlc.arg(user_id)
WHERE r.read_at IS NULL OR m.created_at > r.read_at
GROUP BY th.vessel_id, v.name, i.display_name, ie.email, i.phone;

-- name: ListPersonThreadItemsForPerson :many
-- The member's direct office thread with staff/system messages newer than their read,
-- whether the harbormaster awaits a reply, and the latest staff/system message time.
SELECT th.user_id, th.awaiting_person, lm.created_at AS latest_at,
       (SELECT count(*) FROM person_messages m2 WHERE m2.thread_id = th.id AND m2.author_role IN ('staff', 'system')
          AND (r.read_at IS NULL OR m2.created_at > r.read_at))::int AS unread
FROM person_threads th
JOIN LATERAL (
    SELECT m.created_at
    FROM person_messages m WHERE m.thread_id = th.id AND m.author_role IN ('staff', 'system')
    ORDER BY m.created_at DESC, m.id DESC LIMIT 1
) lm ON true
LEFT JOIN person_message_reads r ON r.thread_id = th.id AND r.user_id = sqlc.arg(user_id)
WHERE th.user_id = sqlc.arg(user_id);

-- name: ListUnreadPersonThreadsForAdmin :many
-- Direct office threads with a resident message newer than this admin's last read.
SELECT th.user_id,
       COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS person_name,
       max(m.created_at)::timestamptz AS latest_at, count(*)::int AS unread
FROM person_threads th
JOIN users u ON u.id = th.user_id
LEFT JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
JOIN person_messages m ON m.thread_id = th.id AND m.author_role = 'person'
LEFT JOIN person_message_reads r ON r.thread_id = th.id AND r.user_id = sqlc.arg(user_id)
WHERE r.read_at IS NULL OR m.created_at > r.read_at
GROUP BY th.user_id, i.display_name, ie.email, i.phone;

-- name: ListAlertPatonsForAdmin :many
-- Private aids to navigation whose latest check reports an alert state.
SELECT p.id, p.aid_name, p.llnr_or_local_id, p.waterway,
       lc.status AS latest_status, lc.checked_at AS latest_checked_at, lc.notes AS latest_notes
FROM patons p
JOIN LATERAL (
    SELECT c.status, c.checked_at, c.notes
    FROM paton_checks c
    WHERE c.paton_id = p.id
    ORDER BY c.checked_at DESC, c.created_at DESC, c.id DESC
    LIMIT 1
) lc ON true
WHERE p.removed_at IS NULL
  AND lc.status IN ('off_station', 'missing', 'damaged')
ORDER BY lc.checked_at DESC, p.id;

-- name: ListOverdueInvoicesForAdmin :many
-- Open invoices issued before cutoff with a positive owed balance.
SELECT i.id, i.invoice_number, i.issued_at, i.memo,
       COALESCE(NULLIF(ident.display_name, ''), ident_e.email, ident.phone, '')::text AS holder_name,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status = 'owed'), 0)::int AS balance_cents
FROM invoices i
JOIN users u ON u.id = i.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
WHERE i.status = 'open'
  AND i.issued_at < sqlc.arg(cutoff)::timestamptz
  AND COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status = 'owed'), 0) > 0
ORDER BY i.issued_at ASC, i.id;
