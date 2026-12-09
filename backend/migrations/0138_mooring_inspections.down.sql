DROP TABLE IF EXISTS mooring_photos;
DROP TABLE IF EXISTS mooring_position_checks;
DROP TABLE IF EXISTS mooring_inspections;

ALTER TABLE moorings
    DROP COLUMN IF EXISTS measured_depth_m;

ALTER TABLE harbor_settings
    DROP COLUMN IF EXISTS mooring_off_position_tolerance_m,
    DROP COLUMN IF EXISTS mooring_inspection_interval_months;
