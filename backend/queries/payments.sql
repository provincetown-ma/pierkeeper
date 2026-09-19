-- Card payments (tenant-scoped, RLS — run via WithTenantTx) for the online checkout.
-- A payment reaches its invoice through its charges (charges.payment_id); there is no
-- payments.invoice_id because a slice-3b cart payment can span several invoices.

-- name: CreatePendingCardPayment :one
-- One row per Checkout Session. stripe_checkout_session_id is partial-UNIQUE, so a
-- duplicated create is caught by the constraint (it's the webhook idempotency key).
INSERT INTO payments (tenant_id, holder_user_id, amount_cents, method, status, stripe_checkout_session_id)
VALUES ($1, $2, $3, 'card', 'pending', $4)
RETURNING id;

-- name: GetPaymentBySession :one
SELECT id, holder_user_id, amount_cents, status, stripe_payment_intent_id
FROM payments WHERE stripe_checkout_session_id = $1;

-- name: GetPaymentByIntent :one
-- The charge.refunded webhook arrives with only the payment-intent id.
SELECT id, holder_user_id, amount_cents, method, status
FROM payments WHERE stripe_payment_intent_id = $1;

-- name: GetPaymentForRefund :one
SELECT id, holder_user_id, amount_cents, method, status, stripe_payment_intent_id
FROM payments WHERE id = $1;

-- name: MarkPaymentSucceeded :execrows
-- Guarded to 'pending' so a re-delivered webhook updates 0 rows and no-ops.
UPDATE payments SET status='succeeded', succeeded_at=now(), stripe_payment_intent_id=$2
WHERE id=$1 AND status='pending';

-- name: MarkPaymentFailed :execrows
UPDATE payments SET status='failed' WHERE id=$1 AND status='pending';

-- name: MarkPaymentRefunded :execrows
-- Guarded to 'succeeded' so a re-delivered charge.refunded no-ops.
UPDATE payments SET status='refunded', refunded_at=now(), refunded_by=sqlc.narg(refunded_by)
WHERE id=$1 AND status='succeeded';

-- name: MarkPaymentChargesPaid :exec
-- Settle every owed line of the invoice this payment covers.
UPDATE charges SET status='paid', method='card', reference=$3, paid_at=now(), payment_id=$1
WHERE invoice_id=$2 AND status='owed';

-- name: MarkPaymentChargesRefunded :many
-- Flip a payment's paid charges to refunded; returns their invoice ids for status sync.
UPDATE charges SET status='refunded', refunded_at=now()
WHERE payment_id=$1 AND status='paid'
RETURNING invoice_id;

-- name: VoidOwedFeeChargesForInvoice :exec
-- Restart safety: clear any stale pass-through fee BEFORE a new session is priced, so a
-- re-started checkout never charges a fee on a fee-inflated subtotal.
UPDATE charges SET status='void'
WHERE invoice_id=$1 AND kind='convenience_fee' AND status='owed';

-- name: VoidFeeChargeForPayment :exec
-- Abandonment teardown: void only the fee raised by THIS payment's session (never a
-- newer session's fee), leaving the real lines owed — the invoice is still due.
UPDATE charges SET status='void'
WHERE payment_id=$1 AND kind='convenience_fee' AND status='owed';

-- name: ListOwedChargesForInvoice :many
-- Priced AFTER VoidOwedFeeChargesForInvoice, so no stale fee line is in the subtotal.
SELECT id, description, amount_cents FROM charges
WHERE invoice_id = $1 AND status = 'owed' ORDER BY created_at;

-- name: CreateFeeCharge :one
-- The pass-through convenience fee, attached to the invoice being paid AND to the
-- payment whose session raised it (payment_id makes the teardown precise).
INSERT INTO charges (tenant_id, holder_user_id, kind, invoice_id, payment_id, description, amount_cents, gl_code)
VALUES ($1, $2, 'convenience_fee', $3, $4, $5, $6, $7)
RETURNING id;

-- name: GetInvoiceIDForPayment :one
-- Resolves a settled payment back to its invoice (nothing links them while pending).
SELECT invoice_id FROM charges
WHERE payment_id = $1 AND invoice_id IS NOT NULL LIMIT 1;

-- name: GetPendingPaymentForHolder :one
-- The cancel-return page knows the INVOICE (the session id can't be baked into a cancel
-- URL — it doesn't exist until after the session is created, and Stripe only substitutes
-- {CHECKOUT_SESSION_ID} into success URLs). A holder has at most one live checkout at a
-- time, so the newest pending payment is the one being abandoned.
SELECT id, stripe_checkout_session_id FROM payments
WHERE holder_user_id = $1 AND status = 'pending'
ORDER BY created_at DESC LIMIT 1;
