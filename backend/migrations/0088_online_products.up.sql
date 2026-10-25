-- Products sold online from the harbor's home page.
--
-- The harbormaster marks a product as sold online. A member buys it and pays now or puts it on
-- their account; a guest pays now with only an email. The purchase is an ordinary sale (an
-- open invoice with product lines) that the person then pays through the invoice. A guest
-- pays with a short-lived purchase token that opens that ONE invoice.

-- 1. The setting: off (default), members (a signed-in member may buy it), anyone (anyone with
--    an email may buy it).
ALTER TABLE products ADD COLUMN online_sale text NOT NULL DEFAULT 'off'
    CHECK (online_sale IN ('off','members','anyone'));

-- 2. A purchase the person made themselves: settlement 'online', no seller.
ALTER TABLE sales DROP CONSTRAINT sales_settlement_check;
ALTER TABLE sales ADD CONSTRAINT sales_settlement_check
    CHECK (settlement IN ('account','paid','pay_on_phone','online'));

-- 3. A guest's key to pay ONE invoice. Only the hash is stored (convention #16); the raw
--    token lives in the response and the browser.
CREATE TABLE purchase_tokens (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    invoice_id     uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    holder_user_id uuid NOT NULL,
    token_hash     text NOT NULL UNIQUE,
    expires_at     timestamptz NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (tenant_id, holder_user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_purchase_tokens_invoice ON purchase_tokens (invoice_id);
ALTER TABLE purchase_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purchase_tokens
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
