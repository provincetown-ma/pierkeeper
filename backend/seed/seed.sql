-- Dev seed. Run as the superuser/owner (DATABASE_URL), e.g. `make seed`.
INSERT INTO tenants (slug, name, primary_color) VALUES
  ('ptown', 'Provincetown Harbor', '#0ea5e9'),
  ('gloucester', 'Gloucester Harbor', '#16a34a')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO tenant_domains (tenant_id, hostname, is_primary)
SELECT id, 'provincetown.localhost', true FROM tenants WHERE slug='ptown'
ON CONFLICT (hostname) DO NOTHING;

INSERT INTO tenant_domains (tenant_id, hostname, is_primary)
SELECT id, 'gloucester.localhost', true FROM tenants WHERE slug='gloucester'
ON CONFLICT (hostname) DO NOTHING;

-- Built-in Mooring permit type per tenant (idempotent). New tenants created via the
-- platform console get this automatically; this covers the directly-seeded demo tenants
-- so the mooring apply flow (permit_applications.permit_type_id NOT NULL) works in dev.
INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code, active, billing_period, spatial_mode)
SELECT t.id, 'Mooring permit', 'mooring-permit', '', 0, '4000-MOORING', true, 'seasonal', 'mooring'
FROM tenants t
WHERE NOT EXISTS (SELECT 1 FROM permit_types p WHERE p.tenant_id=t.id AND p.spatial_mode='mooring');

-- ---------------------------------------------------------------------------
-- Demo harbor geometry (idempotent: only seeds when a tenant has no boundary).
-- Runs as superuser, so RLS is bypassed and we can write any tenant's rows.
-- ---------------------------------------------------------------------------

-- Provincetown (~ -70.182, 42.049)
INSERT INTO harbor_settings (tenant_id, default_reserved_radius_m, ownership_visibility, center_lng, center_lat, default_zoom)
SELECT id, 15, 'occupancy_only', -70.182, 42.049, 14 FROM tenants WHERE slug='ptown'
ON CONFLICT (tenant_id) DO NOTHING;

INSERT INTO harbors (tenant_id, name, geom)
SELECT t.id, 'Main Harbor', ST_Multi(ST_GeomFromText('POLYGON((-70.192 42.040,-70.172 42.040,-70.172 42.058,-70.192 42.058,-70.192 42.040))',4326))
FROM tenants t WHERE t.slug='ptown'
  AND NOT EXISTS (SELECT 1 FROM harbors h WHERE h.tenant_id=t.id);

INSERT INTO restricted_areas (tenant_id, name, geom)
SELECT t.id, 'Navigation channel', ST_GeomFromText('POLYGON((-70.186 42.050,-70.183 42.050,-70.183 42.053,-70.186 42.053,-70.186 42.050))',4326)
FROM tenants t WHERE t.slug='ptown'
  AND NOT EXISTS (SELECT 1 FROM restricted_areas r WHERE r.tenant_id=t.id);

INSERT INTO mooring_fields (tenant_id, name, geom)
SELECT t.id, 'Seasonal transient zone', ST_GeomFromText('POLYGON((-70.179 42.052,-70.176 42.052,-70.176 42.055,-70.179 42.055,-70.179 42.052))',4326)
FROM tenants t WHERE t.slug='ptown'
  AND NOT EXISTS (SELECT 1 FROM mooring_fields c WHERE c.tenant_id=t.id);

INSERT INTO moorings (tenant_id, geom, status, owner_user_id, label)
SELECT t.id, ST_GeomFromText('POINT(-70.1805 42.0485)',4326), 'assigned',
       (SELECT id FROM users u WHERE u.tenant_id=t.id ORDER BY u.created_at LIMIT 1), 'PT-1'
FROM tenants t WHERE t.slug='ptown'
  AND NOT EXISTS (SELECT 1 FROM moorings m WHERE m.tenant_id=t.id);
INSERT INTO moorings (tenant_id, geom, status, label)
SELECT t.id, ST_GeomFromText('POINT(-70.1782 42.0500)',4326), 'available', 'PT-2'
FROM tenants t WHERE t.slug='ptown'
  AND (SELECT count(*) FROM moorings m WHERE m.tenant_id=t.id) < 2;
INSERT INTO moorings (tenant_id, geom, status, label)
SELECT t.id, ST_GeomFromText('POINT(-70.1840 42.0470)',4326), 'available', 'PT-3'
FROM tenants t WHERE t.slug='ptown'
  AND (SELECT count(*) FROM moorings m WHERE m.tenant_id=t.id) < 3;

-- Gloucester (~ -70.667, 42.607)
INSERT INTO harbor_settings (tenant_id, default_reserved_radius_m, ownership_visibility, center_lng, center_lat, default_zoom)
SELECT id, 15, 'occupancy_only', -70.667, 42.607, 14 FROM tenants WHERE slug='gloucester'
ON CONFLICT (tenant_id) DO NOTHING;

INSERT INTO harbors (tenant_id, name, geom)
SELECT t.id, 'Main Harbor', ST_Multi(ST_GeomFromText('POLYGON((-70.677 42.598,-70.657 42.598,-70.657 42.616,-70.677 42.616,-70.677 42.598))',4326))
FROM tenants t WHERE t.slug='gloucester'
  AND NOT EXISTS (SELECT 1 FROM harbors h WHERE h.tenant_id=t.id);

INSERT INTO restricted_areas (tenant_id, name, geom)
SELECT t.id, 'Ferry approach', ST_GeomFromText('POLYGON((-70.670 42.606,-70.667 42.606,-70.667 42.609,-70.670 42.609,-70.670 42.606))',4326)
FROM tenants t WHERE t.slug='gloucester'
  AND NOT EXISTS (SELECT 1 FROM restricted_areas r WHERE r.tenant_id=t.id);

INSERT INTO mooring_fields (tenant_id, name, geom)
SELECT t.id, 'Inner harbor transient', ST_GeomFromText('POLYGON((-70.664 42.608,-70.661 42.608,-70.661 42.611,-70.664 42.611,-70.664 42.608))',4326)
FROM tenants t WHERE t.slug='gloucester'
  AND NOT EXISTS (SELECT 1 FROM mooring_fields c WHERE c.tenant_id=t.id);

INSERT INTO moorings (tenant_id, geom, status, owner_user_id, label)
SELECT t.id, ST_GeomFromText('POINT(-70.6650 42.6050)',4326), 'assigned',
       (SELECT id FROM users u WHERE u.tenant_id=t.id ORDER BY u.created_at LIMIT 1), 'GL-1'
FROM tenants t WHERE t.slug='gloucester'
  AND NOT EXISTS (SELECT 1 FROM moorings m WHERE m.tenant_id=t.id);
INSERT INTO moorings (tenant_id, geom, status, label)
SELECT t.id, ST_GeomFromText('POINT(-70.6620 42.6070)',4326), 'available', 'GL-2'
FROM tenants t WHERE t.slug='gloucester'
  AND (SELECT count(*) FROM moorings m WHERE m.tenant_id=t.id) < 2;
