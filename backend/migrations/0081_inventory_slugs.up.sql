-- Inventory slugs: every inventory tree (a root node) gets a URL slug, like a permit type
-- ("Kayak racks" → kayak-racks). Only a root has a slug; a group or a unit keeps ''. A
-- non-empty slug is unique in a municipality. The backfill mirrors 0031: it derives each
-- root's slug from its name (at most 80 characters) and appends -2, -3, … on a collision.
ALTER TABLE inventory_nodes ADD COLUMN slug text NOT NULL DEFAULT '';
DO $$
DECLARE r record; base text; cand text; i int;
BEGIN
  FOR r IN SELECT id, tenant_id, name FROM inventory_nodes WHERE parent_id IS NULL
           ORDER BY tenant_id, created_at, id LOOP
    base := regexp_replace(regexp_replace(lower(trim(r.name)), '[^a-z0-9]+', '-', 'g'),
                           '(^-+|-+$)', '', 'g');
    IF base = '' THEN base := 'inventory'; END IF;
    cand := regexp_replace(left(base, 80), '-+$', ''); i := 1;
    WHILE EXISTS (SELECT 1 FROM inventory_nodes n
                  WHERE n.tenant_id = r.tenant_id AND n.slug = cand AND n.id <> r.id) LOOP
      i := i + 1;
      -- Keep the slug at 80 characters or fewer, the suffix included.
      cand := regexp_replace(left(base, 80 - length(i::text) - 1), '-+$', '') || '-' || i::text;
    END LOOP;
    UPDATE inventory_nodes SET slug = cand WHERE id = r.id;
  END LOOP;
END $$;
CREATE UNIQUE INDEX inventory_nodes_tenant_slug_key ON inventory_nodes (tenant_id, slug) WHERE slug <> '';
