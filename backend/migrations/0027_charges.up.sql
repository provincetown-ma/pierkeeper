-- Slice 3: offline payment charges + per-type waitlist fee.
ALTER TABLE permit_types ADD COLUMN waitlist_fee_cents integer NOT NULL DEFAULT 0
  CHECK (waitlist_fee_cents >= 0);

CREATE TABLE charges (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    holder_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind           text NOT NULL CHECK (kind IN ('permit_fee','waitlist_fee')),
    permit_id      uuid REFERENCES permits(id) ON DELETE SET NULL,
    application_id uuid REFERENCES permit_applications(id) ON DELETE SET NULL,
    description    text NOT NULL,
    amount_cents   integer NOT NULL CHECK (amount_cents >= 0),
    gl_code        text NOT NULL,
    status         text NOT NULL DEFAULT 'owed' CHECK (status IN ('owed','paid','void')),
    method         text NOT NULL DEFAULT '',
    reference      text NOT NULL DEFAULT '',
    paid_at        timestamptz,
    recorded_by    uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_charges_tenant ON charges (tenant_id);
CREATE INDEX idx_charges_holder ON charges (holder_user_id);
CREATE INDEX idx_charges_status ON charges (status);
CREATE INDEX idx_charges_permit ON charges (permit_id);
CREATE INDEX idx_charges_app    ON charges (application_id);
ALTER TABLE charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE charges FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON charges
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
