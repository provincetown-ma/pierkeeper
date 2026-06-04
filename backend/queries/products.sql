-- Product/service catalog (tenant-scoped; run inside WithTenantTx so RLS applies).

-- name: ListProducts :many
SELECT id, name, description, price_cents, gl_code, active, created_at
FROM products ORDER BY created_at;

-- name: CreateProduct :one
INSERT INTO products (tenant_id, name, description, price_cents, gl_code, active)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING id, name, description, price_cents, gl_code, active, created_at;

-- name: UpdateProduct :exec
UPDATE products SET
  name        = COALESCE(sqlc.narg(name), name),
  description = COALESCE(sqlc.narg(description), description),
  price_cents = COALESCE(sqlc.narg(price_cents), price_cents),
  gl_code     = COALESCE(sqlc.narg(gl_code), gl_code),
  active      = COALESCE(sqlc.narg(active), active)
WHERE id = $1;

-- name: DeleteProduct :exec
DELETE FROM products WHERE id = $1;
