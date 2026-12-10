-- Online payments (tenant-scoped, RLS — run via WithTenantTx) for the Stripe checkout.
-- channel = 'online' marks the Stripe attempt; method is only the instrument.
-- Settled allocations live on charges.payment_id. checkout_invoice_id is narrower: it
-- records which single invoice a hosted Checkout attempt priced, so the pending state is
-- never inferred from holder recency or untrusted webhook metadata.

-- name: CreatePendingOnlinePayment :one
-- Persist the attempt BEFORE the Stripe call. Its UUID is the provider idempotency key;
-- the frozen URLs/email keep every retry byte-for-byte stable. The channel is always
-- 'online'; the method is the instrument the payer chose (card or us_bank_account).
INSERT INTO payments (
  tenant_id, holder_user_id, amount_cents, method, channel, status,
  checkout_invoice_id, checkout_success_url, checkout_cancel_url, checkout_email,
  checkout_account_id
)
VALUES (sqlc.arg(tenant_id), sqlc.arg(holder_user_id), sqlc.arg(amount_cents), sqlc.arg(method),
        'online', 'pending', sqlc.narg(checkout_invoice_id), sqlc.narg(checkout_success_url),
        sqlc.narg(checkout_cancel_url), sqlc.arg(checkout_email), sqlc.narg(checkout_account_id))
RETURNING id;

-- name: AttachCheckoutSession :execrows
-- A lost provider response or failed DB commit is resumed with the attempt UUID's same
-- idempotency key. Attach only once; concurrent retries then read the authoritative row.
UPDATE payments
SET stripe_checkout_session_id = $2, checkout_url = $3
WHERE id = $1 AND status = 'pending'
  AND stripe_checkout_session_id IS NULL AND checkout_url IS NULL;

-- name: AttachObservedCheckoutSession :execrows
-- Webhook fallback when Stripe created a Session but its API response was lost. Terminal
-- event payloads do not need a return URL; binding the Session id makes re-delivery normal.
UPDATE payments SET stripe_checkout_session_id = $2
WHERE id = $1 AND status = 'pending' AND stripe_checkout_session_id IS NULL;

-- name: MarkUnattachedCheckoutFailed :execrows
-- A definitive provider rejection created no Session, so release the durable attempt.
UPDATE payments SET status = 'failed'
WHERE id = $1 AND status = 'pending' AND stripe_checkout_session_id IS NULL;

-- name: GetPaymentBySession :one
SELECT id, holder_user_id, amount_cents, status, stripe_payment_intent_id,
       checkout_invoice_id, checkout_url
FROM payments WHERE stripe_checkout_session_id = $1
FOR UPDATE;

-- name: GetPaymentForCheckoutEvent :one
-- Normal events resolve by Session id. If Stripe's create response was lost before the
-- local attach, our signed metadata payment UUID recovers that exact durable attempt.
SELECT id, holder_user_id, amount_cents, applied_cents, method, status, stripe_payment_intent_id,
       stripe_checkout_session_id, checkout_invoice_id, checkout_account_id
FROM payments
WHERE stripe_checkout_session_id = $1
   OR (id = $2 AND stripe_checkout_session_id IS NULL AND status = 'pending')
ORDER BY (stripe_checkout_session_id = $1) DESC
LIMIT 1
FOR UPDATE;

-- name: GetPendingCheckoutForInvoice :one
SELECT p.id, p.stripe_checkout_session_id, p.checkout_url, p.amount_cents, p.applied_cents,
       p.checkout_success_url, p.checkout_cancel_url, p.checkout_email,
       p.checkout_account_id, p.method
FROM payments p
WHERE p.checkout_invoice_id = $1 AND p.holder_user_id = $2
  AND p.channel = 'online' AND p.status = 'pending'
LIMIT 1;

-- name: HasLegacyPendingCheckoutForHolder :one
-- Pre-0064 sessions cannot always be associated safely (absorb-fee sessions had no
-- line carrying payment_id). Block a new attempt until Stripe delivers their terminal
-- webhook rather than risk creating another externally live session.
SELECT EXISTS (
  SELECT 1 FROM payments
  WHERE holder_user_id = $1 AND channel = 'online' AND status = 'pending'
    AND checkout_invoice_id IS NULL
);

