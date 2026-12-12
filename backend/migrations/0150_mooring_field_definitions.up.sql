-- 0150: Town-scoped custom mooring field definitions (#164, GH151-F1).
-- Hybrid mooring attributes live on moorings (0135) with custom values in moorings.field_values;
-- this table stores each municipality's bounded field definitions with forced RLS.

CREATE TABLE mooring_field_definitions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    key         text NOT NULL,
    label       text NOT NULL,
    field_type  text NOT NULL,
    required    boolean NOT NULL DEFAULT false,
    options     jsonb NOT NULL DEFAULT '[]'::jsonb,
    sort_order  integer NOT NULL DEFAULT 0,
    archived    boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, key),
    CONSTRAINT mooring_field_definitions_key_check
        CHECK (btrim(key) <> '' AND char_length(key) <= 64 AND key ~ '^[a-z0-9]+(?:[_-][a-z0-9]+)*$'),
    CONSTRAINT mooring_field_definitions_label_check
        CHECK (btrim(label) <> '' AND char_length(label) <= 120),
    CONSTRAINT mooring_field_definitions_field_type_check
        CHECK (field_type IN ('text', 'textarea', 'number', 'boolean', 'select', 'date')),
    CONSTRAINT mooring_field_definitions_options_check
        CHECK (jsonb_typeof(options) = 'array'),
    CONSTRAINT mooring_field_definitions_select_options_check
        CHECK (field_type <> 'select' OR jsonb_array_length(options) > 0)
);

CREATE INDEX idx_mooring_field_definitions_tenant_order
    ON mooring_field_definitions (tenant_id, archived, sort_order, key, id);

ALTER TABLE mooring_field_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_field_definitions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_field_definitions
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
