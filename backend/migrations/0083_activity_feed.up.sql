-- 0083: the live activity feed. One row per interaction in a municipality, for the
-- harbormaster's "Live activity" page. The feed.Record helper writes a row inside the
-- transaction of the action. The names and the sentence are snapshots: a later rename does
-- not change history. Rows are kept forever (a municipal record).
CREATE TABLE activity_feed (
    id              bigserial PRIMARY KEY,
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    occurred_at     timestamptz NOT NULL DEFAULT now(),
    recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
    kind            text NOT NULL,
    category        text NOT NULL CHECK (category IN
                        ('applications','permits','messages','payments','sales','vessels',
                         'people','email','setup','system')),
    prominence      text NOT NULL CHECK (prominence IN ('major','minor')),
    actor_kind      text NOT NULL CHECK (actor_kind IN ('resident','staff','system')),
    actor_user_id   uuid,
    actor_name      text NOT NULL DEFAULT '',
    subject_user_id uuid,
    subject_name    text NOT NULL DEFAULT '',
    vessel_id       uuid,
    vessel_name     text NOT NULL DEFAULT '',
    application_id  uuid,
    permit_id       uuid,
    invoice_id      uuid,
    summary         text NOT NULL,
    link            text NOT NULL DEFAULT '',
    detail          jsonb NOT NULL DEFAULT '{}',
    -- The FK checks bypass RLS; users_tenant_id_id_key (0064) makes the pair a key.
    FOREIGN KEY (tenant_id, actor_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (actor_user_id),
    FOREIGN KEY (tenant_id, subject_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (subject_user_id)
);
CREATE INDEX idx_activity_feed_id ON activity_feed (tenant_id, id DESC);
CREATE INDEX idx_activity_feed_occurred ON activity_feed (tenant_id, occurred_at DESC);
CREATE INDEX idx_activity_feed_recorded ON activity_feed (tenant_id, recorded_at);
CREATE INDEX idx_activity_feed_actor ON activity_feed (tenant_id, actor_user_id);
CREATE INDEX idx_activity_feed_subject ON activity_feed (tenant_id, subject_user_id);
CREATE INDEX idx_activity_feed_vessel ON activity_feed (tenant_id, vessel_id);
CREATE INDEX idx_activity_feed_category ON activity_feed (tenant_id, category, id DESC);
ALTER TABLE activity_feed ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_feed FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON activity_feed
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
-- 0005's default privileges cover tables, not sequences: the app role needs the id sequence.
GRANT USAGE, SELECT ON SEQUENCE activity_feed_id_seq TO harbor_app;

-- Backfill. The helpers live in pg_temp, so they go away with this session.
-- The member id, only when it is a membership of that municipality (else NULL, so the FK holds).
CREATE OR REPLACE FUNCTION pg_temp.feed_member(t uuid, u uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT id FROM users WHERE id = u AND tenant_id = t
$$;
-- A member's name now: identities.display_name, else the email. '' when unknown.
CREATE OR REPLACE FUNCTION pg_temp.feed_name(u uuid) RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT COALESCE(NULLIF(i.display_name, ''), us.email)
                     FROM users us JOIN identities i ON i.id = us.identity_id
                     WHERE us.id = u), '')
$$;
-- "$1,234.50"
CREATE OR REPLACE FUNCTION pg_temp.feed_money(c integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT '$' || to_char(c / 100.0, 'FM999,999,990.00')
$$;
-- The payment method in words.
CREATE OR REPLACE FUNCTION pg_temp.feed_method(m text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE m WHEN 'us_bank_account' THEN 'bank' ELSE m END
$$;
-- A name, else a word for the kind of actor.
CREATE OR REPLACE FUNCTION pg_temp.feed_or(n text, fallback text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(NULLIF(n, ''), fallback)
$$;

-- 1. Application events (status history and permit audit events).
INSERT INTO activity_feed (tenant_id, occurred_at, recorded_at, kind, category, prominence,
    actor_kind, actor_user_id, actor_name, subject_user_id, subject_name, vessel_id, vessel_name,
    application_id, permit_id, summary, link, detail)
SELECT x.tenant_id, x.created_at, x.created_at, x.kind,
       CASE WHEN x.kind LIKE 'permit.%' THEN 'permits' ELSE 'applications' END,
       'major', x.actor_kind, x.actor_id, x.actor_name, x.subject_id, x.subject_name,
       x.vessel_id, x.vessel_name, x.application_id, x.permit_id,
       CASE x.kind
         WHEN 'application.submitted' THEN pg_temp.feed_or(x.subject_name, 'A resident') || ' applied for a ' || x.type_name || ' permit'
         WHEN 'application.issued' THEN x.actor_name || ' issued a ' || x.type_name || ' permit in person to ' || pg_temp.feed_or(x.subject_name, 'a resident')
         WHEN 'permit.revoked' THEN x.actor_name || ' revoked the ' || x.type_name || ' permit of ' || pg_temp.feed_or(x.subject_name, 'a resident')
         WHEN 'permit.renewed' THEN x.actor_name || ' renewed the ' || x.type_name || ' permit of ' || pg_temp.feed_or(x.subject_name, 'a resident')
         WHEN 'permit.number_assigned' THEN x.actor_name || ' gave a permit number to the ' || x.type_name || ' permit of ' || pg_temp.feed_or(x.subject_name, 'a resident')
         ELSE x.actor_name || ' moved the ' || x.type_name || ' application of ' || pg_temp.feed_or(x.subject_name, 'a resident')
              || ' to ' || replace(x.to_status, '_', ' ')
       END,
       '/admin/permits/' || x.application_id,
       jsonb_strip_nulls(jsonb_build_object('from', x.from_status, 'to', x.to_status))
FROM (
    SELECT e.tenant_id, e.created_at, e.from_status, e.to_status, e.application_id,
           CASE
             WHEN e.from_status IS NULL AND e.actor_kind = 'admin' THEN 'application.issued'
             WHEN e.from_status IS NULL THEN 'application.submitted'
             WHEN e.to_status = 'permit_revoked' THEN 'permit.revoked'
             WHEN e.to_status = 'permit_renewed' THEN 'permit.renewed'
             WHEN e.to_status = 'permit_number_assigned' THEN 'permit.number_assigned'
             ELSE 'application.status'
           END AS kind,
           CASE e.actor_kind WHEN 'applicant' THEN 'resident' WHEN 'admin' THEN 'staff' ELSE 'system' END AS actor_kind,
           CASE WHEN e.actor_kind = 'system' THEN NULL
                ELSE pg_temp.feed_member(e.tenant_id, e.actor_user_id) END AS actor_id,
           CASE e.actor_kind
             WHEN 'system' THEN 'System'
             WHEN 'admin' THEN pg_temp.feed_or(pg_temp.feed_name(e.actor_user_id), 'Staff')
             ELSE pg_temp.feed_or(pg_temp.feed_name(e.actor_user_id), 'A resident')
           END AS actor_name,
           a.user_id AS subject_id, pg_temp.feed_name(a.user_id) AS subject_name,
           a.vessel_id, a.vessel_name, pt.name AS type_name,
           CASE WHEN e.to_status LIKE 'permit\_%' THEN
             (SELECT pm.id FROM permits pm WHERE pm.application_id = a.id ORDER BY pm.created_at DESC LIMIT 1)
           END AS permit_id
    FROM permit_application_events e
    JOIN permit_applications a ON a.id = e.application_id
    JOIN permit_types pt ON pt.id = a.permit_type_id
) x
ORDER BY x.created_at, x.application_id;

-- 2. Thread messages (system messages are skipped).
INSERT INTO activity_feed (tenant_id, occurred_at, recorded_at, kind, category, prominence,
    actor_kind, actor_user_id, actor_name, subject_user_id, subject_name, vessel_id, vessel_name,
    application_id, summary, link)
SELECT m.tenant_id, m.created_at, m.created_at,
       CASE m.author_role WHEN 'hm' THEN 'message.from_staff' ELSE 'message.from_resident' END,
       'messages', 'major',
       CASE m.author_role WHEN 'hm' THEN 'staff' ELSE 'resident' END,
       pg_temp.feed_member(m.tenant_id, m.author_user_id),
       pg_temp.feed_or(pg_temp.feed_name(m.author_user_id), CASE m.author_role WHEN 'hm' THEN 'Staff' ELSE 'A resident' END),
       a.user_id, pg_temp.feed_name(a.user_id), a.vessel_id, a.vessel_name, a.id,
       CASE m.author_role
         WHEN 'hm' THEN pg_temp.feed_or(pg_temp.feed_name(m.author_user_id), 'Staff') || ' sent a message to '
              || pg_temp.feed_or(pg_temp.feed_name(a.user_id), 'a resident') || ' about the ' || pt.name || ' application'
         ELSE pg_temp.feed_or(pg_temp.feed_name(m.author_user_id), 'A resident') || ' sent a message about the '
              || pt.name || ' application'
       END,
       '/admin/permits/' || a.id
FROM application_messages m
JOIN permit_applications a ON a.id = m.application_id
JOIN permit_types pt ON pt.id = a.permit_type_id
WHERE m.author_role IN ('hm', 'applicant')
ORDER BY m.created_at, m.id;

-- 3. Payments: received, bank failed, refunded (a full refund is the payment row).
INSERT INTO activity_feed (tenant_id, occurred_at, recorded_at, kind, category, prominence,
    actor_kind, actor_user_id, actor_name, subject_user_id, subject_name, invoice_id,
    summary, link, detail)
SELECT y.tenant_id, y.at, y.at, y.kind, 'payments', 'major', y.actor_kind, y.actor_id, y.actor_name,
       y.holder_user_id, y.holder_name, y.invoice_id, y.summary,
       CASE WHEN y.invoice_id IS NULL THEN '' ELSE '/admin/invoices/' || y.invoice_id END,
       y.detail
FROM (
    -- received (a returned bank payment was received first, then failed)
    SELECT p.tenant_id, COALESCE(p.succeeded_at, p.created_at) AS at, 'payment.received' AS kind,
           CASE p.channel WHEN 'online' THEN 'resident' ELSE 'staff' END AS actor_kind,
           CASE p.channel WHEN 'online' THEN pg_temp.feed_member(p.tenant_id, p.holder_user_id)
                ELSE pg_temp.feed_member(p.tenant_id, p.recorded_by) END AS actor_id,
           CASE p.channel WHEN 'online' THEN pg_temp.feed_or(pg_temp.feed_name(p.holder_user_id), 'A resident')
                ELSE pg_temp.feed_or(pg_temp.feed_name(p.recorded_by), 'Staff') END AS actor_name,
           p.holder_user_id, pg_temp.feed_name(p.holder_user_id) AS holder_name, inv.invoice_id,
           CASE p.channel
             WHEN 'online' THEN pg_temp.feed_or(pg_temp.feed_name(p.holder_user_id), 'A resident') || ' paid '
                  || pg_temp.feed_money(p.amount_cents) || ' by ' || pg_temp.feed_method(p.method)
             ELSE pg_temp.feed_or(pg_temp.feed_name(p.recorded_by), 'Staff') || ' recorded a '
                  || pg_temp.feed_money(p.amount_cents) || ' ' || pg_temp.feed_method(p.method) || ' payment from '
                  || pg_temp.feed_or(pg_temp.feed_name(p.holder_user_id), 'a resident')
           END AS summary,
           jsonb_build_object('amountCents', p.amount_cents, 'method', p.method, 'channel', p.channel,
                              'partPayment', p.applied_cents IS NOT NULL) AS detail,
           p.id AS payment_id
    FROM payments p
    LEFT JOIN LATERAL (SELECT COALESCE(p.checkout_invoice_id,
                         (SELECT c.invoice_id FROM charges c WHERE c.payment_id = p.id AND c.invoice_id IS NOT NULL LIMIT 1)) AS invoice_id) inv ON true
    WHERE p.status IN ('processing', 'succeeded', 'refunded') OR p.ach_failed_at IS NOT NULL
    UNION ALL
    SELECT p.tenant_id, p.ach_failed_at, 'payment.bank_failed', 'system', NULL, 'System',
           p.holder_user_id, pg_temp.feed_name(p.holder_user_id), inv.invoice_id,
           'A bank payment of ' || pg_temp.feed_money(p.amount_cents) || ' from '
             || pg_temp.feed_or(pg_temp.feed_name(p.holder_user_id), 'a resident') || ' failed',
           jsonb_build_object('amountCents', p.amount_cents, 'method', p.method, 'channel', p.channel),
           p.id
    FROM payments p
    LEFT JOIN LATERAL (SELECT COALESCE(p.checkout_invoice_id,
                         (SELECT c.invoice_id FROM charges c WHERE c.payment_id = p.id AND c.invoice_id IS NOT NULL LIMIT 1)) AS invoice_id) inv ON true
    WHERE p.ach_failed_at IS NOT NULL
    UNION ALL
    SELECT p.tenant_id, COALESCE(p.refunded_at, p.created_at), 'refund.issued',
           CASE WHEN p.refunded_by IS NULL THEN 'system' ELSE 'staff' END,
           pg_temp.feed_member(p.tenant_id, p.refunded_by),
           CASE WHEN p.refunded_by IS NULL THEN 'System' ELSE pg_temp.feed_or(pg_temp.feed_name(p.refunded_by), 'Staff') END,
           p.holder_user_id, pg_temp.feed_name(p.holder_user_id), inv.invoice_id,
           'Refunded ' || pg_temp.feed_money(p.amount_cents) || ' to '
             || pg_temp.feed_or(pg_temp.feed_name(p.holder_user_id), 'a resident'),
           jsonb_build_object('amountCents', p.amount_cents, 'method', p.method, 'channel', p.channel),
           p.id
    FROM payments p
    LEFT JOIN LATERAL (SELECT COALESCE(p.checkout_invoice_id,
                         (SELECT c.invoice_id FROM charges c WHERE c.payment_id = p.id AND c.invoice_id IS NOT NULL LIMIT 1)) AS invoice_id) inv ON true
    WHERE p.status = 'refunded'
    UNION ALL
    -- a partial refund: a succeeded refund row on a payment that is not refunded in full
    SELECT r.tenant_id, r.created_at, 'refund.issued',
           CASE WHEN r.requested_by IS NULL THEN 'system' ELSE 'staff' END,
           pg_temp.feed_member(r.tenant_id, r.requested_by),
           CASE WHEN r.requested_by IS NULL THEN 'System' ELSE pg_temp.feed_or(pg_temp.feed_name(r.requested_by), 'Staff') END,
           p.holder_user_id, pg_temp.feed_name(p.holder_user_id), inv.invoice_id,
           'Refunded ' || pg_temp.feed_money(r.amount_cents) || ' of a ' || pg_temp.feed_money(p.amount_cents)
             || ' payment to ' || pg_temp.feed_or(pg_temp.feed_name(p.holder_user_id), 'a resident'),
           jsonb_build_object('amountCents', r.amount_cents, 'method', p.method, 'channel', p.channel, 'partial', true),
           p.id
    FROM payment_refunds r
    JOIN payments p ON p.id = r.payment_id
    LEFT JOIN LATERAL (SELECT COALESCE(p.checkout_invoice_id,
                         (SELECT c.invoice_id FROM charges c WHERE c.payment_id = p.id AND c.invoice_id IS NOT NULL LIMIT 1)) AS invoice_id) inv ON true
    WHERE r.status = 'succeeded' AND p.status <> 'refunded'
) y
ORDER BY y.at, y.payment_id, y.kind;

-- 4. Counter sales.
INSERT INTO activity_feed (tenant_id, occurred_at, recorded_at, kind, category, prominence,
    actor_kind, actor_user_id, actor_name, subject_user_id, subject_name, invoice_id,
    summary, link, detail)
SELECT s.tenant_id, s.created_at, s.created_at, 'sale.recorded', 'sales', 'major', 'staff',
       pg_temp.feed_member(s.tenant_id, s.sold_by_user_id),
       pg_temp.feed_or(pg_temp.feed_name(s.sold_by_user_id), 'Staff'),
       s.holder_user_id, pg_temp.feed_name(s.holder_user_id), s.invoice_id,
       pg_temp.feed_or(pg_temp.feed_name(s.sold_by_user_id), 'Staff') || ' recorded a '
         || pg_temp.feed_money(s.total_cents) || ' sale to '
         || pg_temp.feed_or(pg_temp.feed_name(s.holder_user_id), 'a resident')
         || CASE s.settlement
              WHEN 'account' THEN ' on account'
              WHEN 'paid' THEN ' paid by ' || COALESCE(s.method, 'cash')
              ELSE ' to pay online'
            END,
       '/admin/users/' || s.holder_user_id,
       jsonb_strip_nulls(jsonb_build_object('totalCents', s.total_cents, 'settlement', s.settlement, 'method', s.method))
FROM sales s
ORDER BY s.created_at, s.id;

-- 5. Messages to customers.
INSERT INTO activity_feed (tenant_id, occurred_at, recorded_at, kind, category, prominence,
    actor_kind, actor_user_id, actor_name, summary, link, detail)
SELECT b.tenant_id, b.created_at, b.created_at, 'broadcast.sent', 'messages', 'major', 'staff',
       pg_temp.feed_member(b.tenant_id, b.sender_user_id),
       pg_temp.feed_or(pg_temp.feed_name(b.sender_user_id), pg_temp.feed_or(b.sender_email, 'Staff')),
       pg_temp.feed_or(pg_temp.feed_name(b.sender_user_id), pg_temp.feed_or(b.sender_email, 'Staff'))
         || ' sent the message "' || b.subject || '" to ' || b.recipient_count
         || CASE WHEN b.recipient_count = 1 THEN ' person' ELSE ' people' END,
       '/admin/messages/' || b.id,
       jsonb_build_object('recipientCount', b.recipient_count, 'channels', to_jsonb(b.channels))
FROM broadcasts b
ORDER BY b.created_at, b.id;

-- 6. Emails sent and their delivery events (all minor).
INSERT INTO activity_feed (tenant_id, occurred_at, recorded_at, kind, category, prominence,
    actor_kind, actor_user_id, actor_name, subject_user_id, subject_name, application_id,
    permit_id, invoice_id, summary, link, detail)
SELECT z.tenant_id, z.at, z.at, z.kind, 'email', 'minor', z.actor_kind, z.actor_id, z.actor_name,
       z.recipient_id, z.recipient_name, z.application_id, z.permit_id, z.invoice_id, z.summary,
       CASE
         WHEN z.application_id IS NOT NULL THEN '/admin/permits/' || z.application_id
         WHEN z.permit_id IS NOT NULL THEN '/admin/permits/' || z.permit_id
         WHEN z.invoice_id IS NOT NULL THEN '/admin/invoices/' || z.invoice_id
         ELSE ''
       END,
       z.detail
FROM (
    SELECT em.tenant_id, em.created_at AS at, 'email.sent' AS kind, 'system' AS actor_kind,
           NULL::uuid AS actor_id, 'System' AS actor_name,
           pg_temp.feed_member(em.tenant_id, em.recipient_user_id) AS recipient_id,
           pg_temp.feed_or(pg_temp.feed_name(em.recipient_user_id), em.recipient_email) AS recipient_name,
           em.application_id, em.permit_id, em.invoice_id,
           'Sent the email "' || em.subject || '" to ' || em.recipient_email AS summary,
           jsonb_build_object('emailKind', em.kind, 'to', em.recipient_email) AS detail,
           em.id AS email_id, 0 AS ord
    FROM email_messages em
    UNION ALL
    SELECT ev.tenant_id, ev.occurred_at, 'email.' || ev.type,
           CASE WHEN ev.type IN ('opened', 'clicked', 'spam_complaint') THEN 'resident' ELSE 'system' END,
           CASE WHEN ev.type IN ('opened', 'clicked', 'spam_complaint')
                THEN pg_temp.feed_member(em.tenant_id, em.recipient_user_id) END,
           CASE WHEN ev.type IN ('opened', 'clicked', 'spam_complaint')
                THEN pg_temp.feed_or(pg_temp.feed_name(em.recipient_user_id), em.recipient_email)
                ELSE 'System' END,
           pg_temp.feed_member(em.tenant_id, em.recipient_user_id),
           pg_temp.feed_or(pg_temp.feed_name(em.recipient_user_id), em.recipient_email),
           em.application_id, em.permit_id, em.invoice_id,
           CASE ev.type
             WHEN 'delivered' THEN 'The email "' || em.subject || '" to ' || em.recipient_email || ' was delivered'
             WHEN 'bounced' THEN 'The email "' || em.subject || '" to ' || em.recipient_email || ' bounced'
             WHEN 'opened' THEN pg_temp.feed_or(pg_temp.feed_name(em.recipient_user_id), em.recipient_email)
                  || ' opened the email "' || em.subject || '"'
             WHEN 'clicked' THEN pg_temp.feed_or(pg_temp.feed_name(em.recipient_user_id), em.recipient_email)
                  || ' clicked a link in the email "' || em.subject || '"'
             ELSE pg_temp.feed_or(pg_temp.feed_name(em.recipient_user_id), em.recipient_email)
                  || ' marked the email "' || em.subject || '" as spam'
           END,
           jsonb_strip_nulls(jsonb_build_object('emailKind', em.kind, 'to', em.recipient_email, 'clickedUrl', ev.clicked_url)),
           em.id, 1
    FROM email_events ev
    JOIN email_messages em ON em.id = ev.email_message_id
) z
ORDER BY z.at, z.email_id, z.ord;

-- 7. The admin audit log. sale.record and sale.bill_accounts are left out: the sales rows
--    above cover a sale, and billing runs are new kinds from now on.
INSERT INTO activity_feed (tenant_id, occurred_at, recorded_at, kind, category, prominence,
    actor_kind, actor_user_id, actor_name, subject_user_id, subject_name, summary, link, detail)
SELECT w.tenant_id, w.created_at, w.created_at, w.kind,
       CASE
         WHEN w.kind LIKE 'setup.%' THEN 'setup'
         WHEN w.kind LIKE 'sale.%' THEN 'sales'
         ELSE 'people'
       END,
       'major', 'staff', w.actor_id, w.actor_name, w.target_id, w.target_name,
       w.actor_name || ' ' || w.verb,
       w.link, w.detail || jsonb_build_object('action', w.action)
FROM (
    SELECT l.tenant_id, l.created_at, l.action, l.detail, l.id,
           pg_temp.feed_member(l.tenant_id, l.actor_user_id) AS actor_id,
           pg_temp.feed_or(pg_temp.feed_name(l.actor_user_id), pg_temp.feed_or(l.actor_email, 'Staff')) AS actor_name,
           pg_temp.feed_member(l.tenant_id, l.target_user_id) AS target_id,
           pg_temp.feed_name(l.target_user_id) AS target_name,
           CASE
             WHEN l.action = 'sale.void_line' THEN 'sale.line_voided'
             WHEN l.action LIKE 'product.%' THEN 'setup.product'
             WHEN l.action LIKE 'inventory.%' THEN 'setup.inventory'
             WHEN l.action = 'gl_code.delete' THEN 'setup.gl_code'
             ELSE l.action -- member.role, member.permissions, member.account
           END AS kind,
           CASE l.action
             WHEN 'sale.void_line' THEN 'voided an account purchase of ' || pg_temp.feed_or(pg_temp.feed_name(l.target_user_id), 'a customer')
             WHEN 'product.create' THEN 'created the product ' || COALESCE(l.detail->>'name', '')
             WHEN 'product.update' THEN 'changed the product ' || COALESCE(l.detail->>'name', l.detail->'to'->>'name', '')
             WHEN 'product.delete' THEN 'deleted the product ' || COALESCE(l.detail->>'name', '')
             WHEN 'inventory.root.create' THEN 'created an inventory'
             WHEN 'inventory.node.create' THEN 'added to an inventory'
             WHEN 'inventory.node.bulk' THEN 'added places to an inventory'
             WHEN 'inventory.node.duplicate' THEN 'copied part of an inventory'
             WHEN 'inventory.node.update' THEN 'changed an inventory'
             WHEN 'inventory.node.delete' THEN 'deleted part of an inventory'
             WHEN 'inventory.traits.save' THEN 'changed the traits of an inventory'
             WHEN 'inventory.import' THEN 'imported places into an inventory'
             WHEN 'gl_code.delete' THEN 'deleted the GL code ' || COALESCE(l.detail->>'code', '')
             WHEN 'member.role' THEN 'changed the role of ' || pg_temp.feed_or(pg_temp.feed_name(l.target_user_id), 'a member')
             WHEN 'member.permissions' THEN 'changed the permissions of ' || pg_temp.feed_or(pg_temp.feed_name(l.target_user_id), 'a member')
             WHEN 'member.account' THEN 'changed the account settings of ' || pg_temp.feed_or(pg_temp.feed_name(l.target_user_id), 'a customer')
           END AS verb,
           CASE
             WHEN l.target_user_id IS NOT NULL THEN '/admin/users/' || l.target_user_id
             WHEN l.action LIKE 'product.%' THEN '/admin/products'
             WHEN l.action LIKE 'inventory.%' THEN '/admin/inventory'
             WHEN l.action = 'gl_code.delete' THEN '/admin/finances'
             ELSE ''
           END AS link
    FROM admin_audit_log l
    WHERE l.action IN ('sale.void_line', 'product.create', 'product.update', 'product.delete',
                       'inventory.root.create', 'inventory.node.create', 'inventory.node.bulk',
                       'inventory.node.duplicate', 'inventory.node.update', 'inventory.node.delete',
                       'inventory.traits.save', 'inventory.import', 'gl_code.delete',
                       'member.role', 'member.permissions', 'member.account')
) w
ORDER BY w.created_at, w.id;

DROP FUNCTION pg_temp.feed_member(uuid, uuid);
DROP FUNCTION pg_temp.feed_name(uuid);
DROP FUNCTION pg_temp.feed_money(integer);
DROP FUNCTION pg_temp.feed_method(text);
DROP FUNCTION pg_temp.feed_or(text, text);
