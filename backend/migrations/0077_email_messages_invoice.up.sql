-- 0077_email_messages_invoice.up.sql
-- Links an email to the invoice it delivered, so the harbormaster can see when an invoice was
-- emailed, to whom, and whether it was delivered and opened. Before this, an invoice email was
-- linked only through its first line's permit or application, and a manual invoice (no permit)
-- had no link at all.
ALTER TABLE email_messages
    ADD COLUMN invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL;
CREATE INDEX idx_email_messages_invoice ON email_messages (invoice_id) WHERE invoice_id IS NOT NULL;

-- Link the invoice emails sent before this migration. Their subject starts with
-- "Invoice {year}-{NNNN} — " (billing.InvoiceReference), unique per tenant.
UPDATE email_messages em
SET invoice_id = i.id
FROM invoices i
WHERE em.kind = 'invoice'
  AND em.invoice_id IS NULL
  AND em.tenant_id = i.tenant_id
  AND em.subject LIKE 'Invoice ' || extract(year FROM i.issued_at AT TIME ZONE 'UTC')::int
                      || '-' || lpad(i.invoice_number::text, 4, '0') || ' —%';