-- name: GetPaymentByIntent :one
-- The charge.refunded webhook arrives with only the payment-intent id.
SELECT id, holder_user_id, amount_cents, method, status
FROM payments WHERE stripe_payment_intent_id = $1;

-- name: GetPaymentForRefund :one
SELECT id, holder_user_id, amount_cents, method, channel, status, stripe_payment_intent_id,
       checkout_account_id
FROM payments WHERE id = $1
FOR UPDATE;

-- name: GetPaymentByIntentForRefund :one
-- Serialize refund events/API requests on the payment before changing an attempt or
-- its ledger. The connected-account webhook has already established tenant scope.
SELECT id, holder_user_id, amount_cents, method, channel, status, stripe_payment_intent_id
FROM payments WHERE stripe_payment_intent_id = $1
FOR UPDATE;

-- name: CreatePaymentRefundAttempt :one
-- Commit this UUID before the Stripe call. It is the request idempotency key and lets
-- a webhook bind a refund whose create response never reached us.
INSERT INTO payment_refunds (tenant_id, payment_id, amount_cents, currency, source, requested_by, requested_by_identity_id)
VALUES (sqlc.arg(tenant_id), sqlc.arg(payment_id), sqlc.arg(amount_cents), sqlc.arg(currency), 'admin', sqlc.narg(requested_by), sqlc.narg(requested_by_identity_id))
RETURNING id, payment_id, stripe_refund_id, amount_cents, currency, status, source, requested_by, requested_by_identity_id, created_at;

-- name: GetLivePaymentRefund :one
SELECT id, payment_id, stripe_refund_id, amount_cents, currency, status, source, requested_by, requested_by_identity_id, created_at
FROM payment_refunds
WHERE payment_id = $1 AND source = 'admin' AND status IN ('pending','requires_action')
LIMIT 1;

-- name: GetPaymentRefundByID :one
SELECT id, payment_id, stripe_refund_id, amount_cents, currency, status, source, requested_by, requested_by_identity_id, created_at
FROM payment_refunds WHERE id = $1;

-- name: GetPaymentRefundByStripeID :one
SELECT id, payment_id, stripe_refund_id, amount_cents, currency, status, source, requested_by, requested_by_identity_id, created_at
FROM payment_refunds WHERE stripe_refund_id = $1;

-- name: CreateDashboardRefundAttempt :one
INSERT INTO payment_refunds (tenant_id, payment_id, stripe_refund_id, amount_cents, currency, status, source)
VALUES (sqlc.arg(tenant_id), sqlc.arg(payment_id), sqlc.narg(stripe_refund_id),
        sqlc.arg(amount_cents), sqlc.arg(currency), sqlc.arg(status), 'dashboard')
RETURNING id, payment_id, stripe_refund_id, amount_cents, currency, status, source, requested_by, requested_by_identity_id, created_at;

-- name: SetPaymentRefundResult :one
-- A known Stripe id is immutable. The predicate prevents an event/API race from
-- attaching a different provider refund to this durable attempt.
UPDATE payment_refunds
SET stripe_refund_id = COALESCE(stripe_refund_id, sqlc.arg(stripe_refund_id)),
    status = CASE
      WHEN status IN ('failed','canceled') THEN status
      WHEN status = 'succeeded' AND sqlc.arg(status) NOT IN ('failed','canceled') THEN status
      ELSE sqlc.arg(status)
    END,
    updated_at = now()
WHERE id = sqlc.arg(id)
  AND (stripe_refund_id IS NULL OR stripe_refund_id = sqlc.arg(stripe_refund_id))
  AND amount_cents = sqlc.arg(amount_cents) AND currency = sqlc.arg(currency)
RETURNING id, payment_id, stripe_refund_id, amount_cents, currency, status, source, requested_by, requested_by_identity_id, created_at;

-- name: SetPaymentRefundStatus :one
-- Used when Stripe definitively rejects a locally-created attempt before returning a
-- refund object. Terminal provider states remain monotonic under webhook/API races.
UPDATE payment_refunds
SET status = CASE
      WHEN status IN ('failed','canceled') THEN status
      WHEN status = 'succeeded' AND sqlc.arg(status) NOT IN ('failed','canceled') THEN status
      ELSE sqlc.arg(status)
    END,
    updated_at = now()
