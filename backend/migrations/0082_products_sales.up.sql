-- Products and counter sales.
--
-- A town sells more than permits: ice, bait, a pump-out, a day-dock fee. Staff record each
-- sale at a counter. The customer pays now, or the sale goes on the customer's account and
-- the town bills the account later. A sold line is an ordinary charge (kind 'product'), so
-- invoices, payments, refunds and the accounting reports work on it unchanged.

-- 1. The catalog. Each product has a price per unit and a GL code. An active product needs a
--    usable GL code (the service checks it; GL codes are the town's internal accounting).
CREATE TABLE products (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name        text NOT NULL CHECK (name <> '' AND char_length(name) <= 100),
    unit        text NOT NULL DEFAULT 'each' CHECK (unit <> '' AND char_length(unit) <= 30),
    price_cents integer NOT NULL CHECK (price_cents >= 0),
    gl_code_id  uuid NOT NULL REFERENCES gl_codes(id),
    active      boolean NOT NULL DEFAULT true,
    position    integer NOT NULL DEFAULT 0,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX products_tenant_name_key ON products (tenant_id, lower(name));
CREATE INDEX idx_products_gl_code ON products (gl_code_id);
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON products
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- 2. One row per counter sale: who bought, who sold, and how it was settled.
CREATE TABLE sales (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    holder_user_id  uuid NOT NULL,
    sold_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    settlement      text NOT NULL CHECK (settlement IN ('account','paid','pay_on_phone')),
    method          text CHECK (method IN ('cash','check')),
    reference       text NOT NULL DEFAULT '',
    invoice_id      uuid REFERENCES invoices(id) ON DELETE SET NULL,
    total_cents     integer NOT NULL CHECK (total_cents >= 0),
    created_at      timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (tenant_id, holder_user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_sales_tenant ON sales (tenant_id, created_at DESC);
CREATE INDEX idx_sales_holder ON sales (holder_user_id);
ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- 3. A product line is a charge. amount_cents = quantity × unit_price_cents; description and
--    gl_code are snapshots taken when it was sold.
ALTER TABLE charges DROP CONSTRAINT charges_kind_check;
ALTER TABLE charges ADD CONSTRAINT charges_kind_check
    CHECK (kind IN ('permit_fee','waitlist_fee','convenience_fee','manual','product'));
ALTER TABLE charges ADD COLUMN product_id uuid REFERENCES products(id) ON DELETE RESTRICT;
ALTER TABLE charges ADD COLUMN quantity integer CHECK (quantity >= 1);
ALTER TABLE charges ADD COLUMN unit_price_cents integer CHECK (unit_price_cents >= 0);
ALTER TABLE charges ADD COLUMN sale_id uuid REFERENCES sales(id) ON DELETE SET NULL;
ALTER TABLE charges ADD COLUMN on_account boolean NOT NULL DEFAULT false;
ALTER TABLE charges ADD COLUMN sold_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE charges ADD CONSTRAINT charges_product_line_check
    CHECK (kind <> 'product' OR (product_id IS NOT NULL AND quantity IS NOT NULL AND unit_price_cents IS NOT NULL));
CREATE INDEX idx_charges_product ON charges (product_id) WHERE product_id IS NOT NULL;
CREATE INDEX idx_charges_unbilled_account ON charges (tenant_id, holder_user_id)
    WHERE on_account AND invoice_id IS NULL AND status = 'owed';

-- 4. Buying on account is allowed per customer (the membership), with an optional limit of
--    unpaid account purchases. NULL limit = no limit.
ALTER TABLE users ADD COLUMN account_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN account_limit_cents integer CHECK (account_limit_cents >= 0);

-- 5. The sales.record permission. Every admin who exists today may record sales (like 0078
--    did for messages.send).
UPDATE users SET permissions = array_append(permissions, 'sales.record')
WHERE role = 'admin' AND NOT ('sales.record' = ANY(permissions));
