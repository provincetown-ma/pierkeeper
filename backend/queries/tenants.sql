-- name: GetTenantByHostname :one
SELECT t.id, t.slug, t.name, t.primary_color, t.logo_url
FROM tenant_domains d
JOIN tenants t ON t.id = d.tenant_id
WHERE d.hostname = $1;

-- name: GetTenantBySlug :one
SELECT id, slug, name, primary_color, logo_url
FROM tenants WHERE slug = $1;

-- name: GetTenantPrimaryHost :one
SELECT hostname FROM tenant_domains
WHERE tenant_id = $1
ORDER BY is_primary DESC, created_at ASC
LIMIT 1;