WHERE id = sqlc.arg(id)
RETURNING id, payment_id, stripe_refund_id, amount_cents, currency, status, source, requested_by, requested_by_identity_id, created_at;

-- name: HasSucceededPaymentRefund :one
SELECT EXISTS (
  SELECT 1 FROM payment_refunds WHERE payment_id = $1 AND status = 'succeeded'
);

-- name: SucceededPaymentRefundTotal :one
SELECT COALESCE(sum(amount_cents), 0)::bigint
FROM payment_refunds
WHERE payment_id = $1 AND status = 'succeeded';

-- name: HasAnyPaymentRefund :one
SELECT EXISTS (SELECT 1 FROM payment_refunds WHERE payment_id = $1);

-- name: MarkPaymentSucceeded :execrows
-- Guarded to 'pending' so a re-delivered webhook updates 0 rows and no-ops.
UPDATE payments SET status='succeeded', succeeded_at=now(), stripe_payment_intent_id=$2,
  checkout_invoice_id=COALESCE(checkout_invoice_id, $3)
WHERE id=$1 AND status='pending';

-- name: MarkPaymentProcessing :execrows
-- A bank (ACH) debit was authorized: Checkout completed with payment_status=unpaid. The
-- ledger counts it as paid now (the harbormaster's rule), and the payment waits here until
-- the bank clears or returns it. Guarded to 'pending' so a re-delivered event no-ops.
UPDATE payments SET status='processing', stripe_payment_intent_id=$2,
  checkout_invoice_id=COALESCE(checkout_invoice_id, $3)
WHERE id=$1 AND status='pending';

-- name: MarkPaymentCleared :execrows
-- The bank cleared a processing debit. The ledger is already paid, so only the payment
-- changes. Guarded to 'processing' so a re-delivered event no-ops.
UPDATE payments SET status='succeeded', succeeded_at=now()
WHERE id=$1 AND status='processing';

-- name: MarkBankPaymentFailed :execrows
-- The bank returned a debit that the ledger already counted as paid. Guarded to
-- 'processing': 0 rows means a re-delivered event, and the caller then does nothing.
UPDATE payments SET status='failed', ach_failed_at=now()
WHERE id=$1 AND status='processing';

-- name: ReowePaymentCharges :many
-- A returned bank debit puts what it paid back on the same invoice as owed. payment_id
-- stays: it links the owed line to the failed payment (the queue reads it), and a later
-- payment overwrites it. A line of a permit the harbormaster revoked meanwhile becomes void
-- instead, because revoking clears what the permit owes. The fee line is handled apart.
UPDATE charges c
SET status = CASE WHEN EXISTS (
      SELECT 1 FROM permits pm WHERE pm.id = c.permit_id AND pm.status = 'revoked'
    ) THEN 'void' ELSE 'owed' END,
    method = '', reference = '', paid_at = NULL, recorded_by = NULL
WHERE c.payment_id = $1 AND c.status = 'paid' AND c.kind <> 'convenience_fee'
RETURNING c.invoice_id;

-- name: VoidPaidFeeChargeForPayment :many
-- The processing fee of a returned bank debit: the payer never paid it, and the next payment
-- prices its own fee, so it is void, not owed.
UPDATE charges SET status = 'void', method = '', reference = '', paid_at = NULL
WHERE payment_id = $1 AND kind = 'convenience_fee' AND status = 'paid'
RETURNING invoice_id;

-- name: LockBankFailureForReversal :one
-- The returned bank debit whose lines are to be put back as owed. Locks the payment row, so a
-- re-delivered webhook and the sweep reverse it one at a time. No row: not a returned debit.
SELECT id FROM payments
WHERE id = $1 AND status = 'failed' AND ach_failed_at IS NOT NULL
FOR UPDATE;

-- name: ListUnreversedBankFailures :many
-- Returned bank debits whose lines still read paid: the failure is recorded, but another
-- online payment on the invoice held the lines when it arrived. The sweep reverses them.
SELECT p.id FROM payments p
WHERE p.status = 'failed' AND p.ach_failed_at IS NOT NULL
  AND EXISTS (SELECT 1 FROM charges c WHERE c.payment_id = p.id AND c.status = 'paid')
ORDER BY p.ach_failed_at, p.id;

-- name: ListCheckoutsBlockingPayment :many
-- The online payments in progress on the invoices a payment settled. Their amount is fixed,
-- so the lines of those invoices cannot change until each one finishes or is expired.
SELECT pp.id, pp.holder_user_id, pp.checkout_invoice_id, pp.stripe_checkout_session_id,
       pp.checkout_account_id
FROM payments pp
WHERE pp.channel = 'online' AND pp.status = 'pending'
  AND pp.checkout_invoice_id IN (SELECT c.invoice_id FROM charges c WHERE c.payment_id = $1);

-- name: GetFailedBankPaymentForEmail :one
-- The facts for the two "bank payment failed" emails. Read after the reversal commits.
-- The status guard means a payment that is not a returned bank debit sends nothing.
SELECT p.id, p.amount_cents, p.holder_user_id, COALESCE(ident_e.email, '')::text AS holder_email,
       COALESCE(NULLIF(ident.display_name, ''), ident.phone) AS holder_name
FROM payments p
JOIN users u ON u.id = p.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
LEFT JOIN identity_emails ident_e ON ident_e.identity_id = ident.id AND ident_e.is_primary
WHERE p.id = $1 AND p.status = 'failed' AND p.ach_failed_at IS NOT NULL;

-- name: MarkPaymentFailed :execrows
UPDATE payments SET status='failed', checkout_invoice_id=COALESCE(checkout_invoice_id, $2)
WHERE id=$1 AND status='pending';

-- name: MarkPaymentRefunded :execrows
-- Guarded to 'succeeded' so a re-delivered succeeded refund no-ops.
UPDATE payments SET status='refunded', refunded_at=now(), refunded_by=sqlc.narg(refunded_by), refunded_by_identity_id=sqlc.narg(refunded_by_identity_id)
WHERE id=$1 AND status='succeeded';

-- name: RestorePaymentAfterFailedRefund :execrows
-- Stripe can move a refund from succeeded to failed. Restore the payment ledger only
-- when the service has established that no other whole-refund attempt succeeded.
UPDATE payments SET status='succeeded', refunded_at=NULL, refunded_by=NULL, refunded_by_identity_id=NULL
WHERE id=$1 AND status='refunded';

-- name: MarkPaymentChargesPaid :execrows
-- Settle the locked, amount-verified owed lines of this Checkout's invoice. The method is
-- the payment's own instrument.
UPDATE charges SET status='paid', method=sqlc.arg(method), reference=sqlc.arg(reference),
  paid_at=now(), payment_id=sqlc.arg(payment_id)
WHERE invoice_id=sqlc.arg(invoice_id) AND status='owed';

-- name: MarkPaymentChargesRefunded :many
-- Flip a payment's paid charges to refunded; returns their invoice ids for status sync.
UPDATE charges SET status='refunded', refunded_at=now()
WHERE payment_id=$1 AND status='paid'
RETURNING invoice_id;

-- name: RestorePaymentChargesAfterFailedRefund :many
UPDATE charges SET status='paid', refunded_at=NULL
WHERE payment_id=$1 AND status='refunded'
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
WHERE invoice_id = $1 AND status = 'owed' ORDER BY created_at, id
FOR UPDATE;

-- name: CreateFeeCharge :one
-- The pass-through convenience fee, attached to the invoice being paid AND to the
-- payment whose session raised it (payment_id makes the teardown precise).
INSERT INTO charges (tenant_id, holder_user_id, kind, invoice_id, payment_id, description, amount_cents, gl_code)
VALUES ($1, $2, 'convenience_fee', $3, $4, $5, $6, $7)
RETURNING id;

-- name: ListPaymentCoverage :many
-- One row per line a payment covers. Optional invoice/holder selectors limit which
-- payments are expanded, while every charge covered by each selected payment is still
-- returned for an honest whole-payment refund confirmation. A processing (clearing) bank
-- payment is listed like a settled one. A failed bank payment (ach_failed_at) is listed too,
-- so the history shows it: its rows are the lines still linked to it (re-owed, or the void
-- fee), or ONE row with no charge on its checkout invoice once a later payment took the lines.
WITH refund_states AS (
  SELECT payment_id,
         COALESCE(sum(amount_cents) FILTER (WHERE status = 'succeeded'), 0)::bigint AS refunded_amount_cents,
         COALESCE(bool_or(status = 'pending'), false) AS has_pending_refund,
         COALESCE(bool_or(status = 'requires_action'), false) AS has_action_refund
  FROM payment_refunds
  GROUP BY payment_id
)
SELECT p.id AS payment_id, p.amount_cents AS payment_amount_cents,
       p.method, p.status AS payment_status, p.card_brand, p.card_last4,
       p.created_at AS payment_created_at, p.ach_failed_at,
       COALESCE(NULLIF(p.reference, ''), p.stripe_payment_intent_id, '') AS payment_reference,
       COALESCE(rs.refunded_amount_cents, 0)::bigint AS refunded_amount_cents,
       CASE
         WHEN p.status = 'refunded' OR COALESCE(rs.refunded_amount_cents, 0) >= p.amount_cents THEN 'succeeded'
         WHEN COALESCE(rs.has_action_refund, false) THEN 'requires_action'
         WHEN COALESCE(rs.has_pending_refund, false) THEN 'pending'
         WHEN COALESCE(rs.refunded_amount_cents, 0) > 0 THEN 'partial'
         ELSE 'none'
       END::text AS refund_status,
       c.id AS charge_id, c.description, c.amount_cents AS charge_amount_cents,
       c.status AS charge_status,
       i.id AS invoice_id, i.invoice_number, i.issued_at
FROM payments p
LEFT JOIN charges c ON c.payment_id = p.id
JOIN invoices i ON i.id = COALESCE(c.invoice_id, p.checkout_invoice_id)
LEFT JOIN refund_states rs ON rs.payment_id = p.id
WHERE (
    (p.status IN ('succeeded', 'refunded', 'processing') AND c.id IS NOT NULL)
    OR (p.status = 'failed' AND p.ach_failed_at IS NOT NULL)
  )
  AND (
    sqlc.narg(invoice_id)::uuid IS NULL
    OR p.checkout_invoice_id = sqlc.narg(invoice_id)
    OR EXISTS (
      SELECT 1 FROM charges selected
      WHERE selected.payment_id = p.id AND selected.invoice_id = sqlc.narg(invoice_id)
    )
  )
  AND (sqlc.narg(holder_user_id)::uuid IS NULL OR p.holder_user_id = sqlc.narg(holder_user_id))
ORDER BY p.created_at DESC, i.issued_at, c.created_at;

-- name: CountPaymentsForTenant :one
-- Guards the disconnect action: a municipality that has taken money must keep the link
-- to the Stripe account that holds the record. RLS scopes this to the tenant.
SELECT COUNT(*) FROM payments;

-- name: GetPaymentForRefundEmail :one
-- The payment facts the refund email needs. ListChargesForPayment supplies the lines.
-- The sender reads this after the refund commits, in its own tenant tx. The status guard
-- matters: Stripe can move a refund back to failed, and RestorePaymentAfterFailedRefund
-- then flips the payment to succeeded. If that lands first, this returns no row and the
-- sender says nothing, so a boater never reads "Refund issued" for money that did not come back.
SELECT p.id, p.amount_cents, p.method, p.holder_user_id,
       COALESCE(hi_e.email, '')::text AS holder_email
FROM payments p
JOIN users u ON u.id = p.holder_user_id
JOIN identities hi ON hi.id = u.identity_id
LEFT JOIN identity_emails hi_e ON hi_e.identity_id = hi.id AND hi_e.is_primary
WHERE p.id = $1 AND p.status = 'refunded';

-- name: ListChargesForPayment :many
-- Every line a payment settled (the convenience fee included — it was paid and refunded
-- too), with the invoice reference parts. A pre-invoice charge has no invoice, hence the
-- LEFT JOIN and the COALESCE (0 = no invoice).
SELECT c.description, c.amount_cents, c.invoice_id, c.permit_id, c.application_id,
       c.status, c.kind,
       COALESCE(i.invoice_number, 0)::int AS invoice_number, i.issued_at
FROM charges c
LEFT JOIN invoices i ON i.id = c.invoice_id
WHERE c.payment_id = $1
ORDER BY c.created_at, c.id;

-- name: ListPaymentsForPermitRecord :many
-- Payments that touched a permit record, matched through its charges by permit id OR
-- application id (the ListChargesForPermitRecord pattern): settled, refunded, processing
-- (a bank debit still clearing) and failed bank debits (ach_failed_at). A failed bank
-- payment also matches through its checkout invoice, because a later payment takes its
-- re-owed lines. Pending and other failed attempts moved no money and are omitted.
-- DISTINCT ON collapses a payment that covered several of the record's lines to one row.
-- The rows come back in id order; the caller sorts by time.
SELECT DISTINCT ON (p.id)
       p.id, p.amount_cents, p.method, p.channel, p.status, p.reference, p.card_brand, p.card_last4,
       p.created_at, p.succeeded_at, p.refunded_at, p.ach_failed_at,
       ri.display_name AS recorded_by_name,
       fi.display_name AS refunded_by_name
FROM payments p
JOIN charges c ON c.payment_id = p.id
  OR (p.ach_failed_at IS NOT NULL AND c.invoice_id = p.checkout_invoice_id)
LEFT JOIN users ru ON ru.id = p.recorded_by
LEFT JOIN identities ri ON ri.id = COALESCE(p.recorded_by_identity_id, ru.identity_id)
LEFT JOIN users fu ON fu.id = p.refunded_by
LEFT JOIN identities fi ON fi.id = COALESCE(p.refunded_by_identity_id, fu.identity_id)
WHERE (p.status IN ('succeeded', 'refunded', 'processing')
       OR (p.status = 'failed' AND p.ach_failed_at IS NOT NULL))
  AND ((sqlc.narg(permit_id)::uuid IS NOT NULL AND c.permit_id = sqlc.narg(permit_id))
    OR (sqlc.narg(application_id)::uuid IS NOT NULL AND c.application_id = sqlc.narg(application_id)))
ORDER BY p.id;

-- name: ListRefundsForPermitRecord :many
-- Refund attempts on the payments of a permit record. The composer decides which to show:
-- a succeeded attempt on an already-refunded payment is NOT listed again (the payment row
-- is the authority), an in-flight one reads "in progress", a failed one is omitted.
SELECT r.id, r.payment_id, r.amount_cents, r.status, r.source, r.created_at, r.updated_at,
       i.display_name AS requested_by_name
FROM payment_refunds r
LEFT JOIN users u ON u.id = r.requested_by
LEFT JOIN identities i ON i.id = COALESCE(r.requested_by_identity_id, u.identity_id)
WHERE r.payment_id IN (
  SELECT c.payment_id FROM charges c
  WHERE c.payment_id IS NOT NULL
    AND ((sqlc.narg(permit_id)::uuid IS NOT NULL AND c.permit_id = sqlc.narg(permit_id))
      OR (sqlc.narg(application_id)::uuid IS NOT NULL AND c.application_id = sqlc.narg(application_id)))
)
ORDER BY r.created_at, r.id;

-- name: ReraiseRefundedPermitFees :many
-- A refund that leaves the permit active puts the permit's fee back on the SAME invoice as
-- owed, so the holder or the harbormaster can pay it again by any method. Only lines of an
-- ACTIVE permit qualify: "refund and cancel" revokes the permit first, so its lines stay
-- refunded. The card processing fee is never re-raised; a new payment prices its own.
-- Returns the invoice ids to re-derive.
-- Only permit lines qualify (the JOIN), but the product columns are copied too, so a future
-- widening cannot make a product line that breaks charges_product_line_check.
INSERT INTO charges (tenant_id, holder_user_id, kind, permit_id, application_id, invoice_id,
                     description, amount_cents, gl_code, reraised_from,
                     product_id, quantity, unit_price_cents, sale_id, on_account, sold_by_user_id, sold_by_identity_id)
SELECT c.tenant_id, c.holder_user_id, c.kind, c.permit_id, c.application_id, c.invoice_id,
       c.description, c.amount_cents, c.gl_code, c.id,
       c.product_id, c.quantity, c.unit_price_cents, c.sale_id, c.on_account, c.sold_by_user_id, c.sold_by_identity_id
FROM charges c
JOIN permits p ON p.id = c.permit_id
WHERE c.payment_id = $1 AND c.status = 'refunded' AND c.kind <> 'convenience_fee'
  AND p.status = 'active'
  AND NOT EXISTS (SELECT 1 FROM charges r WHERE r.reraised_from = c.id AND r.status <> 'void')
RETURNING invoice_id;

-- name: VoidReraisedChargesForPayment :many
-- Stripe moved a refund back to failed, so the payment is paid again. Void the owed lines
-- that the refund re-raised, or the holder would owe the fee twice. A re-raised line that
-- was already paid again stays paid; the harbormaster then refunds the duplicate.
UPDATE charges SET status = 'void'
WHERE status = 'owed'
  AND reraised_from IN (SELECT src.id FROM charges src WHERE src.payment_id = $1)
RETURNING invoice_id;

-- name: SumReraisedOwedForPayment :one
-- The fee a refund put back on the invoice and that is still owed (the refund email says so).
SELECT COALESCE(sum(r.amount_cents), 0)::int
FROM charges r
WHERE r.status = 'owed'
  AND r.reraised_from IN (SELECT src.id FROM charges src WHERE src.payment_id = $1);

-- name: ListPermitsCoveredByPayment :many
-- The permits a payment paid for ("refund and cancel" revokes these first).
SELECT DISTINCT permit_id::uuid AS permit_id FROM charges
WHERE payment_id = $1 AND permit_id IS NOT NULL;

-- name: ListRefundablePaymentsForPermit :many
-- The payments that paid for a permit ("revoke and refund" refunds each in full). A bank
-- payment still clearing is listed too, so the caller refuses it instead of skipping it.
SELECT DISTINCT p.id, p.amount_cents, p.method, p.channel, p.status
FROM payments p
JOIN charges c ON c.payment_id = p.id
WHERE c.permit_id = $1 AND p.status IN ('succeeded','processing');

-- name: SetPaymentAppliedCents :exec
-- Records that a payment pays PART of its invoice (see migration 0069).
UPDATE payments SET applied_cents = sqlc.arg(applied_cents) WHERE id = sqlc.arg(id);

-- name: ListOwedLinesForAllocation :many
-- The owed lines a payment pays, oldest first, locked. The card processing fee is left out:
-- it belongs to the payment that raised it and is settled separately.
SELECT id, amount_cents FROM charges
WHERE invoice_id = $1 AND status = 'owed' AND kind <> 'convenience_fee'
ORDER BY created_at, id
FOR UPDATE;

-- name: ListOwedLinesForAllocationRead :many
-- ListOwedLinesForAllocation without the row locks, for read-only pricing (payment options).
SELECT id, amount_cents FROM charges
WHERE invoice_id = $1 AND status = 'owed' AND kind <> 'convenience_fee'
ORDER BY created_at, id;

-- name: MarkChargePaidByPayment :execrows
UPDATE charges SET status = 'paid', method = sqlc.arg(method), reference = sqlc.arg(reference),
  paid_at = now(), recorded_by = sqlc.narg(recorded_by), recorded_by_identity_id = sqlc.narg(recorded_by_identity_id), payment_id = sqlc.arg(payment_id)
WHERE id = sqlc.arg(id) AND status = 'owed';

-- name: ShrinkOwedCharge :execrows
-- A partial payment pays part of an owed line: the owed line keeps the rest. Guarded so the
-- owed remainder stays above zero (a payment that covers the whole line marks it paid instead).
UPDATE charges SET amount_cents = amount_cents - sqlc.arg(paid_cents)
WHERE id = sqlc.arg(id) AND status = 'owed' AND amount_cents > sqlc.arg(paid_cents);

-- name: InsertPaidPortion :exec
-- The paid part of a split line: a copy of the owed line for the amount paid, settled by this
-- payment. Every line stays wholly paid or wholly owed, which the refund and re-owe logic rely on.
-- reraised_from is copied, so a paid part of a re-owed line still traces to its refund.
-- A counter-sale line (kind 'product') keeps its product, quantity, unit price, sale, account
-- flag and seller, so charges_product_line_check holds. On a split product line, quantity and
-- unit_price_cents describe the ORIGINAL sale line; amount_cents is this portion only (the
-- CHECK does not tie amount to quantity × unit price).
INSERT INTO charges (tenant_id, holder_user_id, kind, permit_id, application_id, invoice_id,
                     description, amount_cents, gl_code, status, method, reference, paid_at,
                     recorded_by, recorded_by_identity_id, payment_id, reraised_from,
                     product_id, quantity, unit_price_cents, sale_id, on_account, sold_by_user_id, sold_by_identity_id)
SELECT src.tenant_id, src.holder_user_id, src.kind, src.permit_id, src.application_id, src.invoice_id,
       src.description, sqlc.arg(paid_cents), src.gl_code, 'paid', sqlc.arg(method), sqlc.arg(reference), now(),
       sqlc.narg(recorded_by), sqlc.narg(recorded_by_identity_id), sqlc.arg(payment_id), src.reraised_from,
       src.product_id, src.quantity, src.unit_price_cents, src.sale_id, src.on_account, src.sold_by_user_id, src.sold_by_identity_id
FROM charges src WHERE src.id = sqlc.arg(id);

-- name: MarkPaymentFeePaid :execrows
-- The processing fee a partial payment raised is paid by that same payment, with its method.
UPDATE charges SET status = 'paid', method = sqlc.arg(method), reference = sqlc.arg(reference), paid_at = now()
WHERE payment_id = sqlc.arg(payment_id) AND kind = 'convenience_fee' AND status = 'owed';

-- name: OwedFeeForPayment :one
-- The card processing fee a pending payment raised (0 in absorb mode).
SELECT COALESCE(sum(amount_cents), 0)::int FROM charges
WHERE payment_id = $1 AND kind = 'convenience_fee' AND status = 'owed';

-- name: InvoiceHasPendingCheckout :one
-- True while an online attempt is open on the invoice; its lines are frozen then.
SELECT EXISTS (
  SELECT 1 FROM payments WHERE checkout_invoice_id = $1 AND channel = 'online' AND status = 'pending'
);

-- name: PaymentHasPendingCheckout :one
-- True when an invoice this payment settled has an online checkout in progress. A refund
-- then waits: the pending-checkout guard would refuse the ledger change AFTER Stripe refunded.
SELECT EXISTS (
  SELECT 1 FROM payments pp
  WHERE pp.channel = 'online' AND pp.status = 'pending'
    AND pp.checkout_invoice_id IN (SELECT c.invoice_id FROM charges c WHERE c.payment_id = $1)
);

-- name: PaymentCoversOtherPermit :one
-- True when a payment also paid another permit's line. Refunding it "from this permit" would
-- refund the other permit too, so the permit-level refund refuses it.
SELECT EXISTS (
  SELECT 1 FROM charges c
  WHERE c.payment_id = sqlc.arg(payment_id) AND c.kind <> 'convenience_fee'
    AND c.permit_id IS NOT NULL AND c.permit_id <> sqlc.arg(permit_id)::uuid
);

-- name: SetPaymentCard :exec
-- The card that paid (read from Stripe after settlement). Written once.
UPDATE payments SET card_brand = sqlc.arg(card_brand), card_last4 = sqlc.narg(card_last4)
WHERE id = sqlc.arg(id) AND card_brand IS NULL;

-- name: ListOnlinePaymentsMissingDetails :many
-- Settled online payments (card or bank) whose instrument is not known yet (taken before
-- migration 0070, or a fetch that failed). A bank payment that is still clearing counts:
-- the ledger already shows it paid. The server fills them on start.
SELECT id, stripe_payment_intent_id, checkout_account_id FROM payments
WHERE channel = 'online' AND status IN ('processing','succeeded','refunded')
  AND stripe_payment_intent_id IS NOT NULL AND card_brand IS NULL
ORDER BY created_at
LIMIT 200;
