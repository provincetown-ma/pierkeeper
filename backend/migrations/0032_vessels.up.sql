-- Vessel types: the per-municipality catalog of vessel categories (seeded with smart
-- defaults). insurance_show/insurance_required govern the type-level insurance picker.
CREATE TABLE vessel_types (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name               text NOT NULL,
    slug               text NOT NULL,
    position           integer NOT NULL DEFAULT 0,
    built_in           boolean NOT NULL DEFAULT false,
    active             boolean NOT NULL DEFAULT true,
    insurance_show     text NOT NULL DEFAULT 'commercial' CHECK (insurance_show IN ('never','always','commercial')),
    insurance_required text NOT NULL DEFAULT 'required_if_commercial' CHECK (insurance_required IN ('optional','required','required_if_commercial')),
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, slug)
);
ALTER TABLE vessel_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_types FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_types
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Per-type field schema (the editable form definition). Every field's value lives in
-- vessels.field_values[field_key] (jsonb) — no special-cased columns.
CREATE TABLE vessel_type_fields (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    vessel_type_id  uuid NOT NULL REFERENCES vessel_types(id) ON DELETE CASCADE,
    field_key       text NOT NULL,
    label           text NOT NULL,
    field_type      text NOT NULL CHECK (field_type IN ('text','number','date','select','boolean')),
    show            text NOT NULL DEFAULT 'always' CHECK (show IN ('always','commercial')),
    requirement     text NOT NULL DEFAULT 'optional' CHECK (requirement IN ('optional','required','required_if_commercial')),
    options         jsonb NOT NULL DEFAULT '[]',
    position        integer NOT NULL DEFAULT 0,
    built_in        boolean NOT NULL DEFAULT false,
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, vessel_type_id, field_key)
);
CREATE INDEX idx_vessel_type_fields_vt ON vessel_type_fields (vessel_type_id, position);
ALTER TABLE vessel_type_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_type_fields FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_type_fields
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Reusable insurance policies, scoped to a user (a fleet's business policy entered once).
CREATE TABLE insurance_policies (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    insured_name    text NOT NULL,
    provider        text NOT NULL DEFAULT '',
    policy_number   text NOT NULL DEFAULT '',
    effective_date  date,
    expiry_date     date,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_insurance_policies_user ON insurance_policies (user_id);
ALTER TABLE insurance_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON insurance_policies
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- A user's vessel. Core columns (name, length_ft, commercial, insurance_policy_id) +
-- field_values jsonb for everything else, driven by the type's schema.
CREATE TABLE vessels (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vessel_type_id      uuid NOT NULL REFERENCES vessel_types(id),
    name                text NOT NULL DEFAULT '',
    length_ft           double precision NOT NULL CHECK (length_ft > 0),
    commercial          boolean NOT NULL DEFAULT false,
    insurance_policy_id uuid REFERENCES insurance_policies(id) ON DELETE SET NULL,
    field_values        jsonb NOT NULL DEFAULT '{}',
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_vessels_user ON vessels (user_id);
CREATE INDEX idx_vessels_type ON vessels (vessel_type_id);
ALTER TABLE vessels ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessels FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessels
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
