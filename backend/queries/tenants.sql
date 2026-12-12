-- name: GetTenantBySlug :one
SELECT id, slug, name, primary_color, logo_url, tier, transaction_fee_cents, features
FROM tenants WHERE slug = $1;

-- name: GetTenantBySlugOrAlias :one
SELECT t.id, t.slug, t.name, t.primary_color,
  al.sha256 AS logo_sha256,
  t.tier, t.transaction_fee_cents, t.features
FROM tenants t
LEFT JOIN authority_logos al ON al.town_geoid = t.town_geoid AND al.state = 'approved'
WHERE t.slug = $1
UNION ALL
SELECT t.id, t.slug, t.name, t.primary_color,
  al.sha256 AS logo_sha256,
  t.tier, t.transaction_fee_cents, t.features
FROM tenant_slug_aliases a
JOIN tenants t ON t.id = a.tenant_id
LEFT JOIN authority_logos al ON al.town_geoid = t.town_geoid AND al.state = 'approved'
WHERE a.slug = $1
LIMIT 1;

-- name: SlugAliasExists :one
SELECT EXISTS(SELECT 1 FROM tenant_slug_aliases WHERE slug = $1) AS exists;

-- name: ListSearchableTenants :many
SELECT m.id, m.slug, m.name, t.state
FROM tenants m
LEFT JOIN towns t ON t.geoid = m.town_geoid
ORDER BY m.name, m.slug;

-- name: GetApprovedLogoShaByTenantID :one
SELECT al.sha256
FROM tenants t
JOIN authority_logos al ON al.town_geoid = t.town_geoid AND al.state = 'approved'
WHERE t.id = $1
LIMIT 1;
