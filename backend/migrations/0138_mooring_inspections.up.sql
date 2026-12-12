-- 0138: Mooring inspections, observed position checks, manual depth, and mooring photos (#195, GH151-E0).
-- All new tables are tenant-scoped with forced RLS and composite tenant-safe foreign keys.

ALTER TABLE harbor_settings
    ADD COLUMN mooring_inspection_interval_months integer NOT NULL DEFAULT 12
        CHECK (mooring_inspection_interval_months > 0),
    ADD COLUMN mooring_off_position_tolerance_m double precision NOT NULL DEFAULT 10.0
        CHECK (mooring_off_position_tolerance_m >= 0);

ALTER TABLE moorings
    ADD COLUMN measured_depth_m double precision
        CHECK (measured_depth_m IS NULL OR measured_depth_m >= 0);

CREATE TABLE mooring_inspections (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    mooring_id            uuid NOT NULL,
    inspected_at          timestamptz NOT NULL,
    inspector_name        text NOT NULL CHECK (char_length(trim(inspector_name)) > 0),
    result                text NOT NULL CHECK (result IN ('pass', 'needs_work', 'fail')),
    notes                 text NOT NULL DEFAULT '',
    report_document_id    uuid REFERENCES documents(id) ON DELETE RESTRICT,
    recorded_by_user_id   uuid,
    recorded_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    superseded_at         timestamptz,
    superseded_by_id      uuid,
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    CONSTRAINT mooring_inspections_supersession_check CHECK ((superseded_at IS NULL) = (superseded_by_id IS NULL)),
    CONSTRAINT mooring_inspections_not_self_superseded CHECK (superseded_by_id IS NULL OR superseded_by_id <> id),
    FOREIGN KEY (tenant_id, mooring_id) REFERENCES moorings (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, recorded_by_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (recorded_by_user_id),
    FOREIGN KEY (tenant_id, superseded_by_id) REFERENCES mooring_inspections (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_mooring_inspections_mooring
    ON mooring_inspections (tenant_id, mooring_id, inspected_at DESC, created_at DESC);

CREATE INDEX idx_mooring_inspections_active
    ON mooring_inspections (tenant_id, mooring_id)
    WHERE superseded_at IS NULL;

CREATE INDEX idx_mooring_inspections_report_doc
    ON mooring_inspections (tenant_id, report_document_id)
    WHERE report_document_id IS NOT NULL;

ALTER TABLE mooring_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_inspections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_inspections
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE mooring_position_checks (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    mooring_id              uuid NOT NULL,
    inspection_id           uuid,
    observed_geom           geometry(Point, 4326) NOT NULL,
    accuracy_m              double precision CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
    observed_at             timestamptz NOT NULL,
    source                  text NOT NULL CHECK (source IN ('gps', 'survey', 'dive', 'manual', 'other')),
    distance_m              double precision NOT NULL CHECK (distance_m >= 0),
    tolerance_m             double precision NOT NULL CHECK (tolerance_m >= 0),
    off_position            boolean NOT NULL,
    adopted_at              timestamptz,
    adopted_by_user_id      uuid,
    adopted_by_identity_id  uuid REFERENCES identities(id) ON DELETE SET NULL,
    recorded_by_user_id     uuid,
    recorded_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    notes                   text NOT NULL DEFAULT '',
    created_at              timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    CONSTRAINT mooring_position_checks_adopted_check CHECK (
        (adopted_at IS NULL AND adopted_by_user_id IS NULL AND adopted_by_identity_id IS NULL)
        OR (adopted_at IS NOT NULL)
    ),
    FOREIGN KEY (tenant_id, mooring_id) REFERENCES moorings (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, inspection_id) REFERENCES mooring_inspections (tenant_id, id) ON DELETE SET NULL (inspection_id),
    FOREIGN KEY (tenant_id, adopted_by_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (adopted_by_user_id),
    FOREIGN KEY (tenant_id, recorded_by_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (recorded_by_user_id)
);

CREATE INDEX idx_mooring_position_checks_mooring
    ON mooring_position_checks (tenant_id, mooring_id, observed_at DESC, created_at DESC);

CREATE INDEX idx_mooring_position_checks_geom
    ON mooring_position_checks USING GIST (observed_geom);

ALTER TABLE mooring_position_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_position_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_position_checks
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE mooring_photos (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    mooring_id           uuid NOT NULL,
    inspection_id        uuid,
    kind                 text NOT NULL CHECK (kind IN ('inspection', 'hardware')),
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
    FOREIGN KEY (tenant_id, mooring_id) REFERENCES moorings (tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, inspection_id) REFERENCES mooring_inspections (tenant_id, id) ON DELETE SET NULL (inspection_id),
    FOREIGN KEY (tenant_id, uploader_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (uploader_user_id)
);

CREATE INDEX idx_mooring_photos_mooring
    ON mooring_photos (tenant_id, mooring_id, created_at DESC, id DESC);

CREATE INDEX idx_mooring_photos_inspection
    ON mooring_photos (tenant_id, inspection_id)
    WHERE inspection_id IS NOT NULL;

ALTER TABLE mooring_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_photos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_photos
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
