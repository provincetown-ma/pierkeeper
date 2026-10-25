-- 0086: vessel conversations. One thread per (vessel, municipality) between the
-- harbormaster and the vessel's owner, beside the application threads (0037). Messages carry
-- text and photos (vessel_photos, 0084). A read row per (member, thread) works like
-- application_message_reads (0076): a message from the OTHER side newer than read_at is
-- unread. All four tables are tenant-scoped with RLS. The FK checks bypass RLS, so the
-- children reference their parents with composite (tenant_id, id) keys.

CREATE TABLE vessel_threads (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    vessel_id       uuid NOT NULL REFERENCES vessels(id) ON DELETE CASCADE,
    owner_user_id   uuid NOT NULL,
    -- The last staff message asked for a reply, and the owner has not replied.
    awaiting_owner  boolean NOT NULL DEFAULT false,
    last_message_at timestamptz NOT NULL DEFAULT now(),
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, vessel_id),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, owner_user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_vessel_threads_owner ON vessel_threads (tenant_id, owner_user_id);
CREATE INDEX idx_vessel_threads_last ON vessel_threads (tenant_id, last_message_at DESC);
ALTER TABLE vessel_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_threads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_threads
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE vessel_messages (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    thread_id      uuid NOT NULL,
    author_role    text NOT NULL CHECK (author_role IN ('staff','owner','system')),
    author_user_id uuid,
    author_name    text NOT NULL DEFAULT '',
    body           text NOT NULL DEFAULT '' CHECK (char_length(body) <= 5000),
    asks_reply     boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, thread_id) REFERENCES vessel_threads (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, author_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (author_user_id)
);
CREATE INDEX idx_vessel_messages_thread ON vessel_messages (tenant_id, thread_id, created_at);
ALTER TABLE vessel_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_messages
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- The photos of a message. A deleted photo leaves the message (the link goes).
CREATE TABLE vessel_message_photos (
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    message_id uuid NOT NULL,
    photo_id   uuid NOT NULL REFERENCES vessel_photos(id) ON DELETE CASCADE,
    position   integer NOT NULL DEFAULT 0,
    PRIMARY KEY (message_id, photo_id),
    FOREIGN KEY (tenant_id, message_id) REFERENCES vessel_messages (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_vessel_message_photos_tenant ON vessel_message_photos (tenant_id);
CREATE INDEX idx_vessel_message_photos_photo ON vessel_message_photos (photo_id);
ALTER TABLE vessel_message_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_message_photos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_message_photos
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- What each member has read. Each admin's reads are their own.
CREATE TABLE vessel_message_reads (
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id   uuid NOT NULL,
    thread_id uuid NOT NULL,
    read_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, thread_id),
    FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, thread_id) REFERENCES vessel_threads (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_vessel_message_reads_thread ON vessel_message_reads (tenant_id, thread_id);
ALTER TABLE vessel_message_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_message_reads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_message_reads
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
