-- Uploaded documents (driver's license, insurance, boat photo, …) referenced by `document`
-- custom fields. GLOBAL + identity-owned (NOT tenant-scoped, NOT RLS) — mirrors the vessels/
-- insurance_policies model (migration 0053): a person uploads once and reuses across every
-- municipality; the harbormaster sees a document only via a usage-link. tenant_id is set ONLY for
-- documents attached to a tenant-scoped permit application (those don't cross tenants). Bytes live
-- in object storage (storage.Store); only metadata lives here. finalized_at locks deletion once
-- the document becomes part of an approved permit's record (set at grant).
CREATE TABLE documents (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id       uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    tenant_id         uuid REFERENCES tenants(id) ON DELETE CASCADE,
    storage_key       text NOT NULL,
    original_filename text NOT NULL,
    content_type      text NOT NULL,
    size_bytes        bigint NOT NULL,
    expiry_date       date,
    finalized_at      timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_documents_identity ON documents (identity_id);
