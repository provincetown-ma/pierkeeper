-- Platform-console queries: tenant (municipality) lifecycle and audit.
-- These tables are NOT tenant-scoped (no RLS), so they run on the plain pool via
-- store.Queries() — never inside WithTenantTx.

-- name: ListTenants :many
SELECT id, slug, name, primary_color, logo_url, created_at, town_geoid, tier, transaction_fee_cents, features, two_factor_employees, two_factor_customers FROM tenants ORDER BY created_at DESC;

-- name: GetTenantByID :one
SELECT id, slug, name, primary_color, logo_url, created_at, town_geoid, tier, transaction_fee_cents, features, two_factor_employees, two_factor_customers
FROM tenants WHERE id = $1;

-- name: CreateTenant :one
INSERT INTO tenants (slug, name, primary_color, logo_url, tier, transaction_fee_cents, features)
VALUES (
  $1,
  $2,
  $3,
  sqlc.narg('logo_url'),
  COALESCE(sqlc.narg('tier'), 'free'),
  COALESCE(sqlc.narg('transaction_fee_cents'), 100),
  COALESCE(sqlc.narg('features'), '{"chart":true,"townSheet":true,"messaging":true,"waitlists":true,"permits":true}'::jsonb)
)
RETURNING id, slug, name, primary_color, logo_url, created_at, town_geoid, tier, transaction_fee_cents, features, two_factor_employees, two_factor_customers;

-- name: UpdateTenant :one
UPDATE tenants SET
  name                  = COALESCE(sqlc.narg('name'), name),
  primary_color         = COALESCE(sqlc.narg('primary_color'), primary_color),
  logo_url              = COALESCE(sqlc.narg('logo_url'), logo_url),
  tier                  = COALESCE(sqlc.narg('tier'), tier),
  transaction_fee_cents = COALESCE(sqlc.narg('transaction_fee_cents'), transaction_fee_cents),
  features              = COALESCE(sqlc.narg('features'), features)
WHERE id = $1
RETURNING id, slug, name, primary_color, logo_url, created_at, town_geoid, tier, transaction_fee_cents, features, two_factor_employees, two_factor_customers;

-- name: InsertPlatformAudit :exec
INSERT INTO platform_audit_log (actor_admin_id, actor_email, action, tenant_id, detail)
VALUES (sqlc.narg('actor_admin_id'), $1, $2, sqlc.narg('tenant_id'), $3);
