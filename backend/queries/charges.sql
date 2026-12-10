-- name: CreateCharge :one
INSERT INTO charges (tenant_id, holder_user_id, kind, permit_id, application_id, description, amount_cents, gl_code)
VALUES ($1, $2, $3, sqlc.narg(permit_id), sqlc.narg(application_id), $4, $5, $6)
RETURNING id;

-- name: ListChargesForTenant :many
-- The holder rides along, so the admin's list says whose charge each line is.
SELECT c.id, c.holder_user_id, c.kind, c.permit_id, c.application_id, c.invoice_id, c.description, c.amount_cents,
       c.gl_code, c.status, c.method, c.reference, c.paid_at, c.created_at, p.card_brand, p.card_last4,
       COALESCE(ident_e.email, '')::text AS holder_email, COALESCE(NULLIF(ident.display_name, ''), ident.phone) AS holder_name
FROM charges c LEFT JOIN payments p ON p.id = c.payment_id AND c.status IN ('paid', 'refunded')
LEFT JOIN users u ON u.id = c.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
WHERE (sqlc.narg(status)::text IS NULL OR c.status = sqlc.narg(status))
ORDER BY c.created_at DESC;

-- name: ListChargesByHolder :many
SELECT c.id, c.holder_user_id, c.kind, c.permit_id, c.application_id, c.invoice_id, c.description, c.amount_cents,
       c.gl_code, c.status, c.method, c.reference, c.paid_at, c.created_at, p.card_brand, p.card_last4, c.on_account
FROM charges c LEFT JOIN payments p ON p.id = c.payment_id AND c.status IN ('paid', 'refunded')
WHERE c.holder_user_id = $1
ORDER BY c.created_at DESC;

-- name: RecordChargePayment :execrows
UPDATE charges SET status='paid', method=$2, reference=$3, paid_at=now(), recorded_by=sqlc.narg(recorded_by), recorded_by_identity_id=sqlc.narg(recorded_by_identity_id), payment_id=sqlc.narg(payment_id)
WHERE id=$1 AND status='owed';

-- name: VoidCharge :exec
UPDATE charges SET status='void' WHERE id=$1 AND status='owed';

-- name: VoidOwedWaitlistChargesForApplication :many
-- Returns the voided charges' invoice ids so the caller can sync invoice statuses.
UPDATE charges SET status='void' WHERE application_id=$1 AND kind='waitlist_fee' AND status='owed'
RETURNING invoice_id;

-- name: GetPermitTypeWaitlistFee :one
SELECT pt.waitlist_fee_cents, g.code AS gl_code, pt.name
FROM permit_types pt JOIN gl_codes g ON g.id = pt.gl_code_id
WHERE pt.id = $1;

-- name: ListChargesForPermitRecord :many
-- All charges for a permit record (the read-only show page), matched by the permit id OR its
-- source application id: the grant/renewal fee links by permit_id, while an earlier waitlist fee
-- links by application_id. The application phase passes permit_id=NULL.
SELECT c.id, c.holder_user_id, c.kind, c.permit_id, c.application_id, c.invoice_id, c.description,
       c.amount_cents, c.gl_code, c.status, c.method, c.reference, c.paid_at, c.created_at,
       p.card_brand, p.card_last4
FROM charges c
LEFT JOIN payments p ON p.id = c.payment_id AND c.status IN ('paid', 'refunded')
WHERE (sqlc.narg(permit_id)::uuid IS NOT NULL AND c.permit_id = sqlc.narg(permit_id))
   OR (sqlc.narg(application_id)::uuid IS NOT NULL AND c.application_id = sqlc.narg(application_id))
ORDER BY c.created_at DESC;

-- name: VoidOwedChargesForPermit :many
-- Void any still-owed charge tied to a permit (e.g. its permit_fee) — used when the permit is
-- revoked, so a cancelled permit carries no outstanding balance. Already-paid charges stand.
UPDATE charges SET status='void' WHERE permit_id=$1 AND status='owed'
RETURNING invoice_id;

-- name: GetChargeInvoice :one
-- The invoice a charge is on, read WITHOUT a lock so the caller can lock the invoice first.
-- Every payment path locks invoice, then lines; locking a line first could deadlock.
SELECT invoice_id FROM charges WHERE id = $1;

-- name: GetChargeForPayment :one
-- Locked: a part-payment can shrink this line's amount, so the payment must record the amount
-- the line has when it is marked paid, not an earlier reading.
SELECT id, holder_user_id, amount_cents, invoice_id, status, kind, description, on_account FROM charges WHERE id = $1
FOR UPDATE;
