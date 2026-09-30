-- Whether bank (ACH) payments are turned ON in the connected account's own default
-- payment method configuration. A full-Dashboard account owns this setting. The
-- ach_debit_payments capability can be active while the method is off, and then
-- Stripe refuses every bank Checkout Session. false is the fail-closed state: the
-- next status refresh reads the true value from Stripe.
ALTER TABLE tenant_stripe_accounts
    ADD COLUMN bank_method_enabled boolean NOT NULL DEFAULT false;
