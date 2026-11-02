-- One line per schema fact in public, sorted. Leaves out objects that belong to an extension
-- (PostGIS) and the migration bookkeeping tables. Column order is not compared.
WITH ext AS (
  SELECT objid FROM pg_depend WHERE deptype = 'e'
), rels AS (
  SELECT c.oid, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S')
    AND c.oid NOT IN (SELECT objid FROM ext)
    AND c.relname NOT IN ('schema_migrations','schema_migration_ledger')
)
SELECT line FROM (
  SELECT 'extension ' || extname AS line FROM pg_extension WHERE extname <> 'plpgsql'
  UNION ALL
  SELECT CASE relkind WHEN 'S' THEN 'sequence ' WHEN 'v' THEN 'view ' WHEN 'm' THEN 'materialized view ' ELSE 'table ' END || relname
       || CASE WHEN relkind IN ('r','p') THEN ' rls=' || relrowsecurity || ' forced=' || relforcerowsecurity ELSE '' END
  FROM rels
  UNION ALL
  SELECT 'view ' || r.relname || ' as ' || pg_get_viewdef(r.oid, true) FROM rels r WHERE r.relkind IN ('v','m')
  UNION ALL
  SELECT 'table ' || r.relname || ' column ' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
       || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
       || COALESCE(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
       || CASE WHEN a.attgenerated = 's' THEN ' generated' ELSE '' END
  FROM rels r JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE r.relkind IN ('r','p')
  UNION ALL
  SELECT 'table ' || r.relname || ' constraint ' || con.conname || ' ' || pg_get_constraintdef(con.oid, true)
  FROM rels r JOIN pg_constraint con ON con.conrelid = r.oid
  WHERE con.contype IN ('p','u','f','c','x')
  UNION ALL
  SELECT 'table ' || r.relname || ' index ' || i.relname || ' ' || pg_get_indexdef(i.oid)
  FROM rels r JOIN pg_index x ON x.indrelid = r.oid JOIN pg_class i ON i.oid = x.indexrelid
  WHERE NOT EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conindid = i.oid AND con.contype IN ('p','u','x'))
  UNION ALL
  SELECT 'table ' || p.tablename || ' policy ' || p.policyname || ' ' || p.cmd || ' ' || p.permissive
       || ' roles=' || array_to_string(ARRAY(SELECT unnest(p.roles) ORDER BY 1), ',')
       || COALESCE(' using=' || p.qual, '') || COALESCE(' check=' || p.with_check, '')
  FROM pg_policies p WHERE p.schemaname = 'public'
  UNION ALL
  SELECT 'table ' || r.relname || ' trigger ' || t.tgname || ' ' || pg_get_triggerdef(t.oid, true)
  FROM rels r JOIN pg_trigger t ON t.tgrelid = r.oid WHERE NOT t.tgisinternal
  UNION ALL
  SELECT 'grant harbor_app ' || r.relname || ' ' || string_agg(g.privilege_type, ',' ORDER BY g.privilege_type)
  FROM rels r JOIN information_schema.role_table_grants g ON g.table_schema = 'public' AND g.table_name = r.relname AND g.grantee = 'harbor_app'
  GROUP BY r.relname
  UNION ALL
  SELECT 'function ' || p.oid::regprocedure::text || ' md5=' || md5(pg_get_functiondef(p.oid))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.oid NOT IN (SELECT objid FROM ext) AND p.prokind IN ('f','p')
  UNION ALL
  SELECT 'type ' || t.typname || ' enum ' || string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)
  FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace JOIN pg_enum e ON e.enumtypid = t.oid
  WHERE n.nspname = 'public' AND t.oid NOT IN (SELECT objid FROM ext)
  GROUP BY t.typname
) facts ORDER BY line;
