-- Applicant profile: a per-tenant HM-configurable profile-field schema (mirrors the
-- vessel-type field schema), per-user profile values, and the permits.conditional flag
-- (a permit granted while the holder's profile is incomplete). Phase 1: schema + seed only;
-- apply enforcement + conditional grant land in Phase 2.

CREATE TABLE profile_fields (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    field_key   text NOT NULL,
    label       text NOT NULL,
    field_type  text NOT NULL CHECK (field_type IN ('text','number','date','select','boolean','address')),
    requirement text NOT NULL DEFAULT 'optional' CHECK (requirement IN ('optional','required')),
    options     jsonb NOT NULL DEFAULT '[]',
    position    integer NOT NULL DEFAULT 0,
    built_in    boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, field_key)
);
CREATE INDEX idx_profile_fields_tenant ON profile_fields (tenant_id);
ALTER TABLE profile_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE profile_fields FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON profile_fields
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

ALTER TABLE users   ADD COLUMN profile_values jsonb NOT NULL DEFAULT '{}';
ALTER TABLE permits ADD COLUMN conditional   boolean NOT NULL DEFAULT false;

-- Backfill the 4 default built-in profile fields for every existing tenant (idempotent: skip
-- tenants that already have any profile_fields). Mirrors 0033's per-tenant DO block.
DO $profile$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenants LOOP
    IF EXISTS (SELECT 1 FROM profile_fields pf WHERE pf.tenant_id = t.id) THEN CONTINUE; END IF;
    INSERT INTO profile_fields (tenant_id, field_key, label, field_type, requirement, position, built_in) VALUES
      (t.id, 'full_name',        'Full name',        'text',    'required', 0, true),
      (t.id, 'mailing_address',  'Mailing address',  'address', 'required', 1, true),
      (t.id, 'phone',            'Phone',            'text',    'optional', 2, true),
      (t.id, 'seasonal_address', 'Seasonal address', 'address', 'optional', 3, true);
  END LOOP;
END
$profile$;
