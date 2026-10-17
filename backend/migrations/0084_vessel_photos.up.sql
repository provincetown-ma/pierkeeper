-- 0084: vessel photos, the profile photo, and vessel removal.
-- vessel_photos is GLOBAL (no tenant key, no RLS) like vessels and documents (0053, 0059):
-- a vessel is one record across every municipality. An owner photo has no tenant; a
-- harbormaster photo belongs to the municipality that took it and is shared with the owner
-- or not. Every read is scoped in SQL by that rule (see queries/vessel_photos.sql).
CREATE TABLE vessel_photos (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    vessel_id            uuid NOT NULL REFERENCES vessels(id) ON DELETE CASCADE,
    source               text NOT NULL CHECK (source IN ('owner','harbormaster')),
    tenant_id            uuid REFERENCES tenants(id) ON DELETE CASCADE,
    uploader_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    uploader_user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
    shared_with_owner    boolean NOT NULL DEFAULT true,
    storage_key          text NOT NULL,
    thumb_storage_key    text NOT NULL,
    content_type         text NOT NULL,
    size_bytes           bigint NOT NULL,
    width                integer NOT NULL,
    height               integer NOT NULL,
    caption              text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 300),
    created_at           timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT vessel_photos_source_fields_check CHECK (
        (source = 'owner' AND tenant_id IS NULL AND shared_with_owner)
        OR (source = 'harbormaster' AND tenant_id IS NOT NULL)
    )
);
CREATE INDEX idx_vessel_photos_vessel ON vessel_photos (vessel_id, created_at);

-- The owner removed the vessel from their account. The harbormaster still sees it.
ALTER TABLE vessels ADD COLUMN removed_at timestamptz;
-- The owner's profile photo of the vessel. Deleting the photo clears it.
ALTER TABLE vessels ADD COLUMN hero_photo_id uuid REFERENCES vessel_photos(id) ON DELETE SET NULL;
