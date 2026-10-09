-- tenant_stripe_accounts is a NON-RLS platform table (mirrors tenant_domains): the
-- Stripe webhook resolves a connected-account id to a tenant before any tenant context
-- exists. Only ever run these via store.Queries() (never WithTenantTx).

-- name: GetStripeAccountForTenant :one
SELECT tenant_id, stripe_account_id, card_payments_status,
       payouts_status, requirements_due, future_requirements_due, closed,
       bank_payments_status, bank_method_enabled
FROM tenant_stripe_accounts WHERE tenant_id = $1;

-- name: GetTenantForStripeAccount :one
SELECT tenant_id FROM tenant_stripe_accounts WHERE stripe_account_id = $1;

-- name: InsertStripeAccount :exec
INSERT INTO tenant_stripe_accounts (tenant_id, stripe_account_id) VALUES ($1, $2);

-- name: DeleteStripeAccountForTenant :execrows
-- Removes the link between the municipality and its Stripe account, so the
-- administrator can connect again with a different contact email. The Stripe account
-- itself stays at Stripe. The caller must check the guards first.
DELETE FROM tenant_stripe_accounts WHERE tenant_id = $1;

-- Creation intents are tenant-scoped RLS state. These three queries must only
-- run through Store.WithTenantTx, never Store.Queries.

-- name: InsertStripeAccountCreationIntent :exec
INSERT INTO tenant_stripe_account_creation_intents (tenant_id, municipality_name, contact_email)
VALUES ($1, $2, $3)
ON CONFLICT (tenant_id) DO NOTHING;

-- name: GetStripeAccountCreationIntent :one
SELECT tenant_id, municipality_name, contact_email, created_at, attempt_id
FROM tenant_stripe_account_creation_intents
WHERE tenant_id = $1;

-- name: DeleteStripeAccountCreationIntent :exec
DELETE FROM tenant_stripe_account_creation_intents WHERE tenant_id = $1;

-- name: LockStripeAccount :one
-- Locks the account row for a status refresh, so two refreshes at the same time compare
-- their before and after states one at a time (one system.stripe_account feed row per change).
SELECT tenant_id FROM tenant_stripe_accounts WHERE stripe_account_id = $1 FOR UPDATE;

-- name: UpdateStripeAccountStatus :exec
UPDATE tenant_stripe_accounts
SET closed = closed OR $6,
    card_payments_status = CASE WHEN closed OR $6 THEN 'restricted' ELSE $2 END,
    payouts_status = CASE WHEN closed OR $6 THEN 'restricted' ELSE $3 END,
    bank_payments_status = CASE WHEN closed OR $6 THEN 'restricted' ELSE $7 END,
    bank_method_enabled = NOT (closed OR $6) AND $8,
    requirements_due = $4,
    future_requirements_due = $5,
    updated_at = now()
WHERE stripe_account_id = $1;

-- name: CloseStripeAccount :exec
UPDATE tenant_stripe_accounts
SET card_payments_status = 'restricted', payouts_status = 'restricted',
    bank_payments_status = 'restricted', bank_method_enabled = false, closed = true,
    updated_at = now()
WHERE stripe_account_id = $1;
