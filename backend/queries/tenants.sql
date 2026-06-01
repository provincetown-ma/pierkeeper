-- name: GetTenantByHostname :one
SELECT t.id, t.slug, t.name, t.primary_color, t.logo_url
FROM tenant_domains d
JOIN tenants t ON t.id = d.tenant_id
WHERE d.hostname = $1;
