-- Products and counter sales (tenant-scoped, RLS — run via WithTenantTx).

-- name: ListProducts :many
-- The catalog, with its GL code and how many lines sold it (a sold product cannot be deleted).
SELECT p.id, p.name, p.unit, p.price_cents, p.gl_code_id, g.code AS gl_code, (g.active AND g.removed_at IS NULL)::bool AS gl_active,
       p.online_sale, p.active, p.position, p.created_at, p.updated_at,
       (SELECT count(*) FROM charges c WHERE c.product_id = p.id)::int AS sale_count
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
WHERE p.removed_at IS NULL
ORDER BY p.position, lower(p.name);

-- name: ListArchivedProducts :many
SELECT p.id, p.name, p.unit, p.price_cents, p.gl_code_id, g.code AS gl_code, (g.active AND g.removed_at IS NULL)::bool AS gl_active,
       p.online_sale, p.active, p.position, p.created_at, p.updated_at, p.removed_at,
       (SELECT count(*) FROM charges c WHERE c.product_id = p.id)::int AS sale_count
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
WHERE p.removed_at IS NOT NULL
ORDER BY p.removed_at DESC, lower(p.name);

-- name: GetProduct :one
SELECT p.id, p.name, p.unit, p.price_cents, p.gl_code_id, g.code AS gl_code, (g.active AND g.removed_at IS NULL)::bool AS gl_active,
       p.online_sale, p.active, p.position, p.created_at, p.updated_at,
       (SELECT count(*) FROM charges c WHERE c.product_id = p.id)::int AS sale_count
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
WHERE p.id = $1 AND p.removed_at IS NULL;

-- name: ListShopProducts :many
-- The products a person may buy online: active and sold online. The service drops a product
-- whose GL code is not usable (the placeholder), as the counter does. The web never sees the code.
SELECT p.id, p.name, p.unit, p.price_cents, p.online_sale, g.code AS gl_code, (g.active AND g.removed_at IS NULL)::bool AS gl_active
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
WHERE p.active AND p.online_sale <> 'off' AND p.removed_at IS NULL
ORDER BY p.position, lower(p.name);

-- name: GetProductGLState :one
-- A product and its GL code, read FOR SHARE (the locking contract): a concurrent deactivation
-- of the code waits for this write, or this write sees the code inactive.
SELECT p.id, p.name, p.unit, p.price_cents, p.active, p.online_sale, g.code AS gl_code, (g.active AND g.removed_at IS NULL)::bool AS gl_active
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
WHERE p.id = $1 AND p.removed_at IS NULL
FOR SHARE OF p, g;

-- name: NextProductPosition :one
SELECT (COALESCE(MAX(position), -1) + 1)::int AS position FROM products WHERE removed_at IS NULL;

-- name: CreateProduct :one
INSERT INTO products (tenant_id, name, unit, price_cents, gl_code_id, active, position, online_sale)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING id;

-- name: UpdateProduct :one
UPDATE products SET
  name        = COALESCE(sqlc.narg(name), name),
  unit        = COALESCE(sqlc.narg(unit), unit),
  price_cents = COALESCE(sqlc.narg(price_cents), price_cents),
  gl_code_id  = COALESCE(sqlc.narg(gl_code_id), gl_code_id),
  active      = COALESCE(sqlc.narg(active), active),
  position    = COALESCE(sqlc.narg(position), position),
  online_sale = COALESCE(sqlc.narg(online_sale), online_sale),
  updated_at  = now()
WHERE id = sqlc.arg(id) AND removed_at IS NULL
RETURNING id;

-- name: LockProduct :one
SELECT id, name FROM products WHERE id = $1 AND removed_at IS NULL FOR UPDATE;

-- name: CountChargesForProduct :one
SELECT count(*)::int FROM charges WHERE product_id = $1;

-- name: DeleteProduct :execrows
UPDATE products SET removed_at = now(), updated_at = now() WHERE id = $1 AND removed_at IS NULL;

-- name: GetProductForRestore :one
SELECT p.id, p.name, p.active, g.code AS gl_code, (g.active AND g.removed_at IS NULL)::bool AS gl_active
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
WHERE p.id = $1 AND p.removed_at IS NOT NULL
FOR UPDATE OF p;

-- name: RestoreProduct :one
UPDATE products SET
  removed_at = NULL,
  name       = COALESCE(sqlc.narg(name), name),
  active     = COALESCE(sqlc.narg(active), active),
  updated_at = now()
WHERE id = sqlc.arg(id) AND removed_at IS NOT NULL
RETURNING id;

