-- 0107_provincetown_slug.up.sql
-- A town's slug is its address (/provincetown). Staging and older local databases named
-- Provincetown "ptown"; production already uses "provincetown". Rename only when the
-- target slug is free, so this changes nothing in production.
UPDATE tenants SET slug = 'provincetown'
WHERE slug = 'ptown'
  AND NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'provincetown');

-- Saved admin menus name a town's inventory trees by slug ("inventory:<slug>:<root>").
-- Rewrite them only when the rename took effect. Keep the order of the entries.
UPDATE identities SET admin_navigation_order = ARRAY(
  SELECT regexp_replace(e, '^inventory:ptown:', 'inventory:provincetown:')
  FROM unnest(admin_navigation_order) WITH ORDINALITY AS u(e, n)
  ORDER BY n)
WHERE EXISTS (SELECT 1 FROM unnest(admin_navigation_order) e WHERE e LIKE 'inventory:ptown:%')
  AND EXISTS (SELECT 1 FROM tenants WHERE slug = 'provincetown')
  AND NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'ptown');
