-- A guest's key to pay ONE invoice (migration 0088). Tenant-scoped, RLS: run via WithTenantTx.

-- name: InsertPurchaseToken :exec
INSERT INTO purchase_tokens (tenant_id, invoice_id, holder_user_id, token_hash, expires_at)
VALUES ($1, $2, $3, $4, $5);

-- name: GetPurchaseToken :one
-- A live token with the holder's email (the checkout needs it for the Stripe session).
SELECT t.invoice_id, t.holder_user_id, COALESCE(hi_e.email, '')::text AS holder_email
FROM purchase_tokens t JOIN users u ON u.id = t.holder_user_id
JOIN identities hi ON hi.id = u.identity_id
LEFT JOIN identity_emails hi_e ON hi_e.identity_id = hi.id AND hi_e.is_primary
WHERE t.token_hash = $1 AND t.expires_at > now();

-- name: DeletePurchaseTokensForInvoice :exec
DELETE FROM purchase_tokens WHERE invoice_id = $1;
