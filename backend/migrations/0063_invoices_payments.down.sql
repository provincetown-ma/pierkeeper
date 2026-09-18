-- Rewrite values the narrowed CHECKs would reject (mirrors 0026/0037), then narrow,
-- then drop the charge links before the tables they reference.
UPDATE charges SET status = 'void' WHERE status = 'refunded';
UPDATE charges SET kind = 'permit_fee' WHERE kind IN ('convenience_fee','manual');
ALTER TABLE charges DROP CONSTRAINT charges_kind_check;
ALTER TABLE charges ADD CONSTRAINT charges_kind_check CHECK (kind IN ('permit_fee','waitlist_fee'));
ALTER TABLE charges DROP CONSTRAINT charges_status_check;
ALTER TABLE charges ADD CONSTRAINT charges_status_check CHECK (status IN ('owed','paid','void'));
ALTER TABLE charges DROP COLUMN refunded_at;
ALTER TABLE charges DROP COLUMN payment_id;
ALTER TABLE charges DROP COLUMN invoice_id;
DROP TABLE payments;
DROP TABLE invoices;
