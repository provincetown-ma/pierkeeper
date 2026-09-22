DROP TABLE tenant_stripe_account_creation_intents;

ALTER TABLE tenant_stripe_accounts
    ADD COLUMN charges_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN details_submitted boolean NOT NULL DEFAULT false;

-- Preserve the closest v1-compatible snapshot if this migration is rolled back.
UPDATE tenant_stripe_accounts
SET charges_enabled = NOT closed
        AND card_payments_status = 'active'
        AND payouts_status = 'active',
    details_submitted = requirements_due = 0;

ALTER TABLE tenant_stripe_accounts
    DROP COLUMN closed,
    DROP COLUMN future_requirements_due,
    DROP COLUMN requirements_due,
    DROP COLUMN payouts_status,
    DROP COLUMN card_payments_status;
