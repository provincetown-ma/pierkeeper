-- GL-code registry (tenant-scoped, RLS — run via WithTenantTx).

-- name: ListGLCodes :many
SELECT id, code, description, active, created_at FROM gl_codes ORDER BY code;

-- name: UpsertGLCode :one
-- Find-or-create: creating an existing code returns the existing row (reactivated,
-- description updated only when a non-empty one is supplied).
INSERT INTO gl_codes (tenant_id, code, description)
VALUES ($1, $2, $3)
ON CONFLICT (tenant_id, code) DO UPDATE SET
  description = CASE WHEN EXCLUDED.description <> '' THEN EXCLUDED.description ELSE gl_codes.description END,
  active = true
RETURNING id, code, description, active, created_at;

-- name: UpdateGLCode :one
UPDATE gl_codes SET
  code        = COALESCE(sqlc.narg(code), code),
  description = COALESCE(sqlc.narg(description), description),
  active      = COALESCE(sqlc.narg(active), active)
WHERE id = $1
RETURNING id, code, description, active, created_at;

-- name: GetGLCode :one
SELECT id, code, description, active, created_at FROM gl_codes WHERE id = $1;

-- Finance settings (tenant-scoped, RLS — one row per tenant, upsert like harbor_settings).

-- name: GetFinanceSettings :one
SELECT fs.convenience_fee_mode, fs.convenience_fee_percent_bp, fs.convenience_fee_fixed_cents,
       fs.convenience_fee_gl_code_id, g.code AS convenience_fee_gl_code
FROM finance_settings fs LEFT JOIN gl_codes g ON g.id = fs.convenience_fee_gl_code_id
WHERE fs.tenant_id = $1;

-- name: UpsertFinanceSettings :exec
INSERT INTO finance_settings (tenant_id, convenience_fee_mode, convenience_fee_percent_bp, convenience_fee_fixed_cents, convenience_fee_gl_code_id, updated_at)
VALUES ($1, $2, $3, $4, sqlc.narg(convenience_fee_gl_code_id), now())
ON CONFLICT (tenant_id) DO UPDATE SET
  convenience_fee_mode        = EXCLUDED.convenience_fee_mode,
  convenience_fee_percent_bp  = EXCLUDED.convenience_fee_percent_bp,
  convenience_fee_fixed_cents = EXCLUDED.convenience_fee_fixed_cents,
  convenience_fee_gl_code_id  = EXCLUDED.convenience_fee_gl_code_id,
  updated_at = now();
