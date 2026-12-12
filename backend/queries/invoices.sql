-- Invoices + payments (tenant-scoped, RLS — run via WithTenantTx).

-- name: NextInvoiceNumber :one
-- Per-tenant monotonic (RLS scopes the MAX). UNIQUE(tenant_id, invoice_number) is the
-- backstop against a low-volume race — the applicationReference pattern.
SELECT COALESCE(MAX(invoice_number), 0) + 1 FROM invoices;

-- name: CreateInvoice :one
INSERT INTO invoices (tenant_id, invoice_number, holder_user_id, memo, created_by_user_id, created_by_identity_id)
VALUES ($1, $2, $3, $4, sqlc.narg(created_by_user_id), sqlc.narg(created_by_identity_id))
RETURNING id, invoice_number, issued_at;

-- name: AttachChargeToInvoice :exec
UPDATE charges SET invoice_id = $2 WHERE id = $1;

-- name: GetInvoice :one
SELECT i.id, i.invoice_number, i.holder_user_id, i.status, i.memo, i.created_by_user_id,
       i.issued_at, i.paid_at,
       COALESCE(ident_e.email, '')::text AS holder_email, COALESCE(NULLIF(ident.display_name, ''), ident.phone) AS holder_name
FROM invoices i
JOIN users u ON u.id = i.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
WHERE i.id = $1;

-- name: GetInvoiceForCheckout :one
-- Serializes local Checkout-attempt preparation and every competing invoice mutation.
-- The durable attempt commits before the provider call begins.
SELECT i.id, i.invoice_number, i.holder_user_id, i.status, i.memo, i.created_by_user_id,
       i.issued_at, i.paid_at,
       COALESCE(ident_e.email, '')::text AS holder_email, COALESCE(NULLIF(ident.display_name, ''), ident.phone) AS holder_name
FROM invoices i
JOIN users u ON u.id = i.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
WHERE i.id = $1
FOR UPDATE OF i;

-- name: GetInvoiceForPaymentOptions :one
-- The invoice facts the payment-options read needs. No lock: that read changes nothing.
SELECT i.id, i.holder_user_id, i.status
FROM invoices i
WHERE i.id = $1;

-- name: ListInvoicesForTenant :many
SELECT i.id, i.invoice_number, i.holder_user_id, i.status, i.memo, i.issued_at, i.paid_at,
       COALESCE(ident_e.email, '')::text AS holder_email, COALESCE(NULLIF(ident.display_name, ''), ident.phone) AS holder_name,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status <> 'void'), 0)::int AS total_cents,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status = 'owed'), 0)::int AS balance_cents
FROM invoices i
JOIN users u ON u.id = i.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
WHERE (sqlc.narg(status)::text IS NULL OR i.status = sqlc.narg(status))
  -- Optional: one customer's invoices (the admin person page).
  AND (sqlc.narg(holder_user_id)::uuid IS NULL OR i.holder_user_id = sqlc.narg(holder_user_id))
ORDER BY i.created_at DESC;

-- name: ListInvoicesByHolder :many
SELECT i.id, i.invoice_number, i.status, i.memo, i.issued_at, i.paid_at,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status <> 'void'), 0)::int AS total_cents,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status = 'owed'), 0)::int AS balance_cents
FROM invoices i
WHERE i.holder_user_id = $1
ORDER BY i.created_at DESC;

-- name: ListChargesForInvoice :many
-- payment_id rides along so the HM's refund action knows which payment to reverse.
-- The paying card rides along too, so a paid line says which card paid it. Only a paid or
-- refunded line reads it: a line re-owed after a failed bank payment keeps that payment_id,
-- and must not show the failed account as the payer.
SELECT c.id, c.holder_user_id, c.kind, c.permit_id, c.application_id, c.invoice_id, c.payment_id, c.description,
       c.amount_cents, c.gl_code, c.status, c.method, c.reference, c.paid_at, c.created_at,
       p.card_brand, p.card_last4
FROM charges c LEFT JOIN payments p ON p.id = c.payment_id AND c.status IN ('paid', 'refunded')
WHERE c.invoice_id = $1 ORDER BY c.created_at;

