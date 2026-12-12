-- 0136: mooring_id on activity_feed, plus direct person_threads and tenure-scoped
-- mooring_threads (#163). All new tables are tenant-scoped with RLS enabled and forced;
-- composite FKs reference moorings (tenant_id, id) and users (tenant_id, id).

ALTER TABLE moorings
    ADD CONSTRAINT moorings_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE activity_feed
    ADD COLUMN mooring_id uuid,
    ADD CONSTRAINT activity_feed_tenant_mooring_fkey
        FOREIGN KEY (tenant_id, mooring_id) REFERENCES moorings (tenant_id, id) ON DELETE SET NULL (mooring_id);

CREATE INDEX idx_activity_feed_mooring
    ON activity_feed (tenant_id, mooring_id)
    WHERE mooring_id IS NOT NULL;

CREATE TABLE person_threads (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id         uuid NOT NULL,
    awaiting_person boolean NOT NULL DEFAULT false,
    last_message_at timestamptz NOT NULL DEFAULT now(),
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, user_id),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_person_threads_last ON person_threads (tenant_id, last_message_at DESC);
ALTER TABLE person_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE person_threads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON person_threads
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE person_messages (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    thread_id          uuid NOT NULL,
    author_role        text NOT NULL CHECK (author_role IN ('staff', 'person', 'system')),
    author_user_id     uuid,
    author_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    author_name        text NOT NULL DEFAULT '',
    body               text NOT NULL DEFAULT '' CHECK (char_length(body) <= 5000),
    asks_reply         boolean NOT NULL DEFAULT false,
    email_requested    boolean,
    email_status       text CHECK (email_status IN ('pending', 'sent', 'failed', 'unavailable')),
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    CONSTRAINT person_message_email_choice CHECK (email_status IS NULL OR email_requested IS TRUE),
    FOREIGN KEY (tenant_id, thread_id) REFERENCES person_threads (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, author_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (author_user_id)
);
CREATE INDEX idx_person_messages_thread ON person_messages (tenant_id, thread_id, created_at);
ALTER TABLE person_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE person_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON person_messages
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE person_message_reads (
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id   uuid NOT NULL,
    thread_id uuid NOT NULL,
    read_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, thread_id),
    FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, thread_id) REFERENCES person_threads (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_person_message_reads_thread ON person_message_reads (tenant_id, thread_id);
ALTER TABLE person_message_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE person_message_reads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON person_message_reads
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- One thread per (tenant, mooring, holder) so a mooring handoff isolates prior holder
-- messages from the next holder while keeping all tenure threads visible to town Admins.
CREATE TABLE mooring_threads (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    mooring_id      uuid NOT NULL,
    holder_user_id  uuid NOT NULL,
    awaiting_holder boolean NOT NULL DEFAULT false,
    last_message_at timestamptz NOT NULL DEFAULT now(),
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, mooring_id, holder_user_id),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, mooring_id) REFERENCES moorings (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, holder_user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_mooring_threads_holder ON mooring_threads (tenant_id, holder_user_id, last_message_at DESC);
CREATE INDEX idx_mooring_threads_mooring ON mooring_threads (tenant_id, mooring_id, last_message_at DESC);
ALTER TABLE mooring_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_threads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_threads
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE mooring_messages (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    thread_id          uuid NOT NULL,
    author_role        text NOT NULL CHECK (author_role IN ('staff', 'holder', 'system')),
    author_user_id     uuid,
    author_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    author_name        text NOT NULL DEFAULT '',
    body               text NOT NULL DEFAULT '' CHECK (char_length(body) <= 5000),
    asks_reply         boolean NOT NULL DEFAULT false,
    email_requested    boolean,
    email_status       text CHECK (email_status IN ('pending', 'sent', 'failed', 'unavailable')),
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    CONSTRAINT mooring_message_email_choice CHECK (email_status IS NULL OR email_requested IS TRUE),
    FOREIGN KEY (tenant_id, thread_id) REFERENCES mooring_threads (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, author_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (author_user_id)
);
CREATE INDEX idx_mooring_messages_thread ON mooring_messages (tenant_id, thread_id, created_at);
ALTER TABLE mooring_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_messages
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE mooring_message_reads (
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id   uuid NOT NULL,
    thread_id uuid NOT NULL,
    read_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, thread_id),
    FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, thread_id) REFERENCES mooring_threads (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_mooring_message_reads_thread ON mooring_message_reads (tenant_id, thread_id);
ALTER TABLE mooring_message_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_message_reads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_message_reads
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
