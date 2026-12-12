-- 0151: Vessel-to-vessel tender links (#209, GH151-V02).
-- Stores dated tender relationships separately from mooring permit assignments and vessel ownership.
-- Supports a general DAG (D1: B) where one tender can serve multiple active parent vessels.

CREATE TABLE vessel_tender_links (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    parent_vessel_id        uuid NOT NULL REFERENCES vessels(id) ON DELETE CASCADE,
    tender_vessel_id        uuid NOT NULL REFERENCES vessels(id) ON DELETE CASCADE,
    start_at                timestamptz NOT NULL DEFAULT now(),
    end_at                  timestamptz,
    source_kind             text NOT NULL DEFAULT 'staff_entry',
    source_ref              text,
    recorded_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    recorded_by_user_id     uuid,
    recorded_at             timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, recorded_by_user_id)
        REFERENCES users (tenant_id, id) ON DELETE SET NULL (recorded_by_user_id),
    CONSTRAINT vessel_tender_links_no_self_check
        CHECK (parent_vessel_id <> tender_vessel_id),
    CONSTRAINT vessel_tender_links_dates_check
        CHECK (end_at IS NULL OR end_at >= start_at),
    CONSTRAINT vessel_tender_links_source_kind_check
        CHECK (source_kind IN ('staff_entry', 'application', 'document_evidence', 'import_migration', 'self_service'))
);

CREATE UNIQUE INDEX idx_vessel_tender_links_active_pair
    ON vessel_tender_links (tenant_id, parent_vessel_id, tender_vessel_id)
    WHERE end_at IS NULL;

CREATE INDEX idx_vessel_tender_links_parent
    ON vessel_tender_links (tenant_id, parent_vessel_id, end_at, start_at);

CREATE INDEX idx_vessel_tender_links_tender
    ON vessel_tender_links (tenant_id, tender_vessel_id, end_at, start_at);

ALTER TABLE vessel_tender_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_tender_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_tender_links
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
