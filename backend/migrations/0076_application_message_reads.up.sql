-- Unread messages for the action items (the notification bell). A person has read a record's
-- thread up to read_at: a message from the OTHER party that is newer is unread. Opening the
-- record page marks it read. One row per (membership, application); an admin's reads are their
-- own, so each harbormaster sees their own unread messages.

CREATE TABLE application_message_reads (
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    application_id uuid NOT NULL REFERENCES permit_applications(id) ON DELETE CASCADE,
    read_at        timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, application_id)
);
CREATE INDEX idx_application_message_reads_tenant ON application_message_reads (tenant_id);
CREATE INDEX idx_application_message_reads_app ON application_message_reads (application_id);
ALTER TABLE application_message_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_message_reads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON application_message_reads
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Every message that exists today counts as read, for the applicant and for every admin, so
-- the bell does not open on launch day with the whole history of every thread in it.
INSERT INTO application_message_reads (tenant_id, user_id, application_id, read_at)
SELECT a.tenant_id, a.user_id, a.id, now()
FROM permit_applications a
WHERE EXISTS (SELECT 1 FROM application_messages m WHERE m.application_id = a.id)
ON CONFLICT DO NOTHING;

INSERT INTO application_message_reads (tenant_id, user_id, application_id, read_at)
SELECT a.tenant_id, u.id, a.id, now()
FROM permit_applications a
JOIN users u ON u.tenant_id = a.tenant_id AND u.role = 'admin'
WHERE EXISTS (SELECT 1 FROM application_messages m WHERE m.application_id = a.id)
ON CONFLICT DO NOTHING;