-- name: LockMemberAccount :one
-- The customer's membership, locked: two sales on account for one customer run one after the
-- other, so both see the account total the other wrote.
SELECT u.id, COALESCE(ie.email, '')::text AS email, u.role, u.status, u.account_allowed, u.account_limit_cents,
       COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS name
FROM users u
JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE u.id = $1
FOR UPDATE OF u;

-- name: GetMemberAccount :one
SELECT u.id, COALESCE(ie.email, '')::text AS email, u.account_allowed, u.account_limit_cents,
       COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS name
FROM users u
JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE u.id = $1;

-- name: SetMemberAccount :exec
UPDATE users SET account_allowed = sqlc.arg(allowed), account_limit_cents = sqlc.narg(limit_cents)
WHERE id = sqlc.arg(id);

-- name: AccountTotals :one
-- A customer's account: unbilled = account purchases not on an invoice yet; unpaid = every
-- owed account purchase, billed or not (the limit counts this).
SELECT
  COALESCE(SUM(amount_cents) FILTER (WHERE invoice_id IS NULL), 0)::int AS unbilled_cents,
  (count(*) FILTER (WHERE invoice_id IS NULL))::int AS unbilled_count,
  COALESCE(SUM(amount_cents), 0)::int AS unpaid_cents
FROM charges
WHERE holder_user_id = $1 AND kind = 'product' AND on_account AND status = 'owed';

-- name: ListUnbilledAccountLines :many
SELECT c.id, c.description, c.amount_cents, c.quantity, c.unit_price_cents, c.product_id, c.sale_id,
       c.created_at, c.sold_by_user_id
FROM charges c
WHERE c.holder_user_id = $1 AND c.kind = 'product' AND c.on_account AND c.status = 'owed' AND c.invoice_id IS NULL
ORDER BY c.created_at, c.id;

-- name: CreateSale :exec
INSERT INTO sales (id, tenant_id, holder_user_id, sold_by_user_id, sold_by_identity_id, settlement, method, reference, total_cents)
VALUES (sqlc.arg(id), sqlc.arg(tenant_id), sqlc.arg(holder_user_id), sqlc.narg(sold_by_user_id), sqlc.narg(sold_by_identity_id), sqlc.arg(settlement),
        sqlc.narg(method), sqlc.arg(reference), sqlc.arg(total_cents));

-- name: SetSaleInvoice :exec
UPDATE sales SET invoice_id = $2 WHERE id = $1;

-- name: GetSale :one
SELECT id, holder_user_id, settlement, total_cents, invoice_id, created_at FROM sales WHERE id = $1;

-- name: ListChargesForSale :many
-- The lines of one sale, in the order they were written.
SELECT id, description, quantity, unit_price_cents, amount_cents, status, product_id
FROM charges WHERE sale_id = $1 ORDER BY created_at, id;

-- name: ListAbandonedOnlinePurchases :many
-- Online purchases still open after the cut-off that no payment ever touched. The sweep
-- checks again under the invoice lock (InvoiceTouchedByPayment) and skips one with a pending
-- checkout (InvoiceHasPendingCheckout): its lines are frozen.
SELECT s.id AS sale_id, s.holder_user_id, s.total_cents, i.id AS invoice_id
FROM sales s JOIN invoices i ON i.id = s.invoice_id
WHERE s.settlement = 'online' AND i.status = 'open' AND s.created_at < sqlc.arg(cutoff)
  AND NOT EXISTS (
    SELECT 1 FROM charges c
    WHERE c.invoice_id = i.id AND c.kind <> 'convenience_fee'
      AND (c.status IN ('paid','refunded') OR c.payment_id IS NOT NULL))
  AND NOT EXISTS (
    SELECT 1 FROM payments p
    WHERE p.checkout_invoice_id = i.id
      AND (p.status IN ('succeeded','processing','refunded') OR p.ach_failed_at IS NOT NULL))
ORDER BY s.created_at;

-- name: InvoiceTouchedByPayment :one
-- True when any payment paid part of the invoice, or paid it and was then returned or
-- refunded. A paid portion of a part-payment is a paid line; a returned bank payment leaves
-- its lines owed again but still linked to it (payment_id); an online attempt that settled
-- carries checkout_invoice_id. The sweep never voids such an invoice: the money it owes is
-- a real debt, not an abandoned basket.
SELECT (
  EXISTS (
    SELECT 1 FROM charges c
    WHERE c.invoice_id = sqlc.arg(invoice_id) AND c.kind <> 'convenience_fee'
      AND (c.status IN ('paid','refunded') OR c.payment_id IS NOT NULL))
  OR EXISTS (
    SELECT 1 FROM payments p
    WHERE p.checkout_invoice_id = sqlc.arg(invoice_id)
      AND (p.status IN ('succeeded','processing','refunded') OR p.ach_failed_at IS NOT NULL))
)::bool AS touched;

