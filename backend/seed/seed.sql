-- Dev seed. Run as the superuser/owner (DATABASE_URL), e.g. `make seed`.
INSERT INTO tenants (slug, name, primary_color) VALUES
  ('provincetown', 'Provincetown Harbor', '#0ea5e9'),
  ('gloucester', 'Gloucester Harbor', '#16a34a')
ON CONFLICT (slug) DO NOTHING;

-- Link the demo municipalities to their Census towns (internal/towns). /migrate imports the
-- towns before the preview seed. A database without the towns (for example `make seed` on a
-- database where /migrate never ran) keeps the link empty: the foreign key needs the town.
UPDATE tenants t SET town_geoid = v.geoid
FROM (VALUES ('provincetown', '2500155500'), ('gloucester', '2500926150')) AS v (slug, geoid)
WHERE t.slug = v.slug
  AND t.town_geoid IS NULL
  AND EXISTS (SELECT 1 FROM towns WHERE towns.geoid = v.geoid);

-- Built-in Mooring permit type per tenant (idempotent). New tenants created via the
-- platform console get this automatically; this covers the directly-seeded demo tenants
-- so the mooring apply flow (permit_applications.permit_type_id NOT NULL) works in dev.
-- The GL code is a registry entry first (migration 0061), referenced by id.
INSERT INTO gl_codes (tenant_id, code, description)
SELECT t.id, '4000-MOORING', 'Mooring fees' FROM tenants t
ON CONFLICT (tenant_id, code) DO NOTHING;

-- requires_vessel: a mooring application collects vessel name/type/LOA. Migration 0066
-- backfills existing rows, but this seed runs afterwards, so it sets the flag itself.
INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code_id, active, billing_period, spatial_mode, requires_vessel)
SELECT t.id, 'Mooring permit', 'mooring-permit', '', 0, g.id, true, 'seasonal', 'mooring', true
FROM tenants t
JOIN gl_codes g ON g.tenant_id = t.id AND g.code = '4000-MOORING'
WHERE NOT EXISTS (SELECT 1 FROM permit_types p WHERE p.tenant_id=t.id AND p.spatial_mode='mooring');

