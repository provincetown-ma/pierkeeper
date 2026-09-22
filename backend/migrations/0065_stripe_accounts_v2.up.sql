-- Accounts v2 exposes capability and requirements state instead of the v1
-- charges_enabled/details_submitted booleans. Harbor Master is greenfield on
-- Connect, so store the v2 state directly.
--
-- A v1 Express account cannot be converted in place to this integration's
-- full-Dashboard, Stripe-fee/loss-responsibility model: those controller
-- choices are immutable. Fail loudly instead of retaining an incompatible
-- account mapping. This guard is expected to pass because no municipality has
-- completed Connect onboarding before the Accounts v2 launch.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM tenant_stripe_accounts) THEN
        RAISE EXCEPTION
            'migration 0065 requires tenant_stripe_accounts to be empty; resolve legacy Connect accounts before Accounts v2 cutover';
    END IF;
END
$$;

ALTER TABLE tenant_stripe_accounts
    DROP COLUMN charges_enabled,
    DROP COLUMN details_submitted,
    ADD COLUMN card_payments_status text NOT NULL DEFAULT 'unknown'
        CONSTRAINT tenant_stripe_accounts_card_status_check
        CHECK (card_payments_status IN ('active', 'pending', 'restricted', 'unsupported', 'unknown')),
    ADD COLUMN payouts_status text NOT NULL DEFAULT 'unknown'
        CONSTRAINT tenant_stripe_accounts_payouts_status_check
        CHECK (payouts_status IN ('active', 'pending', 'restricted', 'unsupported', 'unknown')),
    ADD COLUMN requirements_due integer NOT NULL DEFAULT 0
        CONSTRAINT tenant_stripe_accounts_requirements_due_check CHECK (requirements_due >= 0),
    ADD COLUMN future_requirements_due integer NOT NULL DEFAULT 0
        CONSTRAINT tenant_stripe_accounts_future_requirements_due_check CHECK (future_requirements_due >= 0),
    ADD COLUMN closed boolean NOT NULL DEFAULT false;

-- Freeze the mutable display/contact fields before the external create call.
-- If Stripe creates the account but its response is lost, every later admin
-- retries the same idempotency key with byte-for-byte equivalent parameters.
-- Unlike the webhook lookup table above, creation is initiated in a known
-- tenant context, so this recovery state is tenant-scoped and RLS-protected.
CREATE TABLE tenant_stripe_account_creation_intents (
    tenant_id         uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    municipality_name text NOT NULL,
    contact_email     text NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tenant_stripe_account_creation_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_stripe_account_creation_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_stripe_account_creation_intents
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
