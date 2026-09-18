-- Finance slice 2: invoices (numbered grouping of charges) + payments (settlement
-- events) + the charges evolution the finance spec's data model defines. Charges stay
-- the atomic ledger; an invoice's line items ARE its charges (charges.invoice_id).
CREATE TABLE invoices (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    invoice_number     integer NOT NULL,
    holder_user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void','refunded')),
    memo               text NOT NULL DEFAULT '',
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL, -- NULL = system-generated
    issued_at          timestamptz NOT NULL DEFAULT now(),
    paid_at            timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, invoice_number)
);
CREATE INDEX idx_invoices_tenant ON invoices (tenant_id);
CREATE INDEX idx_invoices_holder ON invoices (holder_user_id);
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- One row per settlement event. Slice 2 writes offline records (cash/check/other,
-- status succeeded); slice 3 adds card payments via Stripe Checkout.
CREATE TABLE payments (
    id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    holder_user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount_cents               integer NOT NULL CHECK (amount_cents >= 0),
    method                     text NOT NULL CHECK (method IN ('card','cash','check','other')),
    status                     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','refunded')),
    stripe_checkout_session_id text,
    stripe_payment_intent_id   text,
    reference                  text NOT NULL DEFAULT '',
    recorded_by                uuid REFERENCES users(id) ON DELETE SET NULL,
    refunded_by                uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at                 timestamptz NOT NULL DEFAULT now(),
    succeeded_at               timestamptz,
    refunded_at                timestamptz
);
CREATE UNIQUE INDEX payments_checkout_session_key ON payments (stripe_checkout_session_id)
    WHERE stripe_checkout_session_id IS NOT NULL;
CREATE INDEX idx_payments_tenant ON payments (tenant_id);
CREATE INDEX idx_payments_holder ON payments (holder_user_id);
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payments
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Charges: link to invoice + payment, widen kind (manual = HM ad-hoc line;
-- convenience_fee lands in slice 3) and status (refunded lands in slice 3).
ALTER TABLE charges ADD COLUMN invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL;
ALTER TABLE charges ADD COLUMN payment_id uuid REFERENCES payments(id) ON DELETE SET NULL;
ALTER TABLE charges ADD COLUMN refunded_at timestamptz;
CREATE INDEX idx_charges_invoice ON charges (invoice_id);
ALTER TABLE charges DROP CONSTRAINT charges_kind_check;
ALTER TABLE charges ADD CONSTRAINT charges_kind_check
    CHECK (kind IN ('permit_fee','waitlist_fee','convenience_fee','manual'));
ALTER TABLE charges DROP CONSTRAINT charges_status_check;
ALTER TABLE charges ADD CONSTRAINT charges_status_check
    CHECK (status IN ('owed','paid','void','refunded'));

-- Backfill: wrap every existing OWED, un-invoiced charge into one open invoice per
-- (tenant, holder) so pre-existing balances are presentable/payable. Paid/void history
-- stays un-invoiced. Numbers are per-tenant sequential in holder-creation order.
WITH holders AS (
    SELECT tenant_id, holder_user_id, MIN(created_at) AS first_charge
    FROM charges WHERE status = 'owed' AND invoice_id IS NULL
    GROUP BY tenant_id, holder_user_id
), numbered AS (
    SELECT tenant_id, holder_user_id,
           ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY first_charge, holder_user_id) AS n
    FROM holders
), created AS (
    INSERT INTO invoices (tenant_id, invoice_number, holder_user_id, status, memo)
    SELECT tenant_id, n, holder_user_id, 'open', 'Outstanding balance'
    FROM numbered
    RETURNING id, tenant_id, holder_user_id
)
UPDATE charges c SET invoice_id = created.id
FROM created
WHERE c.tenant_id = created.tenant_id AND c.holder_user_id = created.holder_user_id
  AND c.status = 'owed' AND c.invoice_id IS NULL;
