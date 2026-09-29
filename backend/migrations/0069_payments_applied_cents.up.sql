-- A payment can pay PART of an invoice. applied_cents is the amount the payment applies to
-- the invoice's lines, excluding any card processing fee it also paid. NULL means the whole
-- balance, which is every payment made before this migration. Settlement reads it and never
-- infers a partial payment from a mismatch, because a mismatch is a defect, not an intent.
ALTER TABLE payments
    ADD COLUMN applied_cents integer CHECK (applied_cents IS NULL OR applied_cents > 0);
