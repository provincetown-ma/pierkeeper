-- tenant_stripe_accounts is a NON-RLS platform table (mirrors tenant_domains): the
-- Stripe webhook resolves a connected-account id to a tenant before any tenant context
-- exists. Only ever run these via store.Queries() (never WithTenantTx).

-- name: GetStripeAccountForTenant :one
SELECT tenant_id, stripe_account_id, charges_enabled, details_submitted
FROM tenant_stripe_accounts WHERE tenant_id = $1;

-- name: GetTenantForStripeAccount :one
SELECT tenant_id FROM tenant_stripe_accounts WHERE stripe_account_id = $1;

-- name: InsertStripeAccount :exec
INSERT INTO tenant_stripe_accounts (tenant_id, stripe_account_id) VALUES ($1, $2);

-- name: UpdateStripeAccountStatus :exec
UPDATE tenant_stripe_accounts SET charges_enabled = $2, details_submitted = $3, updated_at = now()
WHERE stripe_account_id = $1;
