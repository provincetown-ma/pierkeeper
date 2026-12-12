-- 0164: Explicit multi-subject tags on activity_feed (#175, GH151-C02).
-- Tenant-scoped with forced RLS, composite tenant FK to activity_feed, uniqueness per
-- (activity_id, subject_kind, subject_id), and provable historical backfill.

ALTER TABLE activity_feed
    ADD CONSTRAINT activity_feed_tenant_id_id_key UNIQUE (tenant_id, id);

CREATE TABLE activity_subject_tags (
    id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    activity_id  bigint      NOT NULL,
    subject_kind text        NOT NULL CHECK (subject_kind IN ('person', 'vessel', 'mooring', 'application', 'permit', 'invoice')),
    subject_id   uuid        NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (activity_id, subject_kind, subject_id),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, activity_id) REFERENCES activity_feed (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_activity_subject_tags_subject
    ON activity_subject_tags (tenant_id, subject_kind, subject_id, activity_id);

CREATE INDEX idx_activity_subject_tags_activity
    ON activity_subject_tags (tenant_id, activity_id);

ALTER TABLE activity_subject_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_subject_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON activity_subject_tags
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Backfill only provable subject links from existing activity_feed columns while keeping
-- existing activity_feed IDs, timestamps, and row order intact.
INSERT INTO activity_subject_tags (tenant_id, activity_id, subject_kind, subject_id)
SELECT af.tenant_id, af.id, 'person', af.subject_user_id
FROM activity_feed af
JOIN users u ON u.tenant_id = af.tenant_id AND u.id = af.subject_user_id
WHERE af.subject_user_id IS NOT NULL
ON CONFLICT (activity_id, subject_kind, subject_id) DO NOTHING;

INSERT INTO activity_subject_tags (tenant_id, activity_id, subject_kind, subject_id)
SELECT af.tenant_id, af.id, 'vessel', af.vessel_id
FROM activity_feed af
JOIN tenant_vessel_usage tvu ON tvu.tenant_id = af.tenant_id AND tvu.vessel_id = af.vessel_id
WHERE af.vessel_id IS NOT NULL
ON CONFLICT (activity_id, subject_kind, subject_id) DO NOTHING;

INSERT INTO activity_subject_tags (tenant_id, activity_id, subject_kind, subject_id)
SELECT af.tenant_id, af.id, 'mooring', af.mooring_id
FROM activity_feed af
JOIN moorings m ON m.tenant_id = af.tenant_id AND m.id = af.mooring_id
WHERE af.mooring_id IS NOT NULL
ON CONFLICT (activity_id, subject_kind, subject_id) DO NOTHING;

INSERT INTO activity_subject_tags (tenant_id, activity_id, subject_kind, subject_id)
SELECT af.tenant_id, af.id, 'application', af.application_id
FROM activity_feed af
JOIN permit_applications a ON a.tenant_id = af.tenant_id AND a.id = af.application_id
WHERE af.application_id IS NOT NULL
ON CONFLICT (activity_id, subject_kind, subject_id) DO NOTHING;

INSERT INTO activity_subject_tags (tenant_id, activity_id, subject_kind, subject_id)
SELECT af.tenant_id, af.id, 'permit', af.permit_id
FROM activity_feed af
JOIN permits p ON p.tenant_id = af.tenant_id AND p.id = af.permit_id
WHERE af.permit_id IS NOT NULL
ON CONFLICT (activity_id, subject_kind, subject_id) DO NOTHING;

INSERT INTO activity_subject_tags (tenant_id, activity_id, subject_kind, subject_id)
SELECT af.tenant_id, af.id, 'invoice', af.invoice_id
FROM activity_feed af
JOIN invoices i ON i.tenant_id = af.tenant_id AND i.id = af.invoice_id
WHERE af.invoice_id IS NOT NULL
ON CONFLICT (activity_id, subject_kind, subject_id) DO NOTHING;
