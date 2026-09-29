DROP INDEX IF EXISTS idx_charges_payment;
DROP INDEX IF EXISTS idx_charges_reraised_from;
ALTER TABLE charges DROP COLUMN IF EXISTS reraised_from;
