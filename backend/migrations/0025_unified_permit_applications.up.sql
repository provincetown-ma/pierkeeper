-- Slice 1: unify permit applications. Moorings become the built-in 'mooring' spatial
-- permit type; mooring_applications generalizes to permit_applications; status
-- 'assigned' becomes 'granted'.

-- 1. allow spatial_mode='mooring' (reserved; not offered in the builder UI)
ALTER TABLE permit_types DROP CONSTRAINT permit_types_spatial_mode_check;
ALTER TABLE permit_types ADD CONSTRAINT permit_types_spatial_mode_check
  CHECK (spatial_mode IN ('none','area','spots','mooring'));

-- 2. rename the applications table + its events table (indexes/policies follow)
ALTER TABLE mooring_applications RENAME TO permit_applications;
ALTER TABLE mooring_application_events RENAME TO permit_application_events;

-- 3. new columns (permit_type_id added NULLABLE here; a later migration step sets NOT NULL)
ALTER TABLE permit_applications
  ADD COLUMN permit_type_id uuid REFERENCES permit_types(id),
  ADD COLUMN field_values   jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN permit_spot_id uuid REFERENCES permit_spots(id) ON DELETE SET NULL;

-- 4. relax kind (mooring-only now) and migrate APPLICATION status assigned -> granted
ALTER TABLE permit_applications ALTER COLUMN kind DROP NOT NULL;
ALTER TABLE permit_applications DROP CONSTRAINT mooring_applications_status_check;
UPDATE permit_applications SET status = 'granted' WHERE status = 'assigned';
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','granted','rejected','withdrawn','proposed'));
UPDATE permit_application_events SET to_status   = 'granted' WHERE to_status   = 'assigned';
UPDATE permit_application_events SET from_status = 'granted' WHERE from_status = 'assigned';

-- 5. seed a built-in Mooring permit type per existing tenant
INSERT INTO permit_types (tenant_id, name, description, price_cents, gl_code, active, billing_period, spatial_mode)
SELECT t.id, 'Mooring permit', '', 0, '4000-MOORING', true, 'seasonal', 'mooring'
FROM tenants t
WHERE NOT EXISTS (SELECT 1 FROM permit_types p WHERE p.tenant_id = t.id AND p.spatial_mode = 'mooring');

-- 6. backfill existing applications to their tenant's Mooring type, then enforce NOT NULL
UPDATE permit_applications a
SET permit_type_id = (SELECT p.id FROM permit_types p WHERE p.tenant_id = a.tenant_id AND p.spatial_mode = 'mooring' LIMIT 1)
WHERE permit_type_id IS NULL;
ALTER TABLE permit_applications ALTER COLUMN permit_type_id SET NOT NULL;

-- 7. granted permit instances
CREATE TABLE permits (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    permit_type_id uuid NOT NULL REFERENCES permit_types(id),
    application_id uuid REFERENCES permit_applications(id) ON DELETE SET NULL,
    holder_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permit_number  text NOT NULL DEFAULT '',
    status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked')),
    period_start   date,
    period_end     date,
    field_values   jsonb NOT NULL DEFAULT '{}',
    mooring_id     uuid REFERENCES moorings(id) ON DELETE SET NULL,
    permit_spot_id uuid REFERENCES permit_spots(id) ON DELETE SET NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_permits_tenant ON permits (tenant_id);
CREATE INDEX idx_permits_holder ON permits (holder_user_id);
CREATE INDEX idx_permits_type   ON permits (permit_type_id);
ALTER TABLE permits ENABLE ROW LEVEL SECURITY;
ALTER TABLE permits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON permits
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- 8. backfill one permit per granted, owned mooring (holder is NOT NULL; owner_user_id is nullable)
INSERT INTO permits (tenant_id, permit_type_id, holder_user_id, permit_number, mooring_id, field_values, status)
SELECT m.tenant_id,
       (SELECT p.id FROM permit_types p WHERE p.tenant_id = m.tenant_id AND p.spatial_mode='mooring' LIMIT 1),
       m.owner_user_id, m.permit_number, m.id, '{}'::jsonb, 'active'
FROM moorings m
WHERE m.status = 'assigned' AND m.owner_user_id IS NOT NULL;
