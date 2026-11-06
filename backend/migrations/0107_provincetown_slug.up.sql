-- 0107_provincetown_slug.up.sql
-- A town's slug is its address (/provincetown). Staging and older local databases named
-- Provincetown "ptown"; production already uses "provincetown". Rename only when the
-- target slug is free, so this changes nothing in production.
UPDATE tenants SET slug = 'provincetown'
WHERE slug = 'ptown'
  AND NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'provincetown');
