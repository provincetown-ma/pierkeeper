-- 0077_email_messages_invoice.down.sql
DROP INDEX IF EXISTS idx_email_messages_invoice;
ALTER TABLE email_messages DROP COLUMN IF EXISTS invoice_id;
