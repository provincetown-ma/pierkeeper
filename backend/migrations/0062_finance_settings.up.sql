-- Per-tenant finance settings (convenience fee) + the Stripe Connect account link.
CREATE TABLE finance_settings (
    tenant_id                   uuid PRIMARY KEY REFERENCES tenants(id),
    convenience_fee_mode        text NOT NULL DEFAULT 'absorb'
        CHECK (convenience_fee_mode IN ('absorb', 'pass_through')),
    convenience_fee_percent_bp  integer NOT NULL DEFAULT 290 CHECK (convenience_fee_percent_bp >= 0),
    convenience_fee_fixed_cents integer NOT NULL DEFAULT 30 CHECK (convenience_fee_fixed_cents >= 0),
    convenience_fee_gl_code_id  uuid REFERENCES gl_codes(id),
    updated_at                  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE finance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance_settings
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Platform table: NO RLS (mirrors tenant_domains) — the Stripe webhook resolves a
-- connected-account id to a tenant before any tenant context exists.
CREATE TABLE tenant_stripe_accounts (
    tenant_id         uuid PRIMARY KEY REFERENCES tenants(id),
    stripe_account_id text NOT NULL UNIQUE,
    charges_enabled   boolean NOT NULL DEFAULT false,
    details_submitted boolean NOT NULL DEFAULT false,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