-- name: SetInvoiceStatus :exec
-- paid_at is stamped when entering 'paid' and cleared when leaving it.
UPDATE invoices SET status = $2,
  paid_at = CASE WHEN $2::text = 'paid' THEN COALESCE(paid_at, now()) ELSE NULL END
WHERE id = $1;

-- name: VoidInvoiceCharges :exec
UPDATE charges SET status='void' WHERE invoice_id=$1 AND status='owed';

-- name: CreatePayment :one
-- Slice 2 writes offline records: method cash/check/other, status 'succeeded'.
INSERT INTO payments (tenant_id, holder_user_id, amount_cents, method, status, reference, recorded_by, recorded_by_identity_id, succeeded_at)
VALUES ($1, $2, $3, $4, 'succeeded', $5, sqlc.narg(recorded_by), sqlc.narg(recorded_by_identity_id), now())
RETURNING id;

-- name: MarkInvoiceChargesPaid :execrows
UPDATE charges SET status='paid', method=$2, reference=$3, paid_at=now(),
  recorded_by=sqlc.narg(recorded_by), recorded_by_identity_id=sqlc.narg(recorded_by_identity_id), payment_id=$4
WHERE invoice_id=$1 AND status='owed';

-- name: ListInvoicesForSelectedPeople :many
-- Resolves invoices for selected person identifiers inside WithTenantTx (RLS-scoped).
-- Reads holder email from identities (never users.email) and includes the newest sent timestamp.
SELECT i.id, i.invoice_number, i.holder_user_id, i.status, i.issued_at,
       COALESCE(ident_e.email, '')::text AS holder_email,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status = 'owed'), 0)::int AS balance_cents,
       le.last_sent_at
FROM invoices i
JOIN users u ON u.id = i.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
LEFT JOIN LATERAL (
  SELECT em.created_at AS last_sent_at
  FROM email_messages em
  WHERE em.invoice_id = i.id
  ORDER BY em.created_at DESC, em.id DESC
  LIMIT 1
) le ON true
WHERE i.holder_user_id = ANY(sqlc.arg(person_ids)::uuid[])
ORDER BY i.created_at DESC, i.id;

-- name: ListInvoicesForSelectedPermits :many
-- Resolves deduplicated invoices linked to selected permits inside WithTenantTx (RLS-scoped).
-- Matches charges linked directly by permit_id or via the permit's source application_id.
SELECT i.id, i.invoice_number, i.holder_user_id, i.status, i.issued_at,
       COALESCE(ident_e.email, '')::text AS holder_email,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status = 'owed'), 0)::int AS balance_cents,
       le.last_sent_at
FROM invoices i
JOIN users u ON u.id = i.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
LEFT JOIN LATERAL (
  SELECT em.created_at AS last_sent_at
  FROM email_messages em
  WHERE em.invoice_id = i.id
  ORDER BY em.created_at DESC, em.id DESC
  LIMIT 1
) le ON true
WHERE EXISTS (
  SELECT 1
  FROM charges c
  JOIN permits pm ON (
    c.permit_id = pm.id
    OR (pm.application_id IS NOT NULL AND c.application_id = pm.application_id)
  )
  WHERE c.invoice_id = i.id
    AND pm.id = ANY(sqlc.arg(permit_ids)::uuid[])
)
ORDER BY i.created_at DESC, i.id;

-- name: GetInvoiceSendState :one
-- Fresh state check for one invoice inside WithTenantTx right before sending.
SELECT i.id, i.status,
       COALESCE(ident_e.email, '')::text AS holder_email,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status = 'owed'), 0)::int AS balance_cents,
       le.last_sent_at
FROM invoices i
JOIN users u ON u.id = i.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
LEFT JOIN LATERAL (
  SELECT em.created_at AS last_sent_at
  FROM email_messages em
  WHERE em.invoice_id = i.id
  ORDER BY em.created_at DESC, em.id DESC
  LIMIT 1
) le ON true
WHERE i.id = $1;
