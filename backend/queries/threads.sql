-- Direct person threads and tenure-scoped mooring threads (migration 0136).
-- Every query runs inside WithTenantTx (RLS).

-- ── Person threads ────────────────────────────────────────────────────────────

-- name: GetPersonMemberForThread :one
SELECT u.id, u.identity_id, u.status AS user_status, i.status AS identity_status,
       COALESCE(ie.email, '')::text AS email,
       COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS name
FROM users u
JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE u.id = $1;

-- name: GetPersonThreadByUser :one
SELECT id, tenant_id, user_id, awaiting_person, last_message_at, created_at
FROM person_threads
WHERE user_id = $1;

-- name: UpsertPersonThread :one
INSERT INTO person_threads (tenant_id, user_id)
VALUES (sqlc.arg(tenant_id), sqlc.arg(user_id))
ON CONFLICT (tenant_id, user_id) DO UPDATE SET user_id = EXCLUDED.user_id
RETURNING id, tenant_id, user_id, awaiting_person, last_message_at, created_at;

-- name: InsertPersonMessage :one
INSERT INTO person_messages (
    tenant_id, thread_id, author_role, author_user_id, author_identity_id, author_name, body, asks_reply
)
VALUES (
    sqlc.arg(tenant_id), sqlc.arg(thread_id), sqlc.arg(author_role), sqlc.narg(author_user_id),
    sqlc.narg(author_identity_id), sqlc.arg(author_name), sqlc.arg(body), sqlc.arg(asks_reply)
)
RETURNING id, created_at;

-- name: TouchPersonThread :exec
UPDATE person_threads
SET last_message_at = now(), awaiting_person = sqlc.arg(awaiting_person)
WHERE id = sqlc.arg(id);

-- name: TouchPersonThreadKeepAwaiting :exec
UPDATE person_threads
SET last_message_at = now()
WHERE id = $1;

-- name: MarkPersonThreadRead :exec
INSERT INTO person_message_reads (tenant_id, user_id, thread_id, read_at)
VALUES (sqlc.arg(tenant_id), sqlc.arg(user_id), sqlc.arg(thread_id), now())
ON CONFLICT (user_id, thread_id) DO UPDATE SET read_at = now();

-- name: GetPersonThreadRead :one
SELECT read_at
FROM person_message_reads
WHERE user_id = sqlc.arg(user_id) AND thread_id = sqlc.arg(thread_id);

-- name: ListPersonThreadMessages :many
SELECT id, author_role, author_user_id, author_identity_id, author_name, body, asks_reply,
       email_requested, email_status, created_at
FROM person_messages
WHERE thread_id = $1
ORDER BY created_at, id;

-- ── Mooring threads ───────────────────────────────────────────────────────────

-- name: GetMooringForThread :one
SELECT id, label, status, physical_state, removed_at, owner_user_id
FROM moorings
WHERE id = $1;

-- name: ListActiveMooringPermitHolders :many
SELECT DISTINCT holder_user_id
FROM permits
WHERE mooring_id = $1 AND status = 'active'
ORDER BY holder_user_id;

-- name: GetMooringThreadByMooringAndHolder :one
SELECT id, tenant_id, mooring_id, holder_user_id, awaiting_holder, last_message_at, created_at
FROM mooring_threads
WHERE mooring_id = sqlc.arg(mooring_id) AND holder_user_id = sqlc.arg(holder_user_id);

-- name: ListMooringThreadsByMooring :many
SELECT th.id, th.tenant_id, th.mooring_id, th.holder_user_id, th.awaiting_holder,
       th.last_message_at, th.created_at,
       COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS holder_name,
       COALESCE(ie.email, '')::text AS holder_email
FROM mooring_threads th
JOIN users u ON u.id = th.holder_user_id
LEFT JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE th.mooring_id = $1
ORDER BY th.last_message_at DESC, th.created_at DESC, th.id;

-- name: UpsertMooringThread :one
INSERT INTO mooring_threads (tenant_id, mooring_id, holder_user_id)
VALUES (sqlc.arg(tenant_id), sqlc.arg(mooring_id), sqlc.arg(holder_user_id))
ON CONFLICT (tenant_id, mooring_id, holder_user_id) DO UPDATE SET holder_user_id = EXCLUDED.holder_user_id
RETURNING id, tenant_id, mooring_id, holder_user_id, awaiting_holder, last_message_at, created_at;

-- name: InsertMooringMessage :one
INSERT INTO mooring_messages (
    tenant_id, thread_id, author_role, author_user_id, author_identity_id, author_name, body, asks_reply
)
VALUES (
    sqlc.arg(tenant_id), sqlc.arg(thread_id), sqlc.arg(author_role), sqlc.narg(author_user_id),
    sqlc.narg(author_identity_id), sqlc.arg(author_name), sqlc.arg(body), sqlc.arg(asks_reply)
)
RETURNING id, created_at;

-- name: TouchMooringThread :exec
UPDATE mooring_threads
SET last_message_at = now(), awaiting_holder = sqlc.arg(awaiting_holder)
WHERE id = sqlc.arg(id);

-- name: TouchMooringThreadKeepAwaiting :exec
UPDATE mooring_threads
SET last_message_at = now()
WHERE id = $1;

-- name: MarkMooringThreadRead :exec
INSERT INTO mooring_message_reads (tenant_id, user_id, thread_id, read_at)
VALUES (sqlc.arg(tenant_id), sqlc.arg(user_id), sqlc.arg(thread_id), now())
ON CONFLICT (user_id, thread_id) DO UPDATE SET read_at = now();

-- name: GetMooringThreadRead :one
SELECT read_at
FROM mooring_message_reads
WHERE user_id = sqlc.arg(user_id) AND thread_id = sqlc.arg(thread_id);

-- name: ListMooringThreadMessages :many
SELECT id, author_role, author_user_id, author_identity_id, author_name, body, asks_reply,
       email_requested, email_status, created_at
FROM mooring_messages
WHERE thread_id = $1
ORDER BY created_at, id;

-- name: ListMooringThreadMessagesForHolder :many
-- Tenure-scoped read: a holder only reads messages in threads keyed to (tenant, mooring, holder_user_id).
SELECT m.id, m.thread_id, m.author_role, m.author_user_id, m.author_identity_id, m.author_name,
       m.body, m.asks_reply, m.email_requested, m.email_status, m.created_at
FROM mooring_messages m
JOIN mooring_threads th ON th.id = m.thread_id
WHERE th.mooring_id = sqlc.arg(mooring_id) AND th.holder_user_id = sqlc.arg(holder_user_id)
ORDER BY m.created_at, m.id;

-- name: ListAllMooringMessagesForAdmin :many
-- Admin-only read across all tenure threads for a mooring.
SELECT m.id, m.thread_id, th.holder_user_id,
       COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS holder_name,
       COALESCE(ie.email, '')::text AS holder_email,
       m.author_role, m.author_user_id, m.author_identity_id, m.author_name,
       m.body, m.asks_reply, m.email_requested, m.email_status, m.created_at
FROM mooring_messages m
JOIN mooring_threads th ON th.id = m.thread_id
JOIN users u ON u.id = th.holder_user_id
LEFT JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE th.mooring_id = $1
ORDER BY m.created_at, m.id;