-- ---------------------------------------------------------------------------
-- Built-in vessel types + their field schemas per tenant (idempotent). Mirrors
-- internal/vessels SeedDefaults / catalog.go (same slugs/keys/show/requirement/
-- insurance settings); the app SeedDefaults path covers console-created tenants,
-- this covers the directly-seeded demo tenants. Runs as superuser (RLS bypassed),
-- so tenant_id is set explicitly on every row. Full 7 types × fields for parity.
-- ---------------------------------------------------------------------------
DO $vessels$
DECLARE
    t   record;
    ty  record;
    f   record;
    new_type_id uuid;
    -- Built-in field catalog: key -> (label, field_type, options jsonb).
    catalog jsonb := jsonb_build_object(
        'propulsion',          jsonb_build_object('label','Propulsion','type','select','options','["human","power","sail","sail+power"]'::jsonb),
        'beam_ft',             jsonb_build_object('label','Beam (ft)','type','number','options','[]'::jsonb),
        'draft_ft',            jsonb_build_object('label','Draft (ft)','type','number','options','[]'::jsonb),
        'registration_number', jsonb_build_object('label','Registration #','type','text','options','[]'::jsonb),
        'hull_id',             jsonb_build_object('label','Hull ID (HIN)','type','text','options','[]'::jsonb),
        'town_permit_number',  jsonb_build_object('label','Town permit #','type','text','options','[]'::jsonb),
        'commercial_use',      jsonb_build_object('label','Commercial use','type','select','options','["fishing","charter","passenger","rental","other"]'::jsonb),
        'year',                jsonb_build_object('label','Year','type','number','options','[]'::jsonb),
        'make',                jsonb_build_object('label','Make','type','text','options','[]'::jsonb),
        'model',               jsonb_build_object('label','Model','type','text','options','[]'::jsonb),
        'color',               jsonb_build_object('label','Color','type','text','options','[]'::jsonb)
    );
    -- The 7 default types: (name, slug, position, insurance_show, insurance_required,
    -- fields=[(field_key, show, requirement), ...]).
    types jsonb := jsonb_build_array(
        jsonb_build_object('name','Kayak / Canoe / Paddleboard','slug','kayak','pos',0,'ins_show','always','ins_req','required_if_commercial',
            'fields', jsonb_build_array(
                jsonb_build_array('color','always','optional'),
                jsonb_build_array('commercial_use','commercial','required'),
                jsonb_build_array('town_permit_number','commercial','optional'))),
        jsonb_build_object('name','Dinghy / Tender','slug','dinghy','pos',1,'ins_show','always','ins_req','required_if_commercial',
            'fields', jsonb_build_array(
                jsonb_build_array('propulsion','always','optional'),
                jsonb_build_array('beam_ft','always','optional'),
                jsonb_build_array('registration_number','always','optional'),
                jsonb_build_array('hull_id','always','optional'),
                jsonb_build_array('commercial_use','commercial','required'),
                jsonb_build_array('town_permit_number','commercial','optional'),
                jsonb_build_array('year','always','optional'),
                jsonb_build_array('make','always','optional'),
                jsonb_build_array('model','always','optional'),
                jsonb_build_array('color','always','optional'))),
        jsonb_build_object('name','Powerboat','slug','powerboat','pos',2,'ins_show','always','ins_req','required_if_commercial',
            'fields', jsonb_build_array(
                jsonb_build_array('propulsion','always','optional'),
                jsonb_build_array('beam_ft','always','optional'),
                jsonb_build_array('draft_ft','always','optional'),
                jsonb_build_array('registration_number','always','required'),
                jsonb_build_array('hull_id','always','optional'),
                jsonb_build_array('commercial_use','commercial','required'),
                jsonb_build_array('town_permit_number','commercial','optional'),
                jsonb_build_array('year','always','optional'),
                jsonb_build_array('make','always','optional'),
                jsonb_build_array('model','always','optional'),
                jsonb_build_array('color','always','optional'))),
        jsonb_build_object('name','Sailboat','slug','sailboat','pos',3,'ins_show','always','ins_req','required_if_commercial',
            'fields', jsonb_build_array(
                jsonb_build_array('propulsion','always','optional'),
                jsonb_build_array('beam_ft','always','optional'),
                jsonb_build_array('draft_ft','always','optional'),
                jsonb_build_array('registration_number','always','optional'),
                jsonb_build_array('hull_id','always','optional'),
                jsonb_build_array('commercial_use','commercial','required'),
                jsonb_build_array('town_permit_number','commercial','optional'),
                jsonb_build_array('year','always','optional'),
                jsonb_build_array('make','always','optional'),
                jsonb_build_array('model','always','optional'),
                jsonb_build_array('color','always','optional'))),
        jsonb_build_object('name','Personal watercraft','slug','pwc','pos',4,'ins_show','always','ins_req','required_if_commercial',
            'fields', jsonb_build_array(
                jsonb_build_array('registration_number','always','required'),
                jsonb_build_array('hull_id','always','optional'),
                jsonb_build_array('commercial_use','commercial','required'),
                jsonb_build_array('town_permit_number','commercial','optional'),
                jsonb_build_array('year','always','optional'),
                jsonb_build_array('make','always','optional'),
                jsonb_build_array('model','always','optional'),
                jsonb_build_array('color','always','optional'))),
        jsonb_build_object('name','Commercial / working vessel','slug','commercial','pos',5,'ins_show','always','ins_req','required',
            'fields', jsonb_build_array(
                jsonb_build_array('propulsion','always','optional'),
                jsonb_build_array('beam_ft','always','optional'),
                jsonb_build_array('draft_ft','always','optional'),
                jsonb_build_array('registration_number','always','required'),
                jsonb_build_array('hull_id','always','optional'),
                jsonb_build_array('commercial_use','always','required'),
                jsonb_build_array('town_permit_number','always','optional'),
                jsonb_build_array('year','always','optional'),
                jsonb_build_array('make','always','optional'),
                jsonb_build_array('model','always','optional'),
                jsonb_build_array('color','always','optional'))),
        jsonb_build_object('name','Other','slug','other','pos',6,'ins_show','always','ins_req','required_if_commercial',
            'fields', jsonb_build_array(
                jsonb_build_array('propulsion','always','optional'),
                jsonb_build_array('beam_ft','always','optional'),
                jsonb_build_array('draft_ft','always','optional'),
                jsonb_build_array('registration_number','always','optional'),
                jsonb_build_array('hull_id','always','optional'),
                jsonb_build_array('commercial_use','commercial','required'),
                jsonb_build_array('town_permit_number','commercial','optional'),
                jsonb_build_array('year','always','optional'),
                jsonb_build_array('make','always','optional'),
                jsonb_build_array('model','always','optional'),
                jsonb_build_array('color','always','optional')))
    );
    fi int;
BEGIN
    FOR t IN SELECT id FROM tenants LOOP
        -- Idempotent: skip tenants that already have vessel types.
        IF EXISTS (SELECT 1 FROM vessel_types vt WHERE vt.tenant_id = t.id) THEN
            CONTINUE;
        END IF;
        FOR ty IN SELECT * FROM jsonb_array_elements(types) AS e(v) LOOP
            INSERT INTO vessel_types (tenant_id, name, slug, position, built_in, active, insurance_show, insurance_required)
            VALUES (t.id, ty.v->>'name', ty.v->>'slug', (ty.v->>'pos')::int, true, true, ty.v->>'ins_show', ty.v->>'ins_req')
            RETURNING id INTO new_type_id;
            fi := 0;
            FOR f IN SELECT * FROM jsonb_array_elements(ty.v->'fields') AS e(v) LOOP
                INSERT INTO vessel_type_fields (tenant_id, vessel_type_id, field_key, label, field_type, show, requirement, required_commercial_only, options, position, built_in)
                VALUES (
                    t.id, new_type_id, f.v->>0,
                    catalog->(f.v->>0)->>'label',
                    catalog->(f.v->>0)->>'type',
                    f.v->>1,
                    CASE WHEN f.v->>2 IN ('required','required_if_commercial') THEN 'required_to_submit' ELSE 'optional' END,
                    (f.v->>2 = 'required_if_commercial'),
                    catalog->(f.v->>0)->'options',
                    fi, true);
                fi := fi + 1;
            END LOOP;
        END LOOP;
    END LOOP;
