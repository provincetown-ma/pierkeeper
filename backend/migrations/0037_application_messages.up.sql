-- Phase 2: HM↔applicant message thread on an application + the `awaiting_applicant` status
-- (the HM requested more info; the app waits on the applicant's reply).

CREATE TABLE application_messages (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    application_id uuid NOT NULL REFERENCES permit_applications(id) ON DELETE CASCADE,
    author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    author_role    text NOT NULL CHECK (author_role IN ('hm','applicant','system')),
    body           text NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_application_messages_app ON application_messages (application_id, created_at);
CREATE INDEX idx_application_messages_tenant ON application_messages (tenant_id);
ALTER TABLE application_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON application_messages
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Add `awaiting_applicant` to the status CHECK (the up list from 0026 + the new value).
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_status_check;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','granted','rejected','withdrawn','proposed','waitlisted','offered','awaiting_applicant'));
