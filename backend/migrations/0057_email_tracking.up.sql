-- 0057_email_tracking.up.sql
-- Email delivery/open/click tracking — an audit trail the harbormaster uses to defend
-- decisions (e.g. reassigning a non-renewed mooring: "the notices were delivered, opened,
-- and the link was clicked, but the holder never acted"). Tenant-scoped + RLS forced like
-- all tenant data (convention #3). Provider = Postmark; events arrive via a webhook.

-- One row per applicant-facing email we send. provider_message_id is Postmark's MessageID —
-- the correlation key the webhook resolves events back to. The rollup columns
-- (delivered/opened/clicked/bounced) are denormalized from email_events for fast display.
CREATE TABLE email_messages (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    provider_message_id text,                       -- Postmark MessageID (null for the dev LogMailer)
    kind                text NOT NULL,              -- permit_granted | offer | waitlisted | hm_message | info_requested | ...
    subject             text NOT NULL DEFAULT '',
    recipient_email     text NOT NULL,
    recipient_user_id   uuid REFERENCES users(id) ON DELETE SET NULL,            -- the membership, when known
    application_id      uuid REFERENCES permit_applications(id) ON DELETE SET NULL,
    permit_id           uuid REFERENCES permits(id) ON DELETE SET NULL,
    application_message_id uuid REFERENCES application_messages(id) ON DELETE SET NULL, -- exact inline link for thread emails
    -- denormalized rollups (updated by the webhook as events arrive)
    delivered_at        timestamptz,
    first_opened_at     timestamptz,
    last_opened_at      timestamptz,
    open_count          integer NOT NULL DEFAULT 0,
    first_clicked_at    timestamptz,
    last_clicked_at     timestamptz,
    click_count         integer NOT NULL DEFAULT 0,
    bounced_at          timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_email_messages_tenant         ON email_messages (tenant_id);
CREATE INDEX idx_email_messages_application    ON email_messages (application_id);
CREATE INDEX idx_email_messages_appmessage     ON email_messages (application_message_id);
-- UNIQUE provider id (the webhook correlation key); partial so multiple null (dev) rows are allowed.
CREATE UNIQUE INDEX uq_email_messages_provider ON email_messages (provider_message_id) WHERE provider_message_id IS NOT NULL;
ALTER TABLE email_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON email_messages
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- One row per raw provider event (the evidence: when, which link, what client/IP).
CREATE TABLE email_events (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    email_message_id uuid NOT NULL REFERENCES email_messages(id) ON DELETE CASCADE,
    type             text NOT NULL CHECK (type IN ('delivered','opened','clicked','bounced','spam_complaint')),
    occurred_at      timestamptz NOT NULL,        -- provider's RecordedAt
    clicked_url      text,                         -- the link, for click events
    client_info      jsonb NOT NULL DEFAULT '{}',  -- ip / user-agent / mail client / os / bounce reason
    received_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_email_events_message ON email_events (email_message_id);
CREATE INDEX idx_email_events_tenant  ON email_events (tenant_id);
ALTER TABLE email_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON email_events
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- The Postmark webhook arrives with only a MessageID (no tenant/host context), but email_messages
-- is FORCE RLS and the app role is NOBYPASSRLS, so it can't look up the row cross-tenant. A
-- SECURITY DEFINER resolver (owned by the migration superuser) bypasses RLS to map the provider id
-- to its tenant + message id; the handler then does the event write inside the proper tenant tx.
-- SAFE: it returns only the single matching row's ids (no row data), EXECUTE limited to harbor_app.
-- Mirrors identity_memberships() (migration 0051).
CREATE FUNCTION email_message_for_provider(p_provider_id text)
RETURNS TABLE (email_message_id uuid, tenant_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id, tenant_id FROM email_messages WHERE provider_message_id = p_provider_id;
$$;
REVOKE ALL ON FUNCTION email_message_for_provider(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION email_message_for_provider(text) TO harbor_app;