END
$vessels$;

-- ---------------------------------------------------------------------------
-- Built-in applicant profile-field schema per tenant (idempotent). Mirrors
-- internal/profile SeedDefaults / catalog.go + migration 0038's backfill; this covers the
-- directly-seeded demo tenants (the app SeedDefaults path covers console-created tenants).
-- ---------------------------------------------------------------------------
INSERT INTO profile_fields (tenant_id, field_key, label, field_type, requirement, position, built_in)
SELECT t.id, v.field_key, v.label, v.field_type, v.requirement, v.position, true
FROM tenants t
CROSS JOIN (VALUES
  ('full_name',        'Full name',        'text',    'required_to_submit', 0),
  ('mailing_address',  'Mailing address',  'address', 'required_to_submit', 1),
  ('phone',            'Phone',            'text',    'optional', 2),
  ('seasonal_address', 'Seasonal address', 'address', 'optional', 3)
) AS v(field_key, label, field_type, requirement, position)
WHERE NOT EXISTS (SELECT 1 FROM profile_fields pf WHERE pf.tenant_id = t.id);

-- ---------------------------------------------------------------------------
-- Demo harbor geometry (idempotent: only seeds when a tenant has no boundary).
-- Runs as superuser, so RLS is bypassed and we can write any tenant's rows.
-- ---------------------------------------------------------------------------

-- Provincetown (~ -70.182, 42.049)
INSERT INTO harbor_settings (tenant_id, default_reserved_radius_m, ownership_visibility, center_lng, center_lat, default_zoom)
SELECT id, 15, 'occupancy_only', -70.182, 42.049, 14 FROM tenants WHERE slug='provincetown'
ON CONFLICT (tenant_id) DO NOTHING;

INSERT INTO harbors (tenant_id, name, geom)
SELECT t.id, 'Main Harbor', ST_Multi(ST_GeomFromText('POLYGON((-70.192 42.040,-70.172 42.040,-70.172 42.058,-70.192 42.058,-70.192 42.040))',4326))
FROM tenants t WHERE t.slug='provincetown'
  AND NOT EXISTS (SELECT 1 FROM harbors h WHERE h.tenant_id=t.id);

INSERT INTO restricted_areas (tenant_id, name, geom)
SELECT t.id, 'Navigation channel', ST_GeomFromText('POLYGON((-70.186 42.050,-70.183 42.050,-70.183 42.053,-70.186 42.053,-70.186 42.050))',4326)
FROM tenants t WHERE t.slug='provincetown'
  AND NOT EXISTS (SELECT 1 FROM restricted_areas r WHERE r.tenant_id=t.id);

INSERT INTO mooring_fields (tenant_id, name, geom)
SELECT t.id, 'Seasonal transient zone', ST_GeomFromText('POLYGON((-70.179 42.052,-70.176 42.052,-70.176 42.055,-70.179 42.055,-70.179 42.052))',4326)
FROM tenants t WHERE t.slug='provincetown'
  AND NOT EXISTS (SELECT 1 FROM mooring_fields c WHERE c.tenant_id=t.id);

INSERT INTO moorings (tenant_id, geom, status, owner_user_id, label)
SELECT t.id, ST_GeomFromText('POINT(-70.1805 42.0485)',4326), 'assigned',
       (SELECT id FROM users u WHERE u.tenant_id=t.id ORDER BY u.created_at LIMIT 1), 'PT-1'
FROM tenants t WHERE t.slug='provincetown'
  AND NOT EXISTS (SELECT 1 FROM moorings m WHERE m.tenant_id=t.id);
INSERT INTO moorings (tenant_id, geom, status, label)
SELECT t.id, ST_GeomFromText('POINT(-70.1782 42.0500)',4326), 'available', 'PT-2'
FROM tenants t WHERE t.slug='provincetown'
  AND (SELECT count(*) FROM moorings m WHERE m.tenant_id=t.id) < 2;
INSERT INTO moorings (tenant_id, geom, status, label)
SELECT t.id, ST_GeomFromText('POINT(-70.1840 42.0470)',4326), 'available', 'PT-3'
FROM tenants t WHERE t.slug='provincetown'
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
