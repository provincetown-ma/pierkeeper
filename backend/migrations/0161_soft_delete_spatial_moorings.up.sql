-- 0161: Soft delete for spatial tables (harbors, restricted_areas, mooring_fields, moorings).
-- Adds removed_at so active maps, lists, and spatial validation hide archived rows while
-- historical permits, inspections, threads, and audit trails keep their links.

ALTER TABLE harbors ADD COLUMN removed_at timestamptz;
ALTER TABLE restricted_areas ADD COLUMN removed_at timestamptz;
ALTER TABLE mooring_fields ADD COLUMN removed_at timestamptz;
ALTER TABLE moorings ADD COLUMN removed_at timestamptz;
