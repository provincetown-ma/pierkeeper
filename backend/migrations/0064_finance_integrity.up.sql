-- Finance integrity hardening: make a Checkout attempt belong to the invoice it
-- priced, enforce one live attempt per invoice, and make tenant ownership part of
-- the database-level holder relationship (FK checks bypass RLS).

-- Pre-0064 did not persist the invoice association and permitted repeated starts. A
-- holder with several pending rows may therefore have several externally live sessions
-- that cannot be associated safely during migration. Stop the rollout until those rows
-- have been reconciled/expired at Stripe instead of installing a false invariant.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM payments
        WHERE method = 'card' AND status = 'pending'
        GROUP BY tenant_id, holder_user_id
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'reconcile multiple legacy pending checkouts per holder before migration 0064';
    END IF;
    IF EXISTS (
        SELECT 1 FROM payments
        WHERE method = 'card' AND status = 'pending'
          AND (stripe_checkout_session_id IS NULL OR stripe_checkout_session_id = '')
    ) THEN
        RAISE EXCEPTION 'reconcile legacy pending checkout without a session before migration 0064';
    END IF;
END;
$$;

ALTER TABLE payments
    ADD COLUMN checkout_invoice_id uuid,
    ADD COLUMN checkout_url text,
    ADD COLUMN checkout_success_url text,
    ADD COLUMN checkout_cancel_url text,
    ADD COLUMN checkout_email text NOT NULL DEFAULT '',
    ADD COLUMN checkout_account_id text;

-- Historical terminal payments can be linked unambiguously through their lines.
-- Pending rows are deliberately not backfilled: a pre-0064 absorb-fee Checkout has
-- no durable invoice link, and guessing would risk associating a live Stripe session
-- with the wrong invoice. The service keeps a compatibility path for those webhooks.
UPDATE payments p
SET checkout_invoice_id = links.invoice_id
FROM (
    SELECT c.payment_id, min(c.invoice_id::text)::uuid AS invoice_id
    FROM charges c
    JOIN payments existing ON existing.id = c.payment_id
    WHERE c.payment_id IS NOT NULL
      AND c.invoice_id IS NOT NULL
      AND existing.method = 'card'
      AND existing.status <> 'pending'
    GROUP BY c.payment_id
    HAVING count(DISTINCT c.invoice_id) = 1
) links
WHERE p.id = links.payment_id;

CREATE UNIQUE INDEX payments_one_pending_checkout_per_invoice
    ON payments (checkout_invoice_id)
    WHERE method = 'card' AND status = 'pending' AND checkout_invoice_id IS NOT NULL;

CREATE UNIQUE INDEX payments_stripe_intent_key
    ON payments (stripe_payment_intent_id)
    WHERE stripe_payment_intent_id IS NOT NULL;

-- users.id is globally unique, but the single-column holder FKs do not prove that
-- the referenced membership belongs to the row's tenant. Composite FKs provide that
-- backstop even for code paths that accidentally skip an RLS-scoped lookup.
ALTER TABLE users ADD CONSTRAINT users_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE invoices ADD CONSTRAINT invoices_tenant_id_id_holder_key
    UNIQUE (tenant_id, id, holder_user_id);
ALTER TABLE charges ADD CONSTRAINT charges_tenant_holder_key
    FOREIGN KEY (tenant_id, holder_user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE;
ALTER TABLE invoices ADD CONSTRAINT invoices_tenant_holder_key
    FOREIGN KEY (tenant_id, holder_user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE;
ALTER TABLE payments ADD CONSTRAINT payments_tenant_holder_key
    FOREIGN KEY (tenant_id, holder_user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE;
ALTER TABLE payments ADD CONSTRAINT payments_tenant_id_key UNIQUE (tenant_id, id);
ALTER TABLE payments ADD CONSTRAINT payments_tenant_checkout_holder_key
    FOREIGN KEY (tenant_id, checkout_invoice_id, holder_user_id)
    REFERENCES invoices (tenant_id, id, holder_user_id);

-- A card refund is asynchronous money movement, not an API-call side effect. Keep a
-- durable attempt before calling Stripe so a lost response retries with the same
-- idempotency key. Failed/canceled attempts remain as history; a later retry receives
-- a fresh UUID and cannot be undone by a delayed event for the older Stripe refund.
CREATE TABLE payment_refunds (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    payment_id       uuid NOT NULL,
    stripe_refund_id text,
    amount_cents     integer NOT NULL CHECK (amount_cents > 0),
    currency         text NOT NULL CHECK (currency = lower(currency) AND currency <> ''),
    status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','requires_action','succeeded','failed','canceled')),
    source           text NOT NULL CHECK (source IN ('admin','dashboard')),
    requested_by     uuid,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (tenant_id, payment_id)
        REFERENCES payments (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, requested_by)
        REFERENCES users (tenant_id, id) ON DELETE SET NULL (requested_by)
);
CREATE UNIQUE INDEX payment_refunds_stripe_id_key
    ON payment_refunds (stripe_refund_id) WHERE stripe_refund_id IS NOT NULL;
CREATE UNIQUE INDEX payment_refunds_one_live_per_payment
    ON payment_refunds (payment_id)
    WHERE source = 'admin' AND status IN ('pending','requires_action');
CREATE INDEX idx_payment_refunds_tenant ON payment_refunds (tenant_id);
CREATE INDEX idx_payment_refunds_payment ON payment_refunds (payment_id, created_at DESC);
ALTER TABLE payment_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_refunds FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_refunds
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- A hosted Checkout has already fixed the amount Stripe may collect. Prevent any
-- competing ledger mutation until that payment reaches a terminal state. The invoice
-- row lock serializes this check with StartInvoiceCheckout's FOR UPDATE lock.
CREATE FUNCTION reject_charge_change_during_checkout() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    target_invoice uuid;
BEGIN
    IF OLD.invoice_id IS NOT NULL THEN
        PERFORM 1 FROM invoices WHERE id = OLD.invoice_id FOR SHARE;
        IF EXISTS (
            SELECT 1 FROM payments
            WHERE tenant_id = OLD.tenant_id
              AND method = 'card' AND status = 'pending'
              AND (
                  checkout_invoice_id = OLD.invoice_id
                  OR (checkout_invoice_id IS NULL AND holder_user_id = OLD.holder_user_id)
              )
        ) THEN
            RAISE EXCEPTION 'invoice has an active checkout'
                USING ERRCODE = '23514', CONSTRAINT = 'charges_no_active_checkout';
        END IF;
    END IF;

    IF TG_OP <> 'DELETE' THEN
        target_invoice := NEW.invoice_id;
        IF target_invoice IS NOT NULL AND target_invoice IS DISTINCT FROM OLD.invoice_id THEN
            PERFORM 1 FROM invoices WHERE id = target_invoice FOR SHARE;
            IF EXISTS (
                SELECT 1 FROM payments
                WHERE tenant_id = NEW.tenant_id
                  AND method = 'card' AND status = 'pending'
                  AND (
                      checkout_invoice_id = target_invoice
                      OR (checkout_invoice_id IS NULL AND holder_user_id = NEW.holder_user_id)
                  )
            ) THEN
                RAISE EXCEPTION 'invoice has an active checkout'
                    USING ERRCODE = '23514', CONSTRAINT = 'charges_no_active_checkout';
            END IF;
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER charges_no_active_checkout
BEFORE UPDATE OF status, amount_cents, invoice_id, payment_id OR DELETE ON charges
FOR EACH ROW EXECUTE FUNCTION reject_charge_change_during_checkout();
