-- Platform-console queries: tenant (municipality) lifecycle, domains, and audit.
-- These tables are NOT tenant-scoped (no RLS), so they run on the plain pool via
-- store.Queries() — never inside WithTenantTx.

-- name: ListTenants :many
SELECT t.id, t.slug, t.name, t.primary_color, t.logo_url, t.created_at,
       COALESCE(
         array_agg(d.hostname ORDER BY d.is_primary DESC, d.created_at)
           FILTER (WHERE d.hostname IS NOT NULL),
         '{}'
       )::text[] AS domains
FROM tenants t
LEFT JOIN tenant_domains d ON d.tenant_id = t.id
GROUP BY t.id
ORDER BY t.created_at DESC;

-- name: GetTenantByID :one
SELECT id, slug, name, primary_color, logo_url, created_at
FROM tenants WHERE id = $1;

-- name: CreateTenant :one
INSERT INTO tenants (slug, name, primary_color, logo_url)
VALUES ($1, $2, $3, sqlc.narg('logo_url'))
RETURNING id, slug, name, primary_color, logo_url, created_at;

-- name: UpdateTenant :one
UPDATE tenants SET
  name          = COALESCE(sqlc.narg('name'), name),
  primary_color = COALESCE(sqlc.narg('primary_color'), primary_color),
  logo_url      = COALESCE(sqlc.narg('logo_url'), logo_url)
WHERE id = $1
RETURNING id, slug, name, primary_color, logo_url, created_at;

-- name: ListTenantDomains :many
SELECT id, tenant_id, hostname, is_primary, created_at
FROM tenant_domains WHERE tenant_id = $1
ORDER BY is_primary DESC, created_at;

-- name: AddTenantDomain :one
INSERT INTO tenant_domains (tenant_id, hostname, is_primary)
VALUES ($1, $2, $3)
RETURNING id, tenant_id, hostname, is_primary, created_at;

-- name: DeleteTenantDomain :execrows
DELETE FROM tenant_domains WHERE id = $1 AND tenant_id = $2;

-- name: ClearPrimaryDomains :exec
UPDATE tenant_domains SET is_primary = false WHERE tenant_id = $1;

-- name: SetPrimaryDomain :execrows
UPDATE tenant_domains SET is_primary = true WHERE id = $1 AND tenant_id = $2;

-- name: InsertPlatformAudit :exec
INSERT INTO platform_audit_log (actor_admin_id, actor_email, action, tenant_id, detail)
VALUES (sqlc.narg('actor_admin_id'), $1, $2, sqlc.narg('tenant_id'), $3);
