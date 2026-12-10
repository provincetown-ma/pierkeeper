-- 0153: Application-wide attachments table (#7).
-- Stores arbitrary tenant-scoped attachments indexed polymorphically by (entity_type, entity_id)
-- with forced row-level security and no arbitrary per-entity file count cap.

CREATE TABLE attachments (
    id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               uuid        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    entity_type             text        NOT NULL CHECK (length(trim(entity_type)) > 0),
    entity_id               uuid        NOT NULL,
    scope                   text        NOT NULL DEFAULT 'both' CHECK (scope IN ('group', 'unit', 'both')),
    caption                 text        NOT NULL DEFAULT '',
    storage_key             text        NOT NULL CHECK (length(storage_key) > 0),
    thumb_storage_key       text        NOT NULL DEFAULT '',
    content_type            text        NOT NULL CHECK (length(content_type) > 0),
    size_bytes              bigint      NOT NULL CHECK (size_bytes > 0),
    width                   integer     NOT NULL DEFAULT 0 CHECK (width >= 0),
    height                  integer     NOT NULL DEFAULT 0 CHECK (height >= 0),
    uploaded_by_identity_id uuid        REFERENCES identities(id) ON DELETE SET NULL,
    created_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_attachments_entity
    ON attachments (tenant_id, entity_type, entity_id, created_at ASC, id ASC);

ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON attachments
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
