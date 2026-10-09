-- The live activity feed (activity_feed, tenant-scoped, RLS — run via WithTenantTx).
-- feed.Record writes rows; the harbormaster's "Live activity" page reads them.

-- name: InsertActivity :one
INSERT INTO activity_feed (tenant_id, occurred_at, kind, category, prominence, actor_kind,
    actor_user_id, actor_name, subject_user_id, subject_name, vessel_id, vessel_name,
    application_id, permit_id, invoice_id, summary, link, detail)
VALUES (sqlc.arg(tenant_id), COALESCE(sqlc.narg(occurred_at)::timestamptz, now()), sqlc.arg(kind),
    sqlc.arg(category), sqlc.arg(prominence), sqlc.arg(actor_kind), sqlc.narg(actor_user_id),
    sqlc.arg(actor_name), sqlc.narg(subject_user_id), sqlc.arg(subject_name), sqlc.narg(vessel_id),
    sqlc.arg(vessel_name), sqlc.narg(application_id), sqlc.narg(permit_id), sqlc.narg(invoice_id),
    sqlc.arg(summary), sqlc.arg(link), sqlc.arg(detail))
RETURNING id;

-- name: FeedMemberName :one
-- A member's name now: the identity's display name, else the email.
SELECT COALESCE(NULLIF(i.display_name, ''), u.email)::text AS name
FROM users u JOIN identities i ON i.id = u.identity_id
WHERE u.id = $1;

-- name: ListActivityNewest :many
-- One page, newest first. A NULL filter is not applied. person matches the actor OR the
-- subject. before_id pages to older rows. The caller escapes % and _ in q.
SELECT * FROM activity_feed
WHERE (sqlc.narg(from_at)::timestamptz IS NULL OR occurred_at >= sqlc.narg(from_at)::timestamptz)
  AND (sqlc.narg(to_at)::timestamptz IS NULL OR occurred_at <= sqlc.narg(to_at)::timestamptz)
  AND (sqlc.narg(person)::uuid IS NULL OR actor_user_id = sqlc.narg(person)::uuid OR subject_user_id = sqlc.narg(person)::uuid)
  AND (sqlc.narg(vessel)::uuid IS NULL OR vessel_id = sqlc.narg(vessel)::uuid)
  AND (sqlc.narg(categories)::text[] IS NULL OR category = ANY(sqlc.narg(categories)::text[]))
  AND (sqlc.narg(q)::text IS NULL OR summary ILIKE '%' || sqlc.narg(q)::text || '%'
       OR actor_name ILIKE '%' || sqlc.narg(q)::text || '%'
       OR subject_name ILIKE '%' || sqlc.narg(q)::text || '%'
       OR vessel_name ILIKE '%' || sqlc.narg(q)::text || '%')
  AND (sqlc.arg(include_minor)::boolean OR prominence = 'major')
  AND (sqlc.narg(before_id)::bigint IS NULL OR id < sqlc.narg(before_id)::bigint)
ORDER BY id DESC
LIMIT sqlc.arg(row_limit);

-- name: ListActivityOldest :many
-- One page, oldest first. The same filters; after_id pages to newer rows.
SELECT * FROM activity_feed
WHERE (sqlc.narg(from_at)::timestamptz IS NULL OR occurred_at >= sqlc.narg(from_at)::timestamptz)
  AND (sqlc.narg(to_at)::timestamptz IS NULL OR occurred_at <= sqlc.narg(to_at)::timestamptz)
  AND (sqlc.narg(person)::uuid IS NULL OR actor_user_id = sqlc.narg(person)::uuid OR subject_user_id = sqlc.narg(person)::uuid)
  AND (sqlc.narg(vessel)::uuid IS NULL OR vessel_id = sqlc.narg(vessel)::uuid)
  AND (sqlc.narg(categories)::text[] IS NULL OR category = ANY(sqlc.narg(categories)::text[]))
  AND (sqlc.narg(q)::text IS NULL OR summary ILIKE '%' || sqlc.narg(q)::text || '%'
       OR actor_name ILIKE '%' || sqlc.narg(q)::text || '%'
       OR subject_name ILIKE '%' || sqlc.narg(q)::text || '%'
       OR vessel_name ILIKE '%' || sqlc.narg(q)::text || '%')
  AND (sqlc.arg(include_minor)::boolean OR prominence = 'major')
  AND (sqlc.narg(after_id)::bigint IS NULL OR id > sqlc.narg(after_id)::bigint)
