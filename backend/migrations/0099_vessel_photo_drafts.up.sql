-- Private, uploader-bound message attachments. Published vessel_photos remain unchanged.
CREATE TABLE vessel_photo_drafts (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    vessel_id uuid NOT NULL REFERENCES vessels(id) ON DELETE CASCADE,
    uploader_identity_id uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    uploader_user_id uuid,
    source text NOT NULL CHECK (source IN ('owner', 'harbormaster')),
    storage_key text NOT NULL DEFAULT '' CHECK (storage_key = '' OR storage_key LIKE 'vessel-photo-drafts/%'),
    thumb_storage_key text NOT NULL DEFAULT '' CHECK (thumb_storage_key = '' OR thumb_storage_key LIKE 'vessel-photo-drafts/%'),
    content_hash text NOT NULL DEFAULT '',
    content_type text NOT NULL DEFAULT '',
    size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0 AND size_bytes <= 20971520),
    width integer NOT NULL DEFAULT 0 CHECK (width >= 0),
    height integer NOT NULL DEFAULT 0 CHECK (height >= 0),
    ready_at timestamptz,
    cancelled_at timestamptz,
    committed_at timestamptz,
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, uploader_user_id) REFERENCES users(tenant_id, id) ON DELETE SET NULL (uploader_user_id),
    CHECK (ready_at IS NULL OR (length(content_hash) = 64 AND size_bytes > 0 AND width > 0 AND height > 0 AND storage_key <> '' AND thumb_storage_key <> ''))
);
CREATE INDEX vessel_photo_drafts_uploader ON vessel_photo_drafts(tenant_id, uploader_identity_id, expires_at) WHERE committed_at IS NULL;
CREATE INDEX vessel_photo_drafts_expiry ON vessel_photo_drafts(tenant_id, expires_at) WHERE committed_at IS NULL;
ALTER TABLE vessel_photo_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_photo_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_photo_drafts
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
