-- name: GetTenantBySlug :one
SELECT id, slug, name, primary_color, logo_url
FROM tenants WHERE slug = $1;