ORDER BY id ASC
LIMIT sqlc.arg(row_limit);

-- name: ListActivitySince :many
-- The live window: every row RECORDED at or after since, in (recorded_at, id) order. Rows
-- commit out of id order, so the page asks again with an overlap and drops the ids it has.
-- key_at + key_id continue a full page: only rows after that key.
SELECT * FROM activity_feed
WHERE recorded_at >= sqlc.arg(since)::timestamptz
  AND (sqlc.narg(key_at)::timestamptz IS NULL
       OR (recorded_at, id) > (sqlc.narg(key_at)::timestamptz, sqlc.narg(key_id)::bigint))
  AND (sqlc.narg(from_at)::timestamptz IS NULL OR occurred_at >= sqlc.narg(from_at)::timestamptz)
  AND (sqlc.narg(to_at)::timestamptz IS NULL OR occurred_at <= sqlc.narg(to_at)::timestamptz)
  AND (sqlc.narg(person)::uuid IS NULL OR actor_user_id = sqlc.narg(person)::uuid OR subject_user_id = sqlc.narg(person)::uuid)
  AND (sqlc.narg(vessel)::uuid IS NULL OR vessel_id = sqlc.narg(vessel)::uuid)
  AND (sqlc.narg(categories)::text[] IS NULL OR category = ANY(sqlc.narg(categories)::text[]))
  AND (sqlc.narg(q)::text IS NULL OR summary ILIKE '%' || sqlc.narg(q)::text || '%'
       OR actor_name ILIKE '%' || sqlc.narg(q)::text || '%'
       OR subject_name ILIKE '%' || sqlc.narg(q)::text || '%'
       OR vessel_name ILIKE '%' || sqlc.narg(q)::text || '%')
  AND (sqlc.arg(include_minor)::boolean OR prominence = 'major')
ORDER BY recorded_at, id
LIMIT sqlc.arg(row_limit);

-- name: CountActivityByCategory :many
-- The number of rows per category under the same filters (no paging), for the chips.
SELECT category, count(*)::bigint AS n FROM activity_feed
WHERE (sqlc.narg(from_at)::timestamptz IS NULL OR occurred_at >= sqlc.narg(from_at)::timestamptz)
  AND (sqlc.narg(to_at)::timestamptz IS NULL OR occurred_at <= sqlc.narg(to_at)::timestamptz)
  AND (sqlc.narg(person)::uuid IS NULL OR actor_user_id = sqlc.narg(person)::uuid OR subject_user_id = sqlc.narg(person)::uuid)
  AND (sqlc.narg(vessel)::uuid IS NULL OR vessel_id = sqlc.narg(vessel)::uuid)
  AND (sqlc.narg(q)::text IS NULL OR summary ILIKE '%' || sqlc.narg(q)::text || '%'
       OR actor_name ILIKE '%' || sqlc.narg(q)::text || '%'
       OR subject_name ILIKE '%' || sqlc.narg(q)::text || '%'
       OR vessel_name ILIKE '%' || sqlc.narg(q)::text || '%')
  AND (sqlc.arg(include_minor)::boolean OR prominence = 'major')
GROUP BY category;

-- name: ActivityClock :one
-- The database time now, for the feed's latestRecordedAt (the start of the next live window).
SELECT clock_timestamp()::timestamptz AS now;
