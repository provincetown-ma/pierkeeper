-- The feedback button (#25): a signed-in person files an item in the tracker. Platform table
-- with no RLS: the service uses store.WithTx.

-- name: LockTrackerFeedbackSender :exec
-- Serializes the messages of one person, so the limit of 10 in one hour holds when two
-- messages arrive at the same time. The lock ends with the transaction.
SELECT pg_advisory_xact_lock(hashtextextended('tracker_feedback:' || sqlc.arg('identity_id')::uuid::text, 0));

-- name: CountRecentTrackerFeedback :one
-- The messages that one person sent in the last hour.
SELECT count(*)::integer FROM tracker_items
WHERE source = 'feedback' AND reporter_identity_id = sqlc.arg('identity_id')::uuid
  AND created_at > now() - interval '1 hour';

-- name: InsertTrackerFeedbackItem :one
INSERT INTO tracker_items (kind, title, what_it_does, what_happened, tenant_id, page_url,
  reporter_identity_id, reporter_name, source)
VALUES ($1, $2, $3, $4, sqlc.narg('tenant_id'), $5, $6, $7, 'feedback')
RETURNING *;
