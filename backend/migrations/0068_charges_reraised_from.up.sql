-- A refund that does not cancel the permit puts the permit's fee back on the invoice as
-- owed. The new owed line records the refunded line it replaces. That link lets the ledger
-- void exactly those lines again if Stripe later reports the refund as failed, and it lets
-- the refund email say that the fee is due again.
ALTER TABLE charges
    ADD COLUMN reraised_from uuid REFERENCES charges(id) ON DELETE SET NULL;

CREATE INDEX idx_charges_reraised_from ON charges (reraised_from) WHERE reraised_from IS NOT NULL;
-- The refund paths look up a payment's lines by payment_id; it had no index.
CREATE INDEX IF NOT EXISTS idx_charges_payment ON charges (payment_id) WHERE payment_id IS NOT NULL;
