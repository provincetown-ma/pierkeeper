-- 0147: Private Aids to Navigation (PATON), field checks, and verification photos (#131).
-- All tables are tenant-scoped with forced RLS and composite tenant-safe foreign keys.

CREATE TABLE patons (
    id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    aid_name                 text NOT NULL CHECK (char_length(trim(aid_name)) > 0),
    llnr_or_local_id         text NOT NULL DEFAULT '',
    waterway                 text NOT NULL DEFAULT '',
    permitted_point          geometry(Point, 4326) NOT NULL,
    structure_type           text NOT NULL DEFAULT '',
    color_and_daymark        text NOT NULL DEFAULT '',
    characteristic_or_signal text NOT NULL DEFAULT '',
    seasonal_dates           text NOT NULL DEFAULT '',
    owner_contact            text NOT NULL DEFAULT '',
    created_by_user_id       uuid,
    created_by_identity_id   uuid REFERENCES identities(id) ON DELETE SET NULL,
    created_at               timestamptz NOT NULL DEFAULT now(),
    updated_at               timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (created_by_user_id)
);

CREATE INDEX idx_patons_tenant_name
    ON patons (tenant_id, aid_name);

CREATE INDEX idx_patons_geom
    ON patons USING GIST (permitted_point);

ALTER TABLE patons ENABLE ROW LEVEL SECURITY;
ALTER TABLE patons FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON patons
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE paton_checks (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    paton_id              uuid NOT NULL,
    observed_point        geometry(Point, 4326) NOT NULL,
    distance_m            double precision NOT NULL CHECK (distance_m >= 0),
    checked_at            timestamptz NOT NULL,
    status                text NOT NULL CHECK (status IN ('on_station', 'off_station', 'missing', 'damaged')),
    notes                 text NOT NULL DEFAULT '',
    checked_by_user_id    uuid,
    checked_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    created_at            timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, paton_id) REFERENCES patons (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, checked_by_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (checked_by_user_id)
);

CREATE INDEX idx_paton_checks_paton
    ON paton_checks (tenant_id, paton_id, checked_at DESC, created_at DESC);

CREATE INDEX idx_paton_checks_geom
    ON paton_checks USING GIST (observed_point);

ALTER TABLE paton_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE paton_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON paton_checks
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE paton_check_photos (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    paton_id             uuid NOT NULL,
    check_id             uuid NOT NULL,
    uploader_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    uploader_user_id     uuid,
    storage_key          text NOT NULL CHECK (char_length(trim(storage_key)) > 0),
    thumb_storage_key    text NOT NULL CHECK (char_length(trim(thumb_storage_key)) > 0),
    content_type         text NOT NULL,
    size_bytes           bigint NOT NULL CHECK (size_bytes >= 0),
    width                integer NOT NULL CHECK (width > 0),
    height               integer NOT NULL CHECK (height > 0),
    caption              text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 300),
    created_at           timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, paton_id) REFERENCES patons (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, check_id) REFERENCES paton_checks (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, uploader_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (uploader_user_id)
);

CREATE INDEX idx_paton_check_photos_check
    ON paton_check_photos (tenant_id, check_id, created_at DESC, id DESC);

CREATE INDEX idx_paton_check_photos_paton
    ON paton_check_photos (tenant_id, paton_id, created_at DESC, id DESC);

ALTER TABLE paton_check_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE paton_check_photos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON paton_check_photos
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
