-- 0087: insurance certificate reading. A policy keeps the certificate it was read from (a
-- document, 0059) and the coverage details the certificate states. insurance_extractions
-- records every call to the model: global and identity-owned, non-RLS like documents. The
-- per-person and per-deployment limits are counted from it, and it holds the token spend.
ALTER TABLE insurance_policies
    ADD COLUMN document_id           uuid REFERENCES documents(id) ON DELETE SET NULL,
    ADD COLUMN liability_limit_cents bigint,
    ADD COLUMN vessel_name           text NOT NULL DEFAULT '',
    ADD COLUMN hull_id               text NOT NULL DEFAULT '',
    ADD COLUMN agent_name            text NOT NULL DEFAULT '',
    ADD COLUMN agent_phone           text NOT NULL DEFAULT '',
    ADD COLUMN agent_email           text NOT NULL DEFAULT '';
CREATE INDEX idx_insurance_policies_document ON insurance_policies (document_id);

CREATE TABLE insurance_extractions (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id   uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    document_id   uuid REFERENCES documents(id) ON DELETE SET NULL,
    model         text NOT NULL,
    status        text NOT NULL CHECK (status IN ('pending', 'ok', 'failed')),
    input_tokens  integer NOT NULL DEFAULT 0,
    output_tokens integer NOT NULL DEFAULT 0,
    duration_ms   integer NOT NULL DEFAULT 0,
    error         text NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_insurance_extractions_identity_created ON insurance_extractions (identity_id, created_at);
CREATE INDEX idx_insurance_extractions_created ON insurance_extractions (created_at);
COMMENT ON TABLE insurance_extractions IS 'One row per certificate read. A row is reserved as pending before the model call and finished afterwards; a pending row counts toward the limits.';
