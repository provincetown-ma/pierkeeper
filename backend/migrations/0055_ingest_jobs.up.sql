-- 0055_ingest_jobs.up.sql
-- Async ingest job queue. A large raster upload (e.g. the full-res sonar mosaic) is staged to
-- object storage and ingested by a background worker in memory-flat windows — the HTTP request
-- returns a job id immediately and the UI polls status. Tenant-scoped + RLS forced: the worker
-- claims per-tenant (mirroring the expiration sweep's enumerate-tenants → WithTenantTx pattern),
-- and the status read is RLS-scoped to the owning tenant.

CREATE TABLE ingest_jobs (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    kind          text NOT NULL CHECK (kind IN ('sonar')),
    status        text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','running','succeeded','failed')),
    staging_key   text NOT NULL,                 -- object-storage key of the staged upload
    original_name text NOT NULL DEFAULT '',
    windows_total integer NOT NULL DEFAULT 0,     -- progress: total windows to ingest
    windows_done  integer NOT NULL DEFAULT 0,     -- progress: windows ingested so far
    error_message text NOT NULL DEFAULT '',
    survey_id     uuid,                            -- the sonar_surveys row created on success
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);
-- Worker claim: oldest pending first (partial index keeps it tiny).
CREATE INDEX idx_ingest_jobs_pending ON ingest_jobs (created_at) WHERE status = 'pending';
CREATE INDEX idx_ingest_jobs_tenant ON ingest_jobs (tenant_id);

ALTER TABLE ingest_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingest_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ingest_jobs
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Atomic visibility for the windowed sonar ingest: tiles insert incrementally over minutes, so a
-- survey is built INACTIVE and flipped active (dropping the prior) only when the whole ingest
-- succeeds — the public map never shows a half-rendered backdrop. Default true so the existing
-- (synchronous) sonar surveys + any backfilled rows stay visible.
ALTER TABLE sonar_surveys ADD COLUMN active boolean NOT NULL DEFAULT true;
