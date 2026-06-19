-- Async ingest job queue. All run inside WithTenantTx (RLS scopes to the current tenant); the
-- worker enumerates tenants and claims per-tenant (mirroring SweepAllTenants), so no query needs
-- a tenant_id filter — RLS provides it.

-- name: EnqueueIngestJob :one
INSERT INTO ingest_jobs (tenant_id, kind, staging_key, original_name)
VALUES ($1, sqlc.arg(kind), sqlc.arg(staging_key), sqlc.arg(original_name))
RETURNING id, created_at;

-- name: ClaimNextIngestJob :one
-- Atomically claim the oldest pending job for the current tenant (FOR UPDATE SKIP LOCKED so
-- concurrent workers/poll cycles never grab the same one). pgx.ErrNoRows ⇒ nothing to do.
UPDATE ingest_jobs SET status = 'running', updated_at = now()
WHERE id = (
  SELECT id FROM ingest_jobs
  WHERE status = 'pending'
  ORDER BY created_at
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
RETURNING id, kind, staging_key, original_name;

-- name: SetIngestJobWindows :exec
UPDATE ingest_jobs SET windows_total = sqlc.arg(windows_total), updated_at = now() WHERE id = $1;

-- name: SetIngestJobProgress :exec
UPDATE ingest_jobs SET windows_done = sqlc.arg(windows_done), updated_at = now() WHERE id = $1;

-- name: CompleteIngestJob :exec
UPDATE ingest_jobs SET status = 'succeeded', survey_id = sqlc.arg(survey_id), updated_at = now()
WHERE id = $1;

-- name: FailIngestJob :exec
UPDATE ingest_jobs SET status = 'failed', error_message = sqlc.arg(error_message), updated_at = now()
WHERE id = $1;

-- name: GetIngestJob :one
SELECT id, kind, status, windows_total, windows_done, error_message, survey_id, created_at, updated_at
FROM ingest_jobs WHERE id = $1;

-- name: GetLatestIngestJobForKind :one
-- The most recent job for a kind (drives the Survey-data panel's status display on load).
SELECT id, kind, status, windows_total, windows_done, error_message, survey_id, created_at, updated_at
FROM ingest_jobs WHERE kind = sqlc.arg(kind)
ORDER BY created_at DESC LIMIT 1;

-- name: ResetStuckIngestJobs :exec
-- Startup recovery: a job left 'running' by a crash/deploy can never resume (its staged file +
-- partial tiles are orphaned), so mark it failed. Runs per-tenant on boot.
UPDATE ingest_jobs SET status = 'failed', error_message = 'interrupted by a restart', updated_at = now()
WHERE status = 'running';