-- name: GetOnlineSaleForPayment :one
-- The online purchase a payment paid, once its invoice is PAID (a part-payment leaves it open,
-- so the receipt waits for the last part). The sender reads it after the settlement commits.
SELECT s.id AS sale_id, s.holder_user_id, s.total_cents, i.id AS invoice_id, i.invoice_number, i.issued_at,
       COALESCE(hi_e.email, '')::text AS holder_email, p.method, p.status AS payment_status, p.card_brand, p.card_last4
FROM payments p
JOIN sales s ON s.invoice_id = p.checkout_invoice_id AND s.settlement = 'online'
JOIN invoices i ON i.id = s.invoice_id
JOIN users u ON u.id = s.holder_user_id
JOIN identities hi ON hi.id = u.identity_id
LEFT JOIN identity_emails hi_e ON hi_e.identity_id = hi.id AND hi_e.is_primary
WHERE p.id = $1 AND i.status = 'paid';

-- name: CreateProductCharge :one
INSERT INTO charges (tenant_id, holder_user_id, kind, description, amount_cents, gl_code,
                     product_id, quantity, unit_price_cents, sale_id, on_account, sold_by_user_id, sold_by_identity_id)
VALUES (sqlc.arg(tenant_id), sqlc.arg(holder_user_id), 'product', sqlc.arg(description), sqlc.arg(amount_cents), sqlc.arg(gl_code),
        sqlc.arg(product_id), sqlc.arg(quantity), sqlc.arg(unit_price_cents), sqlc.arg(sale_id), sqlc.arg(on_account), sqlc.narg(sold_by_user_id), sqlc.narg(sold_by_identity_id))
RETURNING id;

-- name: ListUnbilledAccountLinesThrough :many
-- Every unbilled account purchase made before the cut-off (optionally narrowed by customer
-- or selected charge ids), locked: a second run at the same time waits, then finds these
-- lines on an invoice and skips them.
SELECT c.id, c.holder_user_id, c.amount_cents
FROM charges c
WHERE c.kind = 'product' AND c.on_account AND c.status = 'owed' AND c.invoice_id IS NULL
  AND c.created_at < sqlc.arg(before)
  AND (sqlc.narg(customer_user_id)::uuid IS NULL OR c.holder_user_id = sqlc.narg(customer_user_id)::uuid)
  AND (sqlc.narg(charge_ids)::uuid[] IS NULL OR c.id = ANY(sqlc.narg(charge_ids)::uuid[]))
ORDER BY c.holder_user_id, c.created_at, c.id
FOR UPDATE;

-- name: GetChargeKind :one
SELECT id, kind, invoice_id, holder_user_id, amount_cents, description, status, on_account FROM charges WHERE id = $1;

-- name: ListUnbilledAccountLinesThroughForRead :many
-- The dry run of a billing run: the same lines with customer and purchase details, read
-- without a lock so staff can choose which unbilled items to bill.
SELECT c.id, c.holder_user_id, c.amount_cents, c.description, c.created_at,
       COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')::text AS customer_name
FROM charges c
JOIN users u ON u.id = c.holder_user_id
JOIN identities i ON i.id = u.identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE c.kind = 'product' AND c.on_account AND c.status = 'owed' AND c.invoice_id IS NULL
  AND c.created_at < sqlc.arg(before)
  AND (sqlc.narg(customer_user_id)::uuid IS NULL OR c.holder_user_id = sqlc.narg(customer_user_id)::uuid)
  AND (sqlc.narg(charge_ids)::uuid[] IS NULL OR c.id = ANY(sqlc.narg(charge_ids)::uuid[]))
ORDER BY lower(COALESCE(NULLIF(i.display_name, ''), ie.email, i.phone, '')), c.holder_user_id, c.created_at, c.id;

-- name: HolderDueTotals :one
-- What a person owes now: every owed line except an unbilled account purchase (that one is
-- billed later). The same rule as the balance of GET /charges/mine.
SELECT
  COALESCE(SUM(amount_cents), 0)::int AS due_cents,
  (count(DISTINCT invoice_id))::int AS open_invoice_count
FROM charges
WHERE holder_user_id = $1 AND status = 'owed' AND NOT (on_account AND invoice_id IS NULL);
