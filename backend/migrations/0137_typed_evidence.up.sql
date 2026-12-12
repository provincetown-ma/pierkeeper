-- 0137: typed evidence metadata table (#193, GH151-X03).
-- Stores typed provenance, subject links, dates, verification state, and read-only
-- supersession history separately from global documents and insurance_policies rows.
-- Existing documents and insurance_policies rows remain untouched.

CREATE TABLE evidence_records (
    id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    evidence_kind            text NOT NULL CHECK (evidence_kind IN ('insurance', 'registration', 'residency', 'inspection_report')),
    subject_kind             text NOT NULL CHECK (subject_kind IN ('person', 'vessel', 'mooring', 'permit', 'application')),
    subject_id               uuid NOT NULL,
    document_id              uuid REFERENCES documents(id) ON DELETE RESTRICT,
    insurance_policy_id      uuid REFERENCES insurance_policies(id) ON DELETE RESTRICT,
    issuer                   text NOT NULL DEFAULT '',
    effective_on             date,
    expires_on               date,
    notes                    text NOT NULL DEFAULT '',
    verification_state       text NOT NULL DEFAULT 'unverified' CHECK (verification_state IN ('unverified', 'checked')),
    checked_by_user_id       uuid,
    checked_by_identity_id   uuid REFERENCES identities(id) ON DELETE SET NULL,
    checked_at               timestamptz,
    submitted_by_user_id     uuid,
    submitted_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    superseded_at            timestamptz,
    superseded_by_id         uuid,
    created_at               timestamptz NOT NULL DEFAULT now(),
    updated_at               timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    CONSTRAINT evidence_records_source_check CHECK (document_id IS NOT NULL OR insurance_policy_id IS NOT NULL),
    CONSTRAINT evidence_records_date_order_check CHECK (effective_on IS NULL OR expires_on IS NULL OR effective_on <= expires_on),
    CONSTRAINT evidence_records_verification_check CHECK (
        (verification_state = 'unverified' AND checked_at IS NULL AND checked_by_user_id IS NULL AND checked_by_identity_id IS NULL)
        OR
        (verification_state = 'checked' AND checked_at IS NOT NULL)
    ),
    CONSTRAINT evidence_records_supersession_check CHECK ((superseded_at IS NULL) = (superseded_by_id IS NULL)),
    CONSTRAINT evidence_records_not_self_superseded CHECK (superseded_by_id IS NULL OR superseded_by_id <> id),
    FOREIGN KEY (tenant_id, checked_by_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (checked_by_user_id),
    FOREIGN KEY (tenant_id, submitted_by_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (submitted_by_user_id),
    FOREIGN KEY (tenant_id, superseded_by_id) REFERENCES evidence_records (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_evidence_records_subject
    ON evidence_records (tenant_id, subject_kind, subject_id, evidence_kind, created_at DESC);

CREATE INDEX idx_evidence_records_active
    ON evidence_records (tenant_id, subject_kind, subject_id)
    WHERE superseded_at IS NULL;

CREATE INDEX idx_evidence_records_document
    ON evidence_records (tenant_id, document_id)
    WHERE document_id IS NOT NULL;

CREATE INDEX idx_evidence_records_policy
    ON evidence_records (tenant_id, insurance_policy_id)
    WHERE insurance_policy_id IS NOT NULL;

ALTER TABLE evidence_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON evidence_records
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
