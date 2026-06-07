ALTER TABLE permit_types ADD COLUMN slug text NOT NULL DEFAULT '';
DO $$
DECLARE r record; base text; cand text; i int;
BEGIN
  FOR r IN SELECT id, tenant_id, name FROM permit_types ORDER BY tenant_id, created_at, id LOOP
    base := regexp_replace(regexp_replace(lower(trim(r.name)), '[^a-z0-9]+', '-', 'g'),
                           '(^-+|-+$)', '', 'g');
    IF base = '' THEN base := 'permit'; END IF;
    cand := base; i := 1;
    WHILE EXISTS (SELECT 1 FROM permit_types p
                  WHERE p.tenant_id = r.tenant_id AND p.slug = cand AND p.id <> r.id) LOOP
      i := i + 1; cand := base || '-' || i::text;
    END LOOP;
    UPDATE permit_types SET slug = cand WHERE id = r.id;
  END LOOP;
END $$;
ALTER TABLE permit_types ALTER COLUMN slug DROP DEFAULT;
ALTER TABLE permit_types ADD CONSTRAINT permit_types_tenant_slug_key UNIQUE (tenant_id, slug);
