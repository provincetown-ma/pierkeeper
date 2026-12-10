-- 0160: Soft delete for media tables (vessel_photos, mooring_photos, attachments).
-- Preserve rows and stored blobs on delete so customer data retention matches
-- docs/agreements/subscription-agreement.md section 2.6.

ALTER TABLE vessel_photos ADD COLUMN removed_at timestamptz;
ALTER TABLE mooring_photos ADD COLUMN removed_at timestamptz;
ALTER TABLE attachments ADD COLUMN removed_at timestamptz;
