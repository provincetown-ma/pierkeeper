-- Backfill the built-in vessel types + field schemas for EXISTING tenants. Migration
-- 0032 created the tables; SeedDefaults only fires on new-tenant creation
-- (platform.Service.Create), so already-existing tenants (e.g. prod provincetown) need
-- a one-time backfill — mirroring how 0025 seeded the Mooring permit type per existing
-- tenant. Idempotent (skips tenants that already have vessel types). Reuses the exact
-- catalog/defaults from backend/seed/seed.sql + internal/vessels/catalog.go.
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
                INSERT INTO vessel_type_fields (tenant_id, vessel_type_id, field_key, label, field_type, show, requirement, options, position, built_in)
                VALUES (
                    t.id, new_type_id, f.v->>0,
                    catalog->(f.v->>0)->>'label',
                    catalog->(f.v->>0)->>'type',
                    f.v->>1, f.v->>2,
                    catalog->(f.v->>0)->'options',
                    fi, true);
                fi := fi + 1;
            END LOOP;
        END LOOP;
    END LOOP;
END
$vessels$;
