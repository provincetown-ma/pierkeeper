-- The status of the ACH Direct Debit capability (Accounts v2 "ach_debit_payments")
-- on the municipality's connected account. It uses the same vocabulary as
-- card_payments_status. 'unknown' is the fail-closed state: the app does not offer
-- bank payments until Stripe reports the capability as active.
ALTER TABLE tenant_stripe_accounts
    ADD COLUMN bank_payments_status text NOT NULL DEFAULT 'unknown'
        CONSTRAINT tenant_stripe_accounts_bank_status_check
        CHECK (bank_payments_status IN ('active', 'pending', 'restricted', 'unsupported', 'unknown'));
