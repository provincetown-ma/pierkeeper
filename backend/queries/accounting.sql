-- Accounting reports (tenant-scoped, RLS — run via WithTenantTx). The reports read the
-- charges ledger line by line, because the GL code lives on the line (snapshotted when the
-- charge was raised). The Go side groups the lines; these queries only select them.

-- name: ListCollectedLinesBetween :many
-- Lines paid in [from, to): money received. A line refunded later still counts here, on
-- the day it was paid; the refund counts on the day it was refunded (ListRefundedLinesBetween).
-- payment_status = 'processing' marks a bank payment that has not cleared yet.
SELECT c.id, c.kind, c.description, c.amount_cents, c.gl_code, c.method, c.reference,
       c.paid_at::timestamptz AS at, c.invoice_id,
       COALESCE(i.invoice_number, 0)::int AS invoice_number,
       COALESCE(i.issued_at, c.created_at)::timestamptz AS issued_at,
       COALESCE(p.status, '')::text AS payment_status,
       c.holder_user_id, COALESCE(ident_e.email, '')::text AS holder_email,
       COALESCE(ident.display_name, '')::text AS holder_name
FROM charges c
LEFT JOIN invoices i ON i.id = c.invoice_id
LEFT JOIN payments p ON p.id = c.payment_id
LEFT JOIN users u ON u.id = c.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
WHERE c.status IN ('paid', 'refunded')
  AND c.paid_at >= sqlc.arg(from_at)::timestamptz AND c.paid_at < sqlc.arg(to_at)::timestamptz
ORDER BY c.paid_at, c.id;

-- name: ListRefundedLinesBetween :many
-- Lines refunded in [from, to): money returned.
SELECT c.id, c.kind, c.description, c.amount_cents, c.gl_code, c.method, c.reference,
       c.refunded_at::timestamptz AS at, c.invoice_id,
       COALESCE(i.invoice_number, 0)::int AS invoice_number,
       COALESCE(i.issued_at, c.created_at)::timestamptz AS issued_at,
       c.holder_user_id, COALESCE(ident_e.email, '')::text AS holder_email,
       COALESCE(ident.display_name, '')::text AS holder_name
FROM charges c
LEFT JOIN invoices i ON i.id = c.invoice_id
LEFT JOIN users u ON u.id = c.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
WHERE c.status = 'refunded'
  AND c.refunded_at >= sqlc.arg(from_at)::timestamptz AND c.refunded_at < sqlc.arg(to_at)::timestamptz
ORDER BY c.refunded_at, c.id;

-- name: ListOwedLines :many
-- Every line still owed, oldest first. Age counts from the invoice's issue date (else the
-- line's creation), which is when the holder was asked to pay.
SELECT c.id, c.kind, c.description, c.amount_cents, c.gl_code, c.invoice_id,
       COALESCE(i.invoice_number, 0)::int AS invoice_number,
       COALESCE(i.issued_at, c.created_at)::timestamptz AS issued_at,
       c.holder_user_id, COALESCE(ident_e.email, '')::text AS holder_email,
       COALESCE(ident.display_name, '')::text AS holder_name
FROM charges c
LEFT JOIN invoices i ON i.id = c.invoice_id
LEFT JOIN users u ON u.id = c.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
WHERE c.status = 'owed'
ORDER BY COALESCE(i.issued_at, c.created_at), c.id;
