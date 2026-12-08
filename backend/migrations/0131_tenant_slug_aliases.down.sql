-- Reverse saved admin menu entries for municipalities whose alias is free in tenants.
WITH restore AS (
  SELECT DISTINCT ON (a.tenant_id) a.tenant_id, a.slug AS old_slug, t.slug AS new_slug
  FROM tenant_slug_aliases a
  JOIN tenants t ON t.id = a.tenant_id
  WHERE a.slug <> t.slug
    AND NOT EXISTS (SELECT 1 FROM tenants o WHERE o.slug = a.slug)
  ORDER BY a.tenant_id, a.created_at, a.slug
)
UPDATE identities i
SET admin_navigation_order = ARRAY(
  SELECT COALESCE(
    (
      SELECT 'inventory:' || r.old_slug || ':' || substr(u.e, char_length('inventory:' || r.new_slug || ':') + 1)
      FROM restore r
      WHERE u.e LIKE 'inventory:' || r.new_slug || ':%'
      LIMIT 1
    ),
    u.e
  )
  FROM unnest(i.admin_navigation_order) WITH ORDINALITY AS u(e, n)
  ORDER BY u.n
)
WHERE EXISTS (
  SELECT 1
  FROM unnest(i.admin_navigation_order) AS e
  JOIN restore r ON e LIKE 'inventory:' || r.new_slug || ':%'
);

-- Restore prior municipality slugs when the alias is free in tenants.
UPDATE tenants t
SET slug = r.old_slug
FROM (
  SELECT DISTINCT ON (a.tenant_id) a.tenant_id, a.slug AS old_slug
  FROM tenant_slug_aliases a
  JOIN tenants t2 ON t2.id = a.tenant_id
  WHERE a.slug <> t2.slug
    AND NOT EXISTS (SELECT 1 FROM tenants o WHERE o.slug = a.slug)
  ORDER BY a.tenant_id, a.created_at, a.slug
) r
WHERE t.id = r.tenant_id;

DROP TABLE IF EXISTS tenant_slug_aliases;
