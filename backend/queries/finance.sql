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
