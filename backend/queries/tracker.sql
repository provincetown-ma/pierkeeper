-- The tracker of the platform console (#301). Platform tables with no RLS: the service uses
-- store.Queries() and store.WithTx, never WithTenantTx.

-- name: ListTrackerItems :many
-- The filters are optional (NULL is any). open: true lists the open items, false the closed
-- ones. q matches the number, the title and the text (the caller escapes % and _).
SELECT i.id, i.number, i.kind, i.title, i.status, i.priority, i.areas, i.verified, i.partly_built,
  i.reporter_name, i.source, i.created_at, i.updated_at, i.closed_at
FROM tracker_items i
WHERE (sqlc.narg('kind')::text IS NULL OR i.kind = sqlc.narg('kind')::text)
  AND (sqlc.narg('status')::text IS NULL OR i.status = sqlc.narg('status')::text)
  AND (sqlc.narg('open')::boolean IS NULL OR (i.closed_at IS NULL) = sqlc.narg('open')::boolean)
  AND (sqlc.narg('priority')::text IS NULL OR i.priority = sqlc.narg('priority')::text)
  AND (sqlc.narg('area')::text IS NULL OR sqlc.narg('area')::text = ANY (i.areas))
  AND (sqlc.narg('q')::text IS NULL
       OR i.number::text = sqlc.narg('q')::text
       OR i.title ILIKE '%' || sqlc.narg('q')::text || '%' ESCAPE '\'
       OR concat_ws(' ', i.what_it_does, i.how_it_does_it, i.what_happened, i.what_should_have_happened,
            i.steps_to_recreate) ILIKE '%' || sqlc.narg('q')::text || '%' ESCAPE '\')
ORDER BY i.updated_at DESC, i.number DESC
LIMIT 1000;

-- name: GetTrackerItemByNumber :one
SELECT i.*, t.slug AS municipality_slug, t.name AS municipality_name, d.number AS duplicate_of_number
FROM tracker_items i
LEFT JOIN tenants t ON t.id = i.tenant_id
LEFT JOIN tracker_items d ON d.id = i.duplicate_of_id
WHERE i.number = $1;

-- name: LockTrackerItemByNumber :one
SELECT * FROM tracker_items WHERE number = $1 FOR UPDATE;

-- name: GetTrackerItemIDByNumber :one
SELECT id FROM tracker_items WHERE number = $1;

-- name: InsertTrackerItem :one
INSERT INTO tracker_items (kind, title, what_it_does, how_it_does_it, what_happened, what_should_have_happened,
  steps_to_recreate, priority, areas, tenant_id, page_url, reporter_identity_id, reporter_name)
VALUES ($1, $2, $3, $4, $5, $6, $7, sqlc.narg('priority'), $8, sqlc.narg('tenant_id'), $9,
  sqlc.narg('reporter_identity_id'), $10)
RETURNING *;

-- name: UpdateTrackerItem :one
-- closed_at keeps the first time the item closed, and clears when it opens again.
UPDATE tracker_items SET kind = $2, title = $3, what_it_does = $4, how_it_does_it = $5, what_happened = $6,
  what_should_have_happened = $7, steps_to_recreate = $8, status = $9, duplicate_of_id = sqlc.narg('duplicate_of_id'),
  priority = sqlc.narg('priority'), areas = $10, verified = $11, partly_built = $12,
  tenant_id = sqlc.narg('tenant_id'), page_url = $13, updated_at = now(),
  closed_at = CASE WHEN $9 IN ('done', 'will_not_do', 'duplicate') THEN COALESCE(closed_at, now()) ELSE NULL END
WHERE id = $1
RETURNING *;

-- name: TouchTrackerItem :exec
UPDATE tracker_items SET updated_at = now() WHERE id = $1;

-- name: ListTrackerItemLinks :many
SELECT * FROM tracker_item_links WHERE item_id = $1 ORDER BY created_at, id;

-- name: InsertTrackerItemLink :one
INSERT INTO tracker_item_links (item_id, kind, url) VALUES ($1, $2, $3)
ON CONFLICT (item_id, url) DO NOTHING
RETURNING *;

-- name: DeleteTrackerItemLink :one
DELETE FROM tracker_item_links WHERE id = $1 AND item_id = $2 RETURNING *;

-- name: TrackerTenantExists :one
SELECT EXISTS (SELECT 1 FROM tenants WHERE id = $1);
