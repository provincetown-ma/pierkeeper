-- Products and counter sales (tenant-scoped, RLS — run via WithTenantTx).

-- name: ListProducts :many
-- The catalog, with its GL code and how many lines sold it (a sold product cannot be deleted).
SELECT p.id, p.name, p.unit, p.price_cents, p.gl_code_id, g.code AS gl_code, g.active AS gl_active,
       p.active, p.position, p.created_at, p.updated_at,
       (SELECT count(*) FROM charges c WHERE c.product_id = p.id)::int AS sale_count
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
ORDER BY p.position, lower(p.name);

-- name: GetProduct :one
SELECT p.id, p.name, p.unit, p.price_cents, p.gl_code_id, g.code AS gl_code, g.active AS gl_active,
       p.active, p.position, p.created_at, p.updated_at,
       (SELECT count(*) FROM charges c WHERE c.product_id = p.id)::int AS sale_count
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
WHERE p.id = $1;

-- name: GetProductGLState :one
-- A product and its GL code, read FOR SHARE (the locking contract): a concurrent deactivation
-- of the code waits for this write, or this write sees the code inactive.
SELECT p.id, p.name, p.unit, p.price_cents, p.active, g.code AS gl_code, g.active AS gl_active
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
WHERE p.id = $1
FOR SHARE OF p, g;

-- name: NextProductPosition :one
SELECT (COALESCE(MAX(position), -1) + 1)::int AS position FROM products;

-- name: CreateProduct :one
INSERT INTO products (tenant_id, name, unit, price_cents, gl_code_id, active, position)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id;

-- name: UpdateProduct :one
UPDATE products SET
  name        = COALESCE(sqlc.narg(name), name),
  unit        = COALESCE(sqlc.narg(unit), unit),
  price_cents = COALESCE(sqlc.narg(price_cents), price_cents),
  gl_code_id  = COALESCE(sqlc.narg(gl_code_id), gl_code_id),
  active      = COALESCE(sqlc.narg(active), active),
  position    = COALESCE(sqlc.narg(position), position),
  updated_at  = now()
WHERE id = sqlc.arg(id)
RETURNING id;

-- name: LockProduct :one
SELECT id, name FROM products WHERE id = $1 FOR UPDATE;

-- name: CountChargesForProduct :one
SELECT count(*)::int FROM charges WHERE product_id = $1;

-- name: DeleteProduct :execrows
DELETE FROM products WHERE id = $1;

-- name: LockMemberAccount :one
-- The customer's membership, locked: two sales on account for one customer run one after the
-- other, so both see the account total the other wrote.
SELECT u.id, u.email, u.role, u.status, u.account_allowed, u.account_limit_cents,
       COALESCE(NULLIF(i.display_name, ''), u.email)::text AS name
FROM users u JOIN identities i ON i.id = u.identity_id
WHERE u.id = $1
FOR UPDATE OF u;

-- name: GetMemberAccount :one
SELECT u.id, u.email, u.account_allowed, u.account_limit_cents,
       COALESCE(NULLIF(i.display_name, ''), u.email)::text AS name
FROM users u JOIN identities i ON i.id = u.identity_id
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
INSERT INTO sales (id, tenant_id, holder_user_id, sold_by_user_id, settlement, method, reference, total_cents)
VALUES (sqlc.arg(id), sqlc.arg(tenant_id), sqlc.arg(holder_user_id), sqlc.narg(sold_by_user_id), sqlc.arg(settlement),
        sqlc.narg(method), sqlc.arg(reference), sqlc.arg(total_cents));

-- name: SetSaleInvoice :exec
UPDATE sales SET invoice_id = $2 WHERE id = $1;

-- name: CreateProductCharge :one
INSERT INTO charges (tenant_id, holder_user_id, kind, description, amount_cents, gl_code,
                     product_id, quantity, unit_price_cents, sale_id, on_account, sold_by_user_id)
VALUES (sqlc.arg(tenant_id), sqlc.arg(holder_user_id), 'product', sqlc.arg(description), sqlc.arg(amount_cents), sqlc.arg(gl_code),
        sqlc.arg(product_id), sqlc.arg(quantity), sqlc.arg(unit_price_cents), sqlc.arg(sale_id), sqlc.arg(on_account), sqlc.narg(sold_by_user_id))
RETURNING id;

-- name: ListUnbilledAccountLinesThrough :many
-- Every unbilled account purchase made before the cut-off, locked: a second run at the same
-- time waits, then finds these lines on an invoice and skips them.
SELECT c.id, c.holder_user_id, c.amount_cents
FROM charges c
WHERE c.kind = 'product' AND c.on_account AND c.status = 'owed' AND c.invoice_id IS NULL
  AND c.created_at < sqlc.arg(before)
ORDER BY c.holder_user_id, c.created_at, c.id
FOR UPDATE;

-- name: GetChargeKind :one
SELECT id, kind, invoice_id, holder_user_id, amount_cents, description, status, on_account FROM charges WHERE id = $1;

-- name: ListUnbilledAccountLinesThroughForRead :many
-- The dry run of a billing run: the same lines, read without a lock.
SELECT c.id, c.holder_user_id, c.amount_cents
FROM charges c
WHERE c.kind = 'product' AND c.on_account AND c.status = 'owed' AND c.invoice_id IS NULL
  AND c.created_at < sqlc.arg(before)
ORDER BY c.holder_user_id, c.created_at, c.id;

-- name: HolderDueTotals :one
-- What a person owes now: every owed line except an unbilled account purchase (that one is
-- billed later). The same rule as the balance of GET /charges/mine.
SELECT
  COALESCE(SUM(amount_cents), 0)::int AS due_cents,
  (count(DISTINCT invoice_id))::int AS open_invoice_count
FROM charges
WHERE holder_user_id = $1 AND status = 'owed' AND NOT (on_account AND invoice_id IS NULL);
