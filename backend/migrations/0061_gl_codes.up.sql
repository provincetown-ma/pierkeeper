-- GL-code registry: the strict, admin-managed list of a municipality's accounting codes.
-- Replaces the free-text permit_types.gl_code with an FK; charges keep their snapshotted
-- gl_code TEXT (stable history — renaming a registry code affects only future charges).
CREATE TABLE gl_codes (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES tenants(id),
    code        text NOT NULL,
    description text NOT NULL DEFAULT '',
    active      boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, code)
);
CREATE INDEX idx_gl_codes_tenant ON gl_codes (tenant_id);

ALTER TABLE gl_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gl_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gl_codes
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Seed the registry from every distinct free-text code in use: permit types AND any
-- charge-only codes (a snapshot whose permit type was since deleted/renamed), so the
-- registry starts as the complete picture of codes the tenant has ever billed to.
INSERT INTO gl_codes (tenant_id, code)
SELECT DISTINCT tenant_id, gl_code FROM permit_types WHERE gl_code <> ''
ON CONFLICT (tenant_id, code) DO NOTHING;
INSERT INTO gl_codes (tenant_id, code)
SELECT DISTINCT tenant_id, gl_code FROM charges WHERE gl_code <> ''
ON CONFLICT (tenant_id, code) DO NOTHING;

-- Defensive: any permit type with an empty code (the API always required one, but be safe)
-- gets a per-tenant UNASSIGNED registry entry so the FK can go NOT NULL.
INSERT INTO gl_codes (tenant_id, code, description)
SELECT DISTINCT tenant_id, 'UNASSIGNED', 'Backfilled for permit types without a GL code'
FROM permit_types WHERE COALESCE(gl_code, '') = ''
ON CONFLICT (tenant_id, code) DO NOTHING;

ALTER TABLE permit_types ADD COLUMN gl_code_id uuid REFERENCES gl_codes(id);
UPDATE permit_types pt SET gl_code_id = g.id
FROM gl_codes g
WHERE g.tenant_id = pt.tenant_id AND g.code = pt.gl_code AND pt.gl_code <> '';
UPDATE permit_types pt SET gl_code_id = g.id
FROM gl_codes g
WHERE pt.gl_code_id IS NULL AND g.tenant_id = pt.tenant_id AND g.code = 'UNASSIGNED';
ALTER TABLE permit_types ALTER COLUMN gl_code_id SET NOT NULL;
ALTER TABLE permit_types DROP COLUMN gl_code;
