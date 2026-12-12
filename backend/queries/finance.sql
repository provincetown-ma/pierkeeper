-- GL-code registry (tenant-scoped, RLS — run via WithTenantTx).

-- name: ListGLCodes :many
SELECT id, code, description, active, created_at FROM gl_codes WHERE removed_at IS NULL ORDER BY code;

-- name: ListAllGLCodes :many
-- Includes archived entries so accounting reports keep descriptions for historical charges.
SELECT id, code, description, active, created_at FROM gl_codes ORDER BY code;

-- name: ListArchivedGLCodes :many
SELECT id, code, description, active, created_at, removed_at
FROM gl_codes WHERE removed_at IS NOT NULL ORDER BY removed_at DESC, code;

-- name: UpsertGLCode :one
-- Find-or-create: creating an existing active code returns the existing row (reactivated,
-- description updated only when a non-empty one is supplied).
INSERT INTO gl_codes (tenant_id, code, description)
VALUES ($1, $2, $3)
ON CONFLICT (tenant_id, code) WHERE removed_at IS NULL DO UPDATE SET
  description = CASE WHEN EXCLUDED.description <> '' THEN EXCLUDED.description ELSE gl_codes.description END,
  active = true
RETURNING id, code, description, active, created_at;

-- name: UpdateGLCode :one
UPDATE gl_codes SET
  code        = COALESCE(sqlc.narg(code), code),
  description = COALESCE(sqlc.narg(description), description),
  active      = COALESCE(sqlc.narg(active), active)
WHERE id = $1 AND removed_at IS NULL
RETURNING id, code, description, active, created_at;

-- name: GetGLCode :one
SELECT id, code, description, active, created_at FROM gl_codes WHERE id = $1 AND removed_at IS NULL;

-- name: GetGLCodeForDelete :one
-- Locks the entry so a concurrent edit cannot change its code while we decide.
SELECT id, code FROM gl_codes WHERE id = $1 AND removed_at IS NULL FOR UPDATE;

-- name: GetGLCodeForRestore :one
SELECT id, code, description, active, created_at, removed_at FROM gl_codes WHERE id = $1 AND removed_at IS NOT NULL FOR UPDATE;

-- name: RestoreGLCode :one
UPDATE gl_codes SET
  removed_at = NULL,
  code       = COALESCE(sqlc.narg(code), code)
WHERE id = $1 AND removed_at IS NOT NULL
RETURNING id, code, description, active, created_at;

-- name: GLCodeUsage :one
-- What uses a registry entry: permit types and the fee setting point at it by id; a charge
-- keeps the code TEXT it was billed under, so past charges match by code.
SELECT
  (SELECT count(*) FROM permit_types p WHERE p.gl_code_id = sqlc.arg(id)::uuid AND p.removed_at IS NULL)::int AS permit_types,
  (SELECT count(*) FROM finance_settings f WHERE f.convenience_fee_gl_code_id = sqlc.arg(id)::uuid)::int AS fee_settings,
  (SELECT count(*) FROM products pr WHERE pr.gl_code_id = sqlc.arg(id)::uuid AND pr.removed_at IS NULL)::int AS products,
  (SELECT count(*) FROM charges c WHERE c.gl_code = sqlc.arg(code)::text)::int AS charges;

-- name: DeleteGLCode :execrows
UPDATE gl_codes SET removed_at = now() WHERE id = $1 AND removed_at IS NULL;

-- Finance settings (tenant-scoped, RLS — one row per tenant, upsert like harbor_settings).

-- name: GetFinanceSettings :one
SELECT fs.convenience_fee_mode, fs.convenience_fee_percent_bp, fs.convenience_fee_fixed_cents,
       fs.convenience_fee_gl_code_id, g.code AS convenience_fee_gl_code,
       fs.ach_fee_percent_bp, fs.ach_fee_fixed_cents, fs.ach_fee_cap_cents, fs.contribution_cap_cents
FROM finance_settings fs LEFT JOIN gl_codes g ON g.id = fs.convenience_fee_gl_code_id
WHERE fs.tenant_id = $1;

-- name: UpsertFinanceSettings :exec
INSERT INTO finance_settings (tenant_id, convenience_fee_mode, convenience_fee_percent_bp, convenience_fee_fixed_cents, convenience_fee_gl_code_id,
  ach_fee_percent_bp, ach_fee_fixed_cents, ach_fee_cap_cents, contribution_cap_cents, updated_at)
VALUES ($1, $2, $3, $4, sqlc.narg(convenience_fee_gl_code_id),
  sqlc.arg(ach_fee_percent_bp), sqlc.arg(ach_fee_fixed_cents), sqlc.arg(ach_fee_cap_cents), sqlc.narg(contribution_cap_cents), now())
ON CONFLICT (tenant_id) DO UPDATE SET
  convenience_fee_mode        = EXCLUDED.convenience_fee_mode,
  convenience_fee_percent_bp  = EXCLUDED.convenience_fee_percent_bp,
  convenience_fee_fixed_cents = EXCLUDED.convenience_fee_fixed_cents,
  convenience_fee_gl_code_id  = EXCLUDED.convenience_fee_gl_code_id,
  ach_fee_percent_bp          = EXCLUDED.ach_fee_percent_bp,
  ach_fee_fixed_cents         = EXCLUDED.ach_fee_fixed_cents,
  ach_fee_cap_cents           = EXCLUDED.ach_fee_cap_cents,
  contribution_cap_cents      = EXCLUDED.contribution_cap_cents,
  updated_at = now();

-- name: PermitTypeUsesOfGLCode :many
-- Every permit type that uses a registry entry, with what still depends on it: active
-- permits (a renewal charges this code) and open applications (a grant charges it). The
-- open statuses are every status that can still lead to a grant.
SELECT pt.name, pt.active,
  (SELECT count(*) FROM permits p WHERE p.permit_type_id = pt.id AND p.status = 'active')::int AS active_permits,
  (SELECT count(*) FROM permit_applications a WHERE a.permit_type_id = pt.id
     AND a.status IN ('submitted','under_review','awaiting_applicant','approved','proposed','waitlisted','offered'))::int AS open_applications
FROM permit_types pt
WHERE pt.gl_code_id = $1 AND pt.removed_at IS NULL
ORDER BY pt.name;

-- name: GetGLCodeForShare :one
-- Reads an entry that a write is about to charge or point at. FOR SHARE waits for a
-- concurrent deactivation (which locks the entry FOR UPDATE), so the write sees the result.
SELECT id, code, description, active, created_at FROM gl_codes WHERE id = $1 AND removed_at IS NULL FOR SHARE;

-- name: ActiveProductsUsingGLCode :many
-- The active products that book to a registry entry: a sale charges this code, so the entry
-- cannot be deactivated while one of them is on sale.
SELECT name FROM products WHERE gl_code_id = $1 AND active AND removed_at IS NULL ORDER BY lower(name);
