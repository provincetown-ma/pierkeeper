-- Messages to customers ("broadcasts") and the permission that gates them.
--
-- 1. Permissions. A permission is a named capability held by an admin membership, on top of
--    the role. The first is messages.send (send a message to customers). Every admin who
--    exists today keeps the ability: the backfill grants it to them.
ALTER TABLE users ADD COLUMN permissions text[] NOT NULL DEFAULT '{}';
UPDATE users SET permissions = ARRAY['messages.send'] WHERE role = 'admin';

-- 2. The tenant's admin audit log (convention #11): who changed what, and when.
CREATE TABLE admin_audit_log (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    actor_user_id  uuid REFERENCES users(id) ON DELETE SET NULL, -- NULL = a platform super-admin with no membership
    actor_email    text NOT NULL,
    action         text NOT NULL,
    target_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    detail         jsonb NOT NULL DEFAULT '{}',
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_admin_audit_log_tenant ON admin_audit_log (tenant_id, created_at DESC);
ALTER TABLE admin_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON admin_audit_log
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- 3. A broadcast is one message sent to many people. Its audience filter and the exact
--    list of recipients are both kept: the filter says WHY, the list says WHO.
CREATE TABLE broadcasts (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    sender_user_id   uuid REFERENCES users(id) ON DELETE SET NULL,
    sender_email     text NOT NULL,
    subject          text NOT NULL CHECK (subject <> ''),
    body             text NOT NULL CHECK (body <> ''),
    channels         text[] NOT NULL CHECK (cardinality(channels) > 0 AND channels <@ ARRAY['email','sms','in_app']),
    audience         jsonb NOT NULL DEFAULT '{}',
    audience_summary text NOT NULL DEFAULT '',
    recipient_count  integer NOT NULL DEFAULT 0,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_broadcasts_tenant ON broadcasts (tenant_id, created_at DESC);
ALTER TABLE broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE broadcasts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON broadcasts
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- One row per person a broadcast went to. read_at is the in-app read state.
CREATE TABLE broadcast_recipients (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    broadcast_id uuid NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email        text NOT NULL,
    name         text NOT NULL DEFAULT '',
    phone        text NOT NULL DEFAULT '', -- from the profile when sent; for text messages
    read_at      timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (broadcast_id, user_id)
);
CREATE INDEX idx_broadcast_recipients_tenant ON broadcast_recipients (tenant_id);
CREATE INDEX idx_broadcast_recipients_user ON broadcast_recipients (user_id, created_at DESC);
ALTER TABLE broadcast_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE broadcast_recipients FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON broadcast_recipients
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- One row per recipient per channel. A background sender moves pending → sending → sent or
-- failed; skipped means the channel could not reach the person (no phone for a text).
CREATE TABLE broadcast_deliveries (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    broadcast_id     uuid NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
    recipient_id     uuid NOT NULL REFERENCES broadcast_recipients(id) ON DELETE CASCADE,
    channel          text NOT NULL CHECK (channel IN ('email','sms','in_app')),
    status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','sending','sent','failed','skipped')),
    detail           text NOT NULL DEFAULT '',
    email_message_id uuid REFERENCES email_messages(id) ON DELETE SET NULL,
    attempted_at     timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (recipient_id, channel)
);
CREATE INDEX idx_broadcast_deliveries_tenant ON broadcast_deliveries (tenant_id);
CREATE INDEX idx_broadcast_deliveries_broadcast ON broadcast_deliveries (broadcast_id);
CREATE INDEX idx_broadcast_deliveries_pending ON broadcast_deliveries (tenant_id) WHERE status IN ('pending','sending');
ALTER TABLE broadcast_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE broadcast_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON broadcast_deliveries
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
