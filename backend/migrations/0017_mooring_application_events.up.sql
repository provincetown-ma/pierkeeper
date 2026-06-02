CREATE TABLE mooring_application_events (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    application_id uuid NOT NULL REFERENCES mooring_applications(id) ON DELETE CASCADE,
    from_status    text,
    to_status      text NOT NULL,
    actor_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
    actor_kind     text NOT NULL CHECK (actor_kind IN ('applicant','admin','system')),
    note           text NOT NULL DEFAULT '',
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_application_events_app ON mooring_application_events (application_id, created_at);
ALTER TABLE mooring_application_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_application_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_application_events
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
