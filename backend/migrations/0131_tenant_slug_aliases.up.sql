-- Store prior municipality slugs as permanent aliases and rename linked municipalities
-- to their Census town suggested_slug. Platform table (no RLS); 0005 grants harbor_app access.
CREATE TABLE tenant_slug_aliases (
  slug       text PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(slug) <= 80),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_tenant_slug_aliases_tenant_id ON tenant_slug_aliases (tenant_id);

-- Record each prior slug before the rename when the target slug is free.
INSERT INTO tenant_slug_aliases (slug, tenant_id)
SELECT t.slug, t.id
FROM tenants t
JOIN towns tw ON tw.geoid = t.town_geoid
WHERE t.slug <> tw.suggested_slug
  AND NOT EXISTS (SELECT 1 FROM tenants o WHERE o.slug = tw.suggested_slug)
ON CONFLICT (slug) DO NOTHING;

-- Rename linked municipalities whose target suggested_slug is free.
UPDATE tenants t
SET slug = tw.suggested_slug
FROM towns tw
WHERE t.town_geoid = tw.geoid
  AND t.slug <> tw.suggested_slug
  AND EXISTS (SELECT 1 FROM tenant_slug_aliases a WHERE a.tenant_id = t.id AND a.slug = t.slug)
  AND NOT EXISTS (SELECT 1 FROM tenants o WHERE o.slug = tw.suggested_slug);

-- Rewrite saved admin menu entries ("inventory:<old-slug>:<root>") to the new slug.
UPDATE identities i
SET admin_navigation_order = ARRAY(
  SELECT COALESCE(
    (
      SELECT 'inventory:' || t.slug || ':' || substr(u.e, char_length('inventory:' || a.slug || ':') + 1)
      FROM tenant_slug_aliases a
      JOIN tenants t ON t.id = a.tenant_id
      WHERE a.slug <> t.slug
        AND u.e LIKE 'inventory:' || a.slug || ':%'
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
  JOIN tenant_slug_aliases a ON e LIKE 'inventory:' || a.slug || ':%'
  JOIN tenants t ON t.id = a.tenant_id AND a.slug <> t.slug
);
