-- Permit Type Builder: evolve the catalog (products) into permit types. A permit type
-- carries price + GL code (from 0023) plus a billing frequency, a typed custom-field
-- schema, and an optional spatial designation (a single area, or individual spots).

-- 1. Rename products -> permit_types (table + its index; the RLS policy and the
--    enabled/forced flags follow the table automatically).
ALTER TABLE products RENAME TO permit_types;
ALTER INDEX idx_products_tenant RENAME TO idx_permit_types_tenant;

-- 2. Frequency + spatial mode + the single designated area (for spatial_mode='area').
ALTER TABLE permit_types
    ADD COLUMN billing_period text NOT NULL DEFAULT 'one_time'
        CHECK (billing_period IN ('one_time','daily','weekly','monthly','seasonal','annual')),
    ADD COLUMN spatial_mode   text NOT NULL DEFAULT 'none'
        CHECK (spatial_mode IN ('none','area','spots')),
    ADD COLUMN area_geom      geometry(Geometry,4326);

-- 3. Typed custom fields the permit captures (label + type [+ options for dropdowns]).
CREATE TABLE permit_type_fields (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    permit_type_id uuid NOT NULL REFERENCES permit_types(id) ON DELETE CASCADE,
    label          text NOT NULL,
    field_type     text NOT NULL CHECK (field_type IN ('text','number','date','select','boolean')),
    required       boolean NOT NULL DEFAULT false,
    options        jsonb NOT NULL DEFAULT '[]',
    position       integer NOT NULL DEFAULT 0,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_permit_type_fields_pt ON permit_type_fields (permit_type_id, position);
ALTER TABLE permit_type_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE permit_type_fields FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON permit_type_fields
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- 4. Individual selectable spots (spatial_mode='spots') — e.g. each slot on a kayak rack.
CREATE TABLE permit_spots (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    permit_type_id uuid NOT NULL REFERENCES permit_types(id) ON DELETE CASCADE,
    label          text NOT NULL DEFAULT '',
    geom           geometry(Point,4326) NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_permit_spots_geom ON permit_spots USING GIST (geom);
CREATE INDEX idx_permit_spots_pt   ON permit_spots (permit_type_id);
ALTER TABLE permit_spots ENABLE ROW LEVEL SECURITY;
ALTER TABLE permit_spots FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON permit_spots
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
